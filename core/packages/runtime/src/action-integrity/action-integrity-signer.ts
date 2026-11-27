import {
  randomBytes,
  sign,
} from "node:crypto";

import {
  canonicalJson,
  normalizeActionIntegrityBindingV2,
  type ActionIntegrityBindingV2,
  type ActionIntegrityEnvelopeV2,
  type ActionIntegrityUnsignedEnvelopeV2,
} from "./action-integrity-envelope-v2";

import { ActionIntegrityKeyring } from "./action-integrity-keyring";

export interface ActionIntegritySignerOptions {
  readonly ttlMs: number;
  readonly now?: () => number;
}

function deepFreeze<T>(value: T): T {
  if (
    value === null ||
    typeof value !== "object" ||
    Object.isFrozen(value)
  ) {
    return value;
  }

  for (const key of Reflect.ownKeys(value as object)) {
    const descriptor =
      Object.getOwnPropertyDescriptor(value, key);

    if (descriptor && "value" in descriptor) {
      deepFreeze(descriptor.value);
    }
  }

  return Object.freeze(value);
}

/**
 * Signs a supplied identity and request binding.
 *
 * This component does not authenticate the principal.
 * Its caller must obtain identity from a trusted authority.
 */
export class ActionIntegritySigner {
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(
    private readonly keyring: ActionIntegrityKeyring,
    options: ActionIntegritySignerOptions,
  ) {
    if (
      !Number.isSafeInteger(options.ttlMs) ||
      options.ttlMs <= 0
    ) {
      throw new Error("Signer TTL must be a positive integer.");
    }

    this.ttlMs = options.ttlMs;
    this.now = options.now ?? Date.now;
  }

  issue(
    binding: ActionIntegrityBindingV2,
  ): ActionIntegrityEnvelopeV2 {
    const fields =
      normalizeActionIntegrityBindingV2(binding);

    const issuedAt = this.now();

    if (!Number.isSafeInteger(issuedAt)) {
      throw new Error("Invalid signer clock.");
    }

    const expiresAt = issuedAt + this.ttlMs;

    if (!Number.isSafeInteger(expiresAt)) {
      throw new Error("Invalid envelope expiration.");
    }

    const keyId = this.keyring.getActiveKeyId(issuedAt);

    const unsigned: ActionIntegrityUnsignedEnvelopeV2 = {
      version: 2,
      algorithm: "Ed25519",
      keyId,
      issuedAt,
      expiresAt,
      nonce: randomBytes(32).toString("hex"),
      ...fields,
    };

    const signaturePayload = Buffer.concat([
      Buffer.from(
        "AEGISORA_ACTION_INTEGRITY_ENVELOPE_V2\0",
        "utf8",
      ),
      Buffer.from(canonicalJson(unsigned), "utf8"),
    ]);

    const signature = this.keyring.signWithActiveKey(
      keyId,
      signaturePayload,
      issuedAt,
    );

    return deepFreeze({
      ...unsigned,
      signature,
    });
  }
}