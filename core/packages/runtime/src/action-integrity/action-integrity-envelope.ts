import {
  createHash,
  randomUUID,
} from "node:crypto";

import { Buffer } from "node:buffer";

export interface ActionIntegrityBinding {
  readonly agentId: string;
  readonly resource: string;
  readonly action: string;
  readonly request: unknown;
  readonly traceId: string;
  readonly decisionId: string;
  readonly executionId: string;
  readonly evidenceId: string;
}

export interface ActionIntegrityEnvelope {
  readonly version: "1.0.0";
  readonly envelopeId: string;
  readonly agentId: string;
  readonly resource: string;
  readonly action: string;
  readonly traceId: string;
  readonly decisionId: string;
  readonly executionId: string;
  readonly evidenceId: string;
  readonly requestHash: string;
  readonly nonce: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly bindingHash: string;
}

export interface ActionIntegrityVerification {
  readonly valid: boolean;
  readonly reason: string;
}

export interface ActionIntegrityIssuerOptions {
  readonly ttlMs?: number;
  readonly now?: () => number;
}

function encodeCanonical(
  value: unknown,
  ancestors: Set<object>,
): string {
  if (value === undefined) {
    return '["undefined"]';
  }

  if (value === null) {
    return '["null"]';
  }

  if (typeof value === "string") {
    return JSON.stringify(["string", value]);
  }

  if (typeof value === "boolean") {
    return JSON.stringify(["boolean", value]);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(
        "Non-finite numbers cannot be bound.",
      );
    }

    return JSON.stringify([
      "number",
      Object.is(value, -0) ? "-0" : value,
    ]);
  }

  if (typeof value !== "object") {
    throw new Error(
      `Unsupported request value type: ${typeof value}`,
    );
  }

  if (ancestors.has(value)) {
    throw new Error(
      "Cyclic request structures cannot be bound.",
    );
  }

  ancestors.add(value);

  try {
    if (value instanceof Date) {
      if (!Number.isFinite(value.getTime())) {
        throw new Error("Invalid Date in request.");
      }

      return JSON.stringify([
        "date",
        value.toISOString(),
      ]);
    }

    if (value instanceof Uint8Array) {
      return JSON.stringify([
        "bytes",
        Buffer.from(value).toString("base64"),
      ]);
    }

    if (Array.isArray(value)) {
      const keys = Reflect.ownKeys(value);

      for (const key of keys) {
        if (typeof key === "symbol") {
          throw new Error(
            "Symbol keys are not supported in request arrays.",
          );
        }

        if (key === "length") {
          continue;
        }

        const index = Number(key);

        if (
          !Number.isInteger(index) ||
          index < 0 ||
          String(index) !== key ||
          index >= value.length
        ) {
          throw new Error(
            "Custom array properties are not supported.",
          );
        }
      }

      const items: string[] = [];

      for (let i = 0; i < value.length; i++) {
        if (!Object.prototype.hasOwnProperty.call(value, i)) {
          items.push('["array-hole"]');
          continue;
        }

        const descriptor =
          Object.getOwnPropertyDescriptor(value, String(i));

        if (!descriptor || !("value" in descriptor)) {
          throw new Error(
            "Accessor properties are not supported in request arrays.",
          );
        }

        items.push(
          encodeCanonical(
            descriptor.value,
            ancestors,
          ),
        );
      }

      return JSON.stringify(["array", items]);
    }

    const prototype = Object.getPrototypeOf(value);

    if (
      prototype !== Object.prototype &&
      prototype !== null
    ) {
      throw new Error(
        "Only plain objects are supported in canonical requests.",
      );
    }

    const keys = Reflect.ownKeys(value);

    if (keys.some((key) => typeof key === "symbol")) {
      throw new Error(
        "Symbol properties are not supported in canonical requests.",
      );
    }

    const descriptors =
      Object.getOwnPropertyDescriptors(value);

    const entries = (keys as string[])
      .sort()
      .map((key) => {
        const descriptor = descriptors[key];

        if (!descriptor || !("value" in descriptor)) {
          throw new Error(
            `Accessor property is not allowed: ${key}`,
          );
        }

        return [
          key,
          encodeCanonical(
            descriptor.value,
            ancestors,
          ),
        ];
      });

    return JSON.stringify(["object", entries]);
  } finally {
    ancestors.delete(value);
  }
}

export function hashActionRequest(
  request: unknown,
): string {
  const canonical = encodeCanonical(
    request,
    new Set<object>(),
  );

  return createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex");
}

function validateBinding(
  binding: ActionIntegrityBinding,
): void {
  const required: Array<keyof ActionIntegrityBinding> = [
    "agentId",
    "resource",
    "action",
    "traceId",
    "decisionId",
    "executionId",
    "evidenceId",
  ];

  for (const key of required) {
    const value = binding[key];

    if (
      typeof value !== "string" ||
      value.trim().length === 0
    ) {
      throw new Error(
        `Action Integrity binding requires ${key}.`,
      );
    }
  }
}

export class ActionIntegrityEnvelopeIssuer {
  private readonly issued =
    new WeakMap<object, string>();

  private readonly consumed =
    new WeakSet<object>();

  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(
    options: ActionIntegrityIssuerOptions = {},
  ) {
    this.ttlMs =
      options.ttlMs ?? 60 * 60 * 1000;

    this.now =
      options.now ?? Date.now;

    if (
      !Number.isSafeInteger(this.ttlMs) ||
      this.ttlMs <= 0
    ) {
      throw new Error(
        "Action Integrity envelope TTL must be a positive safe integer.",
      );
    }
  }

  issue(
    binding: ActionIntegrityBinding,
  ): ActionIntegrityEnvelope {
    validateBinding(binding);

    const now = this.now();

    if (!Number.isFinite(now)) {
      throw new Error(
        "Action Integrity clock returned an invalid timestamp.",
      );
    }

    const body = {
      version: "1.0.0" as const,
      envelopeId: randomUUID(),
      agentId: binding.agentId,
      resource: binding.resource,
      action: binding.action,
      traceId: binding.traceId,
      decisionId: binding.decisionId,
      executionId: binding.executionId,
      evidenceId: binding.evidenceId,
      requestHash: hashActionRequest(binding.request),
      nonce: randomUUID(),
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.ttlMs).toISOString(),
    };

    const bindingHash = hashActionRequest(body);

    const envelope: ActionIntegrityEnvelope =
      Object.freeze({
        ...body,
        bindingHash,
      });

    // A hash alone is not an authentication signature.
    // The private WeakMap establishes issuer provenance
    // for this runtime process.
    this.issued.set(envelope, bindingHash);

    return envelope;
  }

  verify(
    envelope: ActionIntegrityEnvelope,
    binding: ActionIntegrityBinding,
  ): ActionIntegrityVerification {
    try {
      if (
        !envelope ||
        typeof envelope !== "object"
      ) {
        return {
          valid: false,
          reason: "Envelope is missing.",
        };
      }

      const issuedHash =
        this.issued.get(envelope);

      if (
        !issuedHash ||
        issuedHash !== envelope.bindingHash
      ) {
        return {
          valid: false,
          reason: "Envelope was not issued by this runtime.",
        };
      }

      validateBinding(binding);

      if (
        envelope.agentId !== binding.agentId ||
        envelope.resource !== binding.resource ||
        envelope.action !== binding.action ||
        envelope.traceId !== binding.traceId ||
        envelope.decisionId !== binding.decisionId ||
        envelope.executionId !== binding.executionId ||
        envelope.evidenceId !== binding.evidenceId
      ) {
        return {
          valid: false,
          reason: "Action identity or execution binding mismatch.",
        };
      }

      const expectedRequestHash =
        hashActionRequest(binding.request);

      if (
        expectedRequestHash !==
        envelope.requestHash
      ) {
        return {
          valid: false,
          reason: "Request binding mismatch.",
        };
      }

      const {
        bindingHash,
        ...body
      } = envelope;

      if (
        hashActionRequest(body) !== bindingHash
      ) {
        return {
          valid: false,
          reason: "Envelope integrity hash mismatch.",
        };
      }

      const issuedAt =
        Date.parse(envelope.issuedAt);

      const expiresAt =
        Date.parse(envelope.expiresAt);

      if (
        !Number.isFinite(issuedAt) ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= issuedAt
      ) {
        return {
          valid: false,
          reason: "Invalid envelope validity window.",
        };
      }

      if (this.now() >= expiresAt) {
        return {
          valid: false,
          reason: "Envelope expired.",
        };
      }

      return {
        valid: true,
        reason: "Action Integrity binding verified.",
      };
    } catch (error) {
      return {
        valid: false,
        reason:
          error instanceof Error
            ? error.message
            : "Envelope verification failed.",
      };
    }
  }

  consume(
    envelope: ActionIntegrityEnvelope,
    binding: ActionIntegrityBinding,
  ): void {
    if (this.consumed.has(envelope)) {
      throw new Error(
        "[ACTION_INTEGRITY:BLOCK] Envelope has already been consumed.",
      );
    }

    const verification =
      this.verify(envelope, binding);

    if (!verification.valid) {
      throw new Error(
        `[ACTION_INTEGRITY:BLOCK] ${verification.reason}`,
      );
    }

    // Synchronous check-and-set within this issuer instance.
    this.consumed.add(envelope);
  }
}
