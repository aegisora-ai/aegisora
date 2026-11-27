import { createHash } from "node:crypto";

export interface ActionIntegrityIdentityV2 {
  readonly mode: "enterprise" | "local";
  readonly workspaceId: string | null;
  readonly principalId: string | null;
  readonly agentId: string;
}

export interface ActionIntegrityCorrelationV2 {
  readonly traceId: string | null;
  readonly decisionId: string | null;
  readonly executionId: string | null;
  readonly evidenceId: string | null;
}

export interface DelegationLinkV2 {
  readonly capabilityId: string;
  readonly issuerAgentId: string;
  readonly delegateAgentId: string;
}

export interface ActionIntegrityBindingV2 {
  readonly identity: ActionIntegrityIdentityV2;
  readonly resource: string;
  readonly action: string;
  readonly request: unknown;
  readonly correlation?: Partial<ActionIntegrityCorrelationV2>;
  readonly delegation?: readonly DelegationLinkV2[];
}

export interface ActionIntegrityBindingFieldsV2 {
  readonly identity: ActionIntegrityIdentityV2;
  readonly resource: string;
  readonly action: string;
  readonly requestHash: string;
  readonly correlation: ActionIntegrityCorrelationV2;
  readonly delegation: readonly DelegationLinkV2[];
}

export interface ActionIntegrityUnsignedEnvelopeV2
  extends ActionIntegrityBindingFieldsV2 {
  readonly version: 2;
  readonly algorithm: "Ed25519";
  readonly keyId: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly nonce: string;
}

export interface ActionIntegrityEnvelopeV2
  extends ActionIntegrityUnsignedEnvelopeV2 {
  readonly signature: string;
}

function plainRecord(
  value: unknown,
  label: string,
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new Error(`${label} must be an object.`);
  }

  const prototype = Object.getPrototypeOf(value);

  if (
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    throw new Error(`${label} must be a plain object.`);
  }

  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") {
      throw new Error(`${label} cannot contain symbol keys.`);
    }

    const descriptor =
      Object.getOwnPropertyDescriptor(value, key);

    if (
      !descriptor ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    ) {
      throw new Error(
        `${label} cannot contain non-enumerable properties or accessors.`,
      );
    }
  }

  return value as Record<string, unknown>;
}

function exactKeys(
  record: Record<string, unknown>,
  expected: readonly string[],
  label: string,
): void {
  const actual = Object.keys(record).sort();
  const wanted = [...expected].sort();

  if (
    actual.length !== wanted.length ||
    actual.some((key, index) => key !== wanted[index])
  ) {
    throw new Error(`${label} contains missing or unexpected fields.`);
  }
}

function allowedKeys(
  record: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw new Error(`${label} contains unexpected field: ${key}`);
    }
  }
}

export function requiredIdentifier(
  value: unknown,
  label: string,
): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim() !== value ||
    value.length > 512
  ) {
    throw new Error(`${label} is invalid.`);
  }

  return value;
}

/**
 * Strict deterministic JSON encoding.
 *
 * Rejects non-finite numbers, undefined, BigInt, cycles,
 * accessors, class instances and other ambiguous values.
 */
export function canonicalJson(value: unknown): string {
  const ancestors = new Set<object>();

  function encode(input: unknown): string {
    if (input === null) {
      return "null";
    }

    if (typeof input === "string") {
      return JSON.stringify(input);
    }

    if (typeof input === "boolean") {
      return input ? "true" : "false";
    }

    if (typeof input === "number") {
      if (!Number.isFinite(input)) {
        throw new Error("Non-finite numbers are not canonical.");
      }

      return JSON.stringify(input);
    }

    if (typeof input !== "object") {
      throw new Error(
        `Unsupported canonical value type: ${typeof input}`,
      );
    }

    if (ancestors.has(input)) {
      throw new Error("Circular request structure.");
    }

    ancestors.add(input);

    try {
      if (Array.isArray(input)) {
        for (const key of Reflect.ownKeys(input)) {
          if (typeof key !== "string") {
            throw new Error("Arrays cannot contain symbol keys.");
          }

          if (key === "length") {
            continue;
          }

          const index = Number(key);

          if (
            !Number.isInteger(index) ||
            index < 0 ||
            index >= input.length ||
            String(index) !== key
          ) {
            throw new Error("Arrays cannot contain custom properties.");
          }

          const descriptor =
            Object.getOwnPropertyDescriptor(input, key);

          if (
            !descriptor ||
            !descriptor.enumerable ||
            !("value" in descriptor)
          ) {
            throw new Error(
              "Array elements cannot be non-enumerable or accessors.",
            );
          }
        }

        if (Reflect.ownKeys(input).length !== input.length + 1) {
          throw new Error("Sparse or extended arrays are not canonical.");
        }

        const values: string[] = [];

        for (let index = 0; index < input.length; index++) {
          if (!Object.prototype.hasOwnProperty.call(input, index)) {
            throw new Error("Sparse arrays are not canonical.");
          }

          const descriptor =
            Object.getOwnPropertyDescriptor(input, String(index));

          if (!descriptor || !("value" in descriptor)) {
            throw new Error("Array accessors are not canonical.");
          }

          values.push(encode(descriptor.value));
        }

        return `[${values.join(",")}]`;
      }

      const record = plainRecord(input, "Canonical value");
      const descriptors = Object.getOwnPropertyDescriptors(input);
      const keys = Object.keys(record).sort();

      const entries: string[] = [];

      for (const key of keys) {
        const descriptor = descriptors[key];

        if (!descriptor || !descriptor.enumerable) {
          continue;
        }

        if (!("value" in descriptor)) {
          throw new Error("Object accessors are not canonical.");
        }

        entries.push(
          `${JSON.stringify(key)}:${encode(descriptor.value)}`,
        );
      }

      return `{${entries.join(",")}}`;
    } finally {
      ancestors.delete(input);
    }
  }

  return encode(value);
}

export function hashActionRequestV2(
  request: unknown,
): string {
  const hash = createHash("sha256")
    .update("AEGISORA_ACTION_REQUEST_V2\0", "utf8")
    .update(canonicalJson(request), "utf8")
    .digest("hex");

  return `sha256:${hash}`;
}

export function normalizeActionIntegrityIdentityV2(
  value: unknown,
): ActionIntegrityIdentityV2 {
  const record = plainRecord(value, "Identity");

  exactKeys(
    record,
    ["mode", "workspaceId", "principalId", "agentId"],
    "Identity",
  );

  const mode = record.mode;
  const agentId = requiredIdentifier(record.agentId, "agentId");

  if (
    record.workspaceId !== null &&
    typeof record.workspaceId !== "string"
  ) {
    throw new Error("workspaceId must be a string or null.");
  }

  if (
    record.principalId !== null &&
    typeof record.principalId !== "string"
  ) {
    throw new Error("principalId must be a string or null.");
  }

  const workspaceId =
    record.workspaceId === null
      ? null
      : requiredIdentifier(record.workspaceId, "workspaceId");

  const principalId =
    record.principalId === null
      ? null
      : requiredIdentifier(record.principalId, "principalId");

  if (mode === "enterprise") {
    if (!workspaceId || !principalId) {
      throw new Error(
        "Enterprise identity requires workspace and principal.",
      );
    }
  } else if (mode === "local") {
    if (principalId !== null) {
      throw new Error(
        "Local identity cannot assert an authenticated principal.",
      );
    }
  } else {
    throw new Error("Unknown identity mode.");
  }

  return {
    mode,
    workspaceId,
    principalId,
    agentId,
  };
}

export function normalizeActionIntegrityCorrelationV2(
  value?: unknown,
): ActionIntegrityCorrelationV2 {
  if (value === undefined || value === null) {
    return {
      traceId: null,
      decisionId: null,
      executionId: null,
      evidenceId: null,
    };
  }

  const record = plainRecord(value, "Correlation");

  allowedKeys(
    record,
    ["traceId", "decisionId", "executionId", "evidenceId"],
    "Correlation",
  );

  const normalize = (field: string): string | null => {
    const item = record[field];

    return item === undefined || item === null
      ? null
      : requiredIdentifier(item, field);
  };

  return {
    traceId: normalize("traceId"),
    decisionId: normalize("decisionId"),
    executionId: normalize("executionId"),
    evidenceId: normalize("evidenceId"),
  };
}

export function normalizeActionIntegrityDelegationV2(
  value: unknown,
  executingAgentId: string,
): readonly DelegationLinkV2[] {
  if (value === undefined || value === null) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error("Delegation must be an array.");
  }

  const result: DelegationLinkV2[] = [];
  const capabilityIds = new Set<string>();

  for (const item of value) {
    const record = plainRecord(item, "Delegation link");

    exactKeys(
      record,
      ["capabilityId", "issuerAgentId", "delegateAgentId"],
      "Delegation link",
    );

    const link: DelegationLinkV2 = {
      capabilityId: requiredIdentifier(
        record.capabilityId,
        "capabilityId",
      ),
      issuerAgentId: requiredIdentifier(
        record.issuerAgentId,
        "issuerAgentId",
      ),
      delegateAgentId: requiredIdentifier(
        record.delegateAgentId,
        "delegateAgentId",
      ),
    };

    if (link.issuerAgentId === link.delegateAgentId) {
      throw new Error("Delegation cannot target its own issuer.");
    }

    if (capabilityIds.has(link.capabilityId)) {
      throw new Error("Duplicate delegation capability.");
    }

    capabilityIds.add(link.capabilityId);

    const previous = result[result.length - 1];

    if (
      previous &&
      previous.delegateAgentId !== link.issuerAgentId
    ) {
      throw new Error("Delegation chain is disconnected.");
    }

    result.push(link);
  }

  if (
    result.length > 0 &&
    result[result.length - 1].delegateAgentId !== executingAgentId
  ) {
    throw new Error(
      "Delegation chain does not terminate at the executing agent.",
    );
  }

  return result;
}

export function normalizeActionIntegrityBindingV2(
  binding: ActionIntegrityBindingV2,
): ActionIntegrityBindingFieldsV2 {
  const record = plainRecord(binding, "Binding");

  allowedKeys(
    record,
    [
      "identity",
      "resource",
      "action",
      "request",
      "correlation",
      "delegation",
    ],
    "Binding",
  );

  const identity =
    normalizeActionIntegrityIdentityV2(record.identity);

  return {
    identity,
    resource: requiredIdentifier(record.resource, "resource"),
    action: requiredIdentifier(record.action, "action"),
    requestHash: hashActionRequestV2(record.request),
    correlation:
      normalizeActionIntegrityCorrelationV2(record.correlation),
    delegation:
      normalizeActionIntegrityDelegationV2(
        record.delegation,
        identity.agentId,
      ),
  };
}