import {
  createPublicKey,
  sign,
  type KeyObject,
} from "node:crypto";

type KeyState = "active" | "verify-only" | "revoked";

interface KeyRecord {
  readonly publicKey: KeyObject;
  readonly privateKey?: KeyObject;
  readonly notBeforeMs: number;
  readonly notAfterMs: number;
  state: KeyState;
}

export interface RegisterActionIntegrityKeyInput {
  readonly keyId: string;
  readonly publicKey: KeyObject;
  readonly privateKey?: KeyObject;
  readonly notBeforeMs?: number;
  readonly notAfterMs?: number;
}

/**
 * Private keys remain inside this object.
 * They are never returned by its public API.
 */
export class ActionIntegrityKeyring {
  readonly #keys = new Map<string, KeyRecord>();
  #activeKeyId?: string;

  registerKey(input: RegisterActionIntegrityKeyInput): void {
    const keyId = input.keyId;

    if (
      typeof keyId !== "string" ||
      keyId.length === 0 ||
      keyId.trim() !== keyId ||
      keyId.length > 128
    ) {
      throw new Error("Invalid keyId.");
    }

    if (this.#keys.has(keyId)) {
      throw new Error(`Duplicate keyId: ${keyId}`);
    }

    if (
      input.publicKey.type !== "public" ||
      input.publicKey.asymmetricKeyType !== "ed25519"
    ) {
      throw new Error("Public key must be Ed25519.");
    }

    if (input.privateKey) {
      if (
        input.privateKey.type !== "private" ||
        input.privateKey.asymmetricKeyType !== "ed25519"
      ) {
        throw new Error("Private key must be Ed25519.");
      }

      const derived = createPublicKey(input.privateKey);

      const expectedDer = Buffer.from(
        input.publicKey.export({
          type: "spki",
          format: "der",
        }),
      );

      const actualDer = Buffer.from(
        derived.export({
          type: "spki",
          format: "der",
        }),
      );

      if (!expectedDer.equals(actualDer)) {
        throw new Error("Public and private key pair mismatch.");
      }
    }

    const notBeforeMs = input.notBeforeMs ?? 0;
    const notAfterMs = input.notAfterMs ?? Number.MAX_SAFE_INTEGER;

    if (
      !Number.isSafeInteger(notBeforeMs) ||
      !Number.isSafeInteger(notAfterMs) ||
      notAfterMs <= notBeforeMs
    ) {
      throw new Error("Invalid key validity period.");
    }

    this.#keys.set(keyId, {
      publicKey: input.publicKey,
      privateKey: input.privateKey,
      notBeforeMs,
      notAfterMs,
      state: "verify-only",
    });
  }

  activateKey(keyId: string): void {
    const next = this.#keys.get(keyId);

    if (!next || next.state === "revoked") {
      throw new Error("Signing key is missing or revoked.");
    }

    if (!next.privateKey) {
      throw new Error("Public-only key cannot sign.");
    }

    const now = Date.now();

    if (now < next.notBeforeMs || now >= next.notAfterMs) {
      throw new Error("Signing key is outside its validity period.");
    }

    if (this.#activeKeyId) {
      const previous = this.#keys.get(this.#activeKeyId);

      if (previous && previous.state === "active") {
        previous.state = "verify-only";
      }
    }

    next.state = "active";
    this.#activeKeyId = keyId;
  }

  getActiveKeyId(now: number): string {
    if (!this.#activeKeyId) {
      throw new Error("No active signing key.");
    }

    const key = this.#keys.get(this.#activeKeyId);

    if (
      !key ||
      key.state !== "active" ||
      !key.privateKey ||
      now < key.notBeforeMs ||
      now >= key.notAfterMs
    ) {
      throw new Error("Active signing key is unavailable.");
    }

    return this.#activeKeyId;
  }

  signWithActiveKey(
    keyId: string,
    payload: Buffer,
    now: number,
  ): string {
    if (this.getActiveKeyId(now) !== keyId) {
      throw new Error("Signing key changed during authorization.");
    }

    const key = this.#keys.get(keyId);

    if (!key?.privateKey) {
      throw new Error("Private signing key unavailable.");
    }

    return sign(null, payload, key.privateKey)
      .toString("base64url");
  }

  resolveVerificationKey(
    keyId: string,
    now: number,
  ): KeyObject {
    const key = this.#keys.get(keyId);

    if (!key || key.state === "revoked") {
      throw new Error(`Unknown or revoked key: ${keyId}`);
    }

    if (now < key.notBeforeMs || now >= key.notAfterMs) {
      throw new Error("Verification key is outside its validity period.");
    }

    return key.publicKey;
  }

  revokeKey(keyId: string): boolean {
    const key = this.#keys.get(keyId);

    if (!key) {
      return false;
    }

    key.state = "revoked";

    if (this.#activeKeyId === keyId) {
      this.#activeKeyId = undefined;
    }

    return true;
  }

  exportPublicKeyPem(keyId: string): string {
    const key = this.#keys.get(keyId);

    if (!key || key.state === "revoked") {
      throw new Error("Public key is unavailable.");
    }

    return key.publicKey.export({
      type: "spki",
      format: "pem",
    }) as string;
  }
}