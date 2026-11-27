import {
  verify as verifySignature,
} from "node:crypto";

import {
  canonicalJson,
  normalizeActionIntegrityIdentityV2,
  normalizeActionIntegrityCorrelationV2,
  normalizeActionIntegrityDelegationV2,
  normalizeActionIntegrityBindingV2,
  requiredIdentifier,
  type ActionIntegrityBindingV2,
  type ActionIntegrityEnvelopeV2,
  type ActionIntegrityUnsignedEnvelopeV2,
} from "./action-integrity-envelope-v2";

import { ActionIntegrityKeyring } from "./action-integrity-keyring";

export interface ActionIntegrityVerificationResult {
  readonly valid: boolean;
  readonly reason: string;
}

export interface ActionIntegrityVerifierOptions {
  readonly now?: () => number;
  readonly maxClockSkewMs?: number;
  readonly maxTtlMs?: number;
}

function invalid(reason: string): ActionIntegrityVerificationResult {
  return {
    valid: false,
    reason,
  };
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): void {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();

  if (
    actual.length !== wanted.length ||
    actual.some((key, index) => key !== wanted[index])
  ) {
    throw new Error("Envelope contains missing or unexpected fields.");
  }
}

function record(value: unknown): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new Error("Envelope must be an object.");
  }

  const prototype = Object.getPrototypeOf(value);

  if (
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    throw new Error("Envelope must be a plain object.");
  }

  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") {
      throw new Error("Envelope cannot contain symbol keys.");
    }

    const descriptor =
      Object.getOwnPropertyDescriptor(value, key);

    if (
      !descriptor ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    ) {
      throw new Error(
        "Envelope cannot contain hidden properties or accessors.",
      );
    }
  }

  return value as Record<string, unknown>;
}

export class ActionIntegrityVerifier {
  private readonly now: () => number;
  private readonly maxClockSkewMs: number;
  private readonly maxTtlMs: number;

  constructor(
    private readonly keyring: ActionIntegrityKeyring,
    options: ActionIntegrityVerifierOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.maxClockSkewMs = options.maxClockSkewMs ?? 30_000;
    this.maxTtlMs = options.maxTtlMs ?? 60 * 60 * 1000;

    if (
      !Number.isSafeInteger(this.maxClockSkewMs) ||
      this.maxClockSkewMs < 0 ||
      !Number.isSafeInteger(this.maxTtlMs) ||
      this.maxTtlMs <= 0
    ) {
      throw new Error("Invalid verifier time configuration.");
    }
  }

  verify(
    candidate: unknown,
    binding: ActionIntegrityBindingV2,
  ): ActionIntegrityVerificationResult {
    try {
      const envelope = record(candidate);

      exactKeys(envelope, [
        "version",
        "algorithm",
        "keyId",
        "issuedAt",
        "expiresAt",
        "nonce",
        "identity",
        "resource",
        "action",
        "requestHash",
        "correlation",
        "delegation",
        "signature",
      ]);

      if (envelope.version !== 2) {
        return invalid("Unsupported envelope version.");
      }

      if (envelope.algorithm !== "Ed25519") {
        return invalid("Unsupported signature algorithm.");
      }

      const keyId = requiredIdentifier(envelope.keyId, "keyId");

      if (
        !Number.isSafeInteger(envelope.issuedAt) ||
        !Number.isSafeInteger(envelope.expiresAt)
      ) {
        return invalid("Invalid envelope timestamps.");
      }

      const issuedAt = envelope.issuedAt as number;
      const expiresAt = envelope.expiresAt as number;

      if (expiresAt <= issuedAt) {
        return invalid("Invalid envelope validity interval.");
      }

      if (expiresAt - issuedAt > this.maxTtlMs) {
        return invalid("Envelope TTL exceeds verifier maximum.");
      }

      if (
        typeof envelope.nonce !== "string" ||
        !/^[0-9a-f]{64}$/.test(envelope.nonce)
      ) {
        return invalid("Invalid envelope nonce.");
      }

      if (
        typeof envelope.requestHash !== "string" ||
        !/^sha256:[0-9a-f]{64}$/.test(envelope.requestHash)
      ) {
        return invalid("Invalid request hash.");
      }

      if (typeof envelope.signature !== "string") {
        return invalid("Missing Ed25519 signature.");
      }

      const signature = Buffer.from(
        envelope.signature,
        "base64url",
      );

      if (
        signature.length !== 64 ||
        signature.toString("base64url") !== envelope.signature
      ) {
        return invalid("Malformed Ed25519 signature.");
      }

      const unsigned: ActionIntegrityUnsignedEnvelopeV2 = {
        version: 2,
        algorithm: "Ed25519",
        keyId,
        issuedAt,
        expiresAt,
        nonce: envelope.nonce,
        identity: normalizeActionIntegrityIdentityV2(
          envelope.identity,
        ),
        resource: requiredIdentifier(envelope.resource, "resource"),
        action: requiredIdentifier(envelope.action, "action"),
        requestHash: envelope.requestHash,
        correlation: normalizeActionIntegrityCorrelationV2(
          envelope.correlation,
        ),
        delegation: normalizeActionIntegrityDelegationV2(
          envelope.delegation,
          requiredIdentifier(
            record(envelope.identity).agentId,
            "agentId",
          ),
        ),
      };

      const expected =
        normalizeActionIntegrityBindingV2(binding);

      const actualFields = {
        identity: unsigned.identity,
        resource: unsigned.resource,
        action: unsigned.action,
        requestHash: unsigned.requestHash,
        correlation: unsigned.correlation,
        delegation: unsigned.delegation,
      };

      if (
        canonicalJson(actualFields) !==
        canonicalJson(expected)
      ) {
        return invalid("Request or identity binding mismatch.");
      }

      const now = this.now();

      if (!Number.isSafeInteger(now)) {
        return invalid("Invalid verifier clock.");
      }

      if (issuedAt > now + this.maxClockSkewMs) {
        return invalid("Envelope issued in the future.");
      }

      if (now >= expiresAt) {
        return invalid("Envelope expired.");
      }

      const publicKey =
        this.keyring.resolveVerificationKey(keyId, now);

      const signaturePayload = Buffer.concat([
        Buffer.from(
          "AEGISORA_ACTION_INTEGRITY_ENVELOPE_V2\0",
          "utf8",
        ),
        Buffer.from(canonicalJson(unsigned), "utf8"),
      ]);

      const valid = verifySignature(
        null,
        signaturePayload,
        publicKey,
        signature,
      );

      if (!valid) {
        return invalid("Ed25519 signature verification failed.");
      }

      return {
        valid: true,
        reason: "Envelope cryptographically verified.",
      };
    } catch (error) {
      return invalid(
        error instanceof Error
          ? error.message
          : "Envelope verification failed.",
      );
    }
  }

  verifySerialized(
    serialized: string,
    binding: ActionIntegrityBindingV2,
  ): ActionIntegrityVerificationResult {
    try {
      return this.verify(JSON.parse(serialized), binding);
    } catch {
      return invalid("Invalid serialized envelope.");
    }
  }
}