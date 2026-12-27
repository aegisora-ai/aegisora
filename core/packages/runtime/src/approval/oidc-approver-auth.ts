import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import type { JsonWebKey, KeyObject } from "node:crypto";
import { types } from "node:util";
import type { ApproverVerifier, VerifiedApprover } from "./approver-auth";

export type OidcSigningAlgorithm = "RS256" | "ES256";

export interface OidcJwk extends JsonWebKey {
  readonly kty?: string;
  readonly kid?: string;
  readonly alg?: string;
  readonly use?: string;
  readonly crv?: string;
  readonly n?: string;
  readonly e?: string;
  readonly x?: string;
  readonly y?: string;
}

export interface OidcApproverVerifierOptions {
  /** Expected OIDC `iss` claim (exact match). */
  readonly issuer: string;
  /** Expected OIDC `aud` claim (must equal `aud` or appear in an `aud` string array). */
  readonly audience: string;
  /** Non-empty allow-list of OIDC `sub` values permitted to approve requests. */
  readonly allowedSubjects: readonly string[];
  /**
   * Verification public key as a PEM string, public `KeyObject`, or public JWK.
   * Provide `publicKey`, `jwks`, or both.
   */
  readonly publicKey?: string | KeyObject | OidcJwk;
  /**
   * Verification public JWKs (or a `{ keys: [...] }` JWKS document).
   * When multiple keys are configured, the token header `kid` must match a key's `kid`.
   */
  readonly jwks?: readonly OidcJwk[] | { readonly keys: readonly OidcJwk[] };
  /** Allowed asymmetric JWS algorithms. Defaults to `["RS256", "ES256"]`. */
  readonly algorithms?: readonly OidcSigningAlgorithm[];
  /**
   * Optional string claim mapped to `actorId` (defaults to `"sub"`).
   * The token's `sub` claim must still be valid and listed in `allowedSubjects`.
   */
  readonly actorClaim?: string;
  /** Clock returning epoch milliseconds. Defaults to `Date.now`. */
  readonly now?: () => number;
}

interface NormalizedVerificationKey {
  readonly keyObject: KeyObject;
  readonly keyAlg: OidcSigningAlgorithm;
  readonly restrictedAlg?: OidcSigningAlgorithm;
  readonly kid?: string;
}

const MAX_CREDENTIAL_LENGTH = 4096;
const MAX_ID_LENGTH = 128;
const MIN_RSA_MODULUS_BITS = 2048;
const ES256_SIGNATURE_BYTES = 64;
const INVALID = "Approver credential is invalid or expired.";
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const SUPPORTED_ALGORITHMS = new Set<OidcSigningAlgorithm>(["RS256", "ES256"]);
const DISALLOWED_ACTOR_CLAIMS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "iss",
  "aud",
  "exp",
  "nbf",
  "iat",
  "jti",
  "nonce",
  "azp",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validTrimmedString(value: unknown, maxLength?: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    (maxLength === undefined || value.length <= maxLength) &&
    value.trim() === value
  );
}

function validActor(actorId: unknown): actorId is string {
  return validTrimmedString(actorId, MAX_ID_LENGTH);
}

function decodeBase64Url(part: string): Buffer | undefined {
  if (part.length === 0 || !BASE64URL_RE.test(part)) return undefined;
  const decoded = Buffer.from(part, "base64url");
  if (decoded.length === 0 || decoded.toString("base64url") !== part) return undefined;
  return decoded;
}

function validatePublicKeyObject(keyObject: KeyObject): OidcSigningAlgorithm {
  if (keyObject.type !== "public") {
    throw new Error("Verification key must be a public key.");
  }
  if (keyObject.asymmetricKeyType === "rsa") {
    const modulusLength = keyObject.asymmetricKeyDetails?.modulusLength ?? 0;
    if (modulusLength < MIN_RSA_MODULUS_BITS) {
      throw new Error(`RSA verification key must be at least ${MIN_RSA_MODULUS_BITS} bits.`);
    }
    return "RS256";
  }
  if (keyObject.asymmetricKeyType === "ec") {
    if (keyObject.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      throw new Error("EC verification key must use the P-256 (prime256v1) curve for ES256.");
    }
    return "ES256";
  }
  throw new Error("Verification key must be an RSA (>= 2048 bits) or EC P-256 public key.");
}

function normalizeJwk(jwk: OidcJwk): NormalizedVerificationKey {
  if (!isPlainObject(jwk)) {
    throw new Error("JWK must be an object.");
  }
  if (
    jwk.d !== undefined ||
    jwk.p !== undefined ||
    jwk.q !== undefined ||
    jwk.dp !== undefined ||
    jwk.dq !== undefined ||
    jwk.qi !== undefined ||
    jwk.oth !== undefined ||
    jwk.k !== undefined
  ) {
    throw new Error("JWK must be a public key without private or symmetric key material.");
  }
  if (jwk.use !== undefined && jwk.use !== "sig") {
    throw new Error('JWK use must be "sig" when specified.');
  }
  if (jwk.key_ops !== undefined && (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes("verify"))) {
    throw new Error('JWK key_ops must include "verify" when specified.');
  }
  let kid: string | undefined;
  if (jwk.kid !== undefined) {
    if (!validTrimmedString(jwk.kid, MAX_ID_LENGTH)) {
      throw new Error("JWK kid must be a non-empty string without surrounding whitespace (max 128 characters).");
    }
    kid = jwk.kid;
  }
  let restrictedAlg: OidcSigningAlgorithm | undefined;
  if (jwk.alg !== undefined) {
    if (typeof jwk.alg !== "string" || !SUPPORTED_ALGORITHMS.has(jwk.alg as OidcSigningAlgorithm)) {
      throw new Error('JWK alg must be "RS256" or "ES256" when specified.');
    }
    restrictedAlg = jwk.alg as OidcSigningAlgorithm;
  }

  let cleanJwk: JsonWebKey;
  if (jwk.kty === "RSA") {
    if (restrictedAlg !== undefined && restrictedAlg !== "RS256") {
      throw new Error('RSA JWK alg must be "RS256".');
    }
    if (!validTrimmedString(jwk.n) || !validTrimmedString(jwk.e)) {
      throw new Error("RSA JWK requires non-empty string n and e parameters.");
    }
    cleanJwk = { kty: "RSA", n: jwk.n, e: jwk.e };
  } else if (jwk.kty === "EC") {
    if (restrictedAlg !== undefined && restrictedAlg !== "ES256") {
      throw new Error('EC JWK alg must be "ES256".');
    }
    if (jwk.crv !== "P-256" || !validTrimmedString(jwk.x) || !validTrimmedString(jwk.y)) {
      throw new Error('EC JWK requires crv "P-256" and non-empty string x and y parameters.');
    }
    cleanJwk = { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
  } else {
    throw new Error('JWK kty must be "RSA" or "EC".');
  }

  let keyObject: KeyObject;
  try {
    keyObject = createPublicKey({ key: cleanJwk, format: "jwk" });
  } catch {
    throw new Error("Failed to import public JWK.");
  }
  const keyAlg = validatePublicKeyObject(keyObject);
  return {
    keyObject,
    keyAlg,
    ...(restrictedAlg !== undefined ? { restrictedAlg } : {}),
    ...(kid !== undefined ? { kid } : {}),
  };
}

function normalizePublicKeyInput(input: string | KeyObject | OidcJwk): NormalizedVerificationKey {
  if (typeof input === "string") {
    const pem = input.trim();
    if (pem.length === 0) {
      throw new Error("publicKey PEM must be a non-empty string.");
    }
    if (/PRIVATE KEY/i.test(pem)) {
      throw new Error("publicKey PEM must not contain a private key.");
    }
    let keyObject: KeyObject;
    try {
      keyObject = createPublicKey(pem);
    } catch {
      throw new Error("Failed to parse publicKey PEM.");
    }
    return { keyObject, keyAlg: validatePublicKeyObject(keyObject) };
  }
  if (types.isKeyObject(input)) {
    return { keyObject: input, keyAlg: validatePublicKeyObject(input) };
  }
  return normalizeJwk(input);
}

function extractJwkList(jwks: OidcApproverVerifierOptions["jwks"]): readonly OidcJwk[] {
  if (Array.isArray(jwks)) {
    return jwks;
  }
  if (isPlainObject(jwks) && Array.isArray((jwks as { readonly keys?: unknown }).keys)) {
    return (jwks as { readonly keys: readonly OidcJwk[] }).keys;
  }
  throw new Error("jwks must be an array of JWKs or an object with a keys array.");
}

function verifyJwsSignature(
  alg: OidcSigningAlgorithm,
  signingInput: Buffer,
  keyObject: KeyObject,
  signature: Buffer,
): boolean {
  try {
    if (alg === "ES256") {
      if (signature.length !== ES256_SIGNATURE_BYTES) return false;
      return cryptoVerify("sha256", signingInput, { key: keyObject, dsaEncoding: "ieee-p1363" }, signature);
    }
    return cryptoVerify("sha256", signingInput, keyObject, signature);
  } catch {
    return false;
  }
}

/**
 * Reference OIDC ID token `ApproverVerifier` using `node:crypto` only (`RS256` and `ES256`).
 * Validates signature, `iss`, `aud`, `exp` (and optional `nbf`), and an explicit `allowedSubjects` allow-list.
 */
export function createOidcApproverVerifier(options: OidcApproverVerifierOptions): ApproverVerifier {
  if (!isPlainObject(options)) {
    throw new Error("options must be an object.");
  }
  if (!validTrimmedString(options.issuer)) {
    throw new Error("issuer must be a non-empty string without surrounding whitespace.");
  }
  if (!validTrimmedString(options.audience)) {
    throw new Error("audience must be a non-empty string without surrounding whitespace.");
  }
  if (!Array.isArray(options.allowedSubjects) || options.allowedSubjects.length === 0) {
    throw new Error("allowedSubjects must be a non-empty array of allowed subject identifiers.");
  }
  for (const subject of options.allowedSubjects) {
    if (!validActor(subject)) {
      throw new Error(
        "allowedSubjects entries must be non-empty strings without surrounding whitespace (max 128 characters).",
      );
    }
  }

  const actorClaim = options.actorClaim ?? "sub";
  if (!validTrimmedString(actorClaim, MAX_ID_LENGTH) || DISALLOWED_ACTOR_CLAIMS.has(actorClaim)) {
    throw new Error("actorClaim must be a valid identity claim name.");
  }

  const rawAlgorithms = options.algorithms ?? ["RS256", "ES256"];
  if (!Array.isArray(rawAlgorithms) || rawAlgorithms.length === 0) {
    throw new Error('algorithms must be a non-empty array containing only "RS256" or "ES256".');
  }
  const allowedAlgorithms = new Set<OidcSigningAlgorithm>();
  for (const alg of rawAlgorithms) {
    if (!SUPPORTED_ALGORITHMS.has(alg)) {
      throw new Error('algorithms must contain only "RS256" or "ES256".');
    }
    allowedAlgorithms.add(alg);
  }

  if (options.now !== undefined && typeof options.now !== "function") {
    throw new Error("now must be a function returning epoch milliseconds.");
  }
  const now = options.now ?? Date.now;

  const normalizedKeys: NormalizedVerificationKey[] = [];
  if (options.publicKey !== undefined) {
    normalizedKeys.push(normalizePublicKeyInput(options.publicKey));
  }
  if (options.jwks !== undefined) {
    for (const jwk of extractJwkList(options.jwks)) {
      normalizedKeys.push(normalizeJwk(jwk));
    }
  }
  if (normalizedKeys.length === 0) {
    throw new Error("At least one public verification key (publicKey or jwks) is required.");
  }
  const hasCompatibleKey = normalizedKeys.some(
    (k) => allowedAlgorithms.has(k.keyAlg) && (k.restrictedAlg === undefined || allowedAlgorithms.has(k.restrictedAlg)),
  );
  if (!hasCompatibleKey) {
    throw new Error("No provided verification key matches the configured algorithms.");
  }
  if (
    normalizedKeys.length > 1 &&
    !normalizedKeys.some(
      (k) =>
        k.kid !== undefined &&
        allowedAlgorithms.has(k.keyAlg) &&
        (k.restrictedAlg === undefined || allowedAlgorithms.has(k.restrictedAlg)),
    )
  ) {
    throw new Error("When multiple verification keys are configured, at least one compatible key must include a kid.");
  }

  const issuer = options.issuer;
  const audience = options.audience;
  const allowedSubjects = new Set(options.allowedSubjects);

  const verifier: ApproverVerifier = {
    verify(credential: string): VerifiedApprover {
      if (typeof credential !== "string" || credential.length === 0 || credential.length > MAX_CREDENTIAL_LENGTH) {
        throw new Error(INVALID);
      }
      const parts = credential.split(".");
      if (parts.length !== 3) {
        throw new Error(INVALID);
      }
      const encodedHeader = parts[0]!;
      const encodedPayload = parts[1]!;
      const encodedSignature = parts[2]!;

      const headerBuf = decodeBase64Url(encodedHeader);
      const payloadBuf = decodeBase64Url(encodedPayload);
      const signatureBuf = decodeBase64Url(encodedSignature);
      if (!headerBuf || !payloadBuf || !signatureBuf) {
        throw new Error(INVALID);
      }

      let rawHeader: unknown;
      try {
        rawHeader = JSON.parse(headerBuf.toString("utf8"));
      } catch {
        throw new Error(INVALID);
      }
      if (!isPlainObject(rawHeader)) {
        throw new Error(INVALID);
      }
      if (rawHeader.crit !== undefined) {
        throw new Error(INVALID);
      }
      if (rawHeader.typ !== undefined && typeof rawHeader.typ !== "string") {
        throw new Error(INVALID);
      }
      if (typeof rawHeader.alg !== "string" || !allowedAlgorithms.has(rawHeader.alg as OidcSigningAlgorithm)) {
        throw new Error(INVALID);
      }
      const alg = rawHeader.alg as OidcSigningAlgorithm;

      let headerKid: string | undefined;
      if (rawHeader.kid !== undefined) {
        if (!validTrimmedString(rawHeader.kid, MAX_ID_LENGTH)) {
          throw new Error(INVALID);
        }
        headerKid = rawHeader.kid;
      }

      let candidates: NormalizedVerificationKey[];
      if (normalizedKeys.length > 1) {
        if (headerKid === undefined) {
          throw new Error(INVALID);
        }
        candidates = normalizedKeys.filter(
          (k) => k.kid === headerKid && k.keyAlg === alg && (k.restrictedAlg === undefined || k.restrictedAlg === alg),
        );
      } else {
        const only = normalizedKeys[0]!;
        const algMatches = only.keyAlg === alg && (only.restrictedAlg === undefined || only.restrictedAlg === alg);
        const kidMatches = headerKid === undefined || only.kid === undefined || only.kid === headerKid;
        candidates = algMatches && kidMatches ? [only] : [];
      }

      if (candidates.length === 0) {
        throw new Error(INVALID);
      }

      const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8");
      const verified = candidates.some((candidate) =>
        verifyJwsSignature(alg, signingInput, candidate.keyObject, signatureBuf),
      );
      if (!verified) {
        throw new Error(INVALID);
      }

      let rawClaims: unknown;
      try {
        rawClaims = JSON.parse(payloadBuf.toString("utf8"));
      } catch {
        throw new Error(INVALID);
      }
      if (!isPlainObject(rawClaims)) {
        throw new Error(INVALID);
      }

      if (rawClaims.iss !== issuer) {
        throw new Error(INVALID);
      }

      const aud = rawClaims.aud;
      if (typeof aud === "string") {
        if (aud !== audience) throw new Error(INVALID);
      } else if (Array.isArray(aud)) {
        if (
          aud.length === 0 ||
          !aud.every((entry): entry is string => typeof entry === "string" && entry.length > 0) ||
          !aud.includes(audience)
        ) {
          throw new Error(INVALID);
        }
      } else {
        throw new Error(INVALID);
      }

      const currentNow = now();
      if (typeof currentNow !== "number" || !Number.isFinite(currentNow)) {
        throw new Error(INVALID);
      }

      const exp = rawClaims.exp;
      if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= 0) {
        throw new Error(INVALID);
      }
      const expiresAt = exp * 1000;
      if (!Number.isFinite(expiresAt) || expiresAt <= currentNow) {
        throw new Error(INVALID);
      }

      if (rawClaims.nbf !== undefined) {
        if (typeof rawClaims.nbf !== "number" || !Number.isFinite(rawClaims.nbf) || rawClaims.nbf * 1000 > currentNow) {
          throw new Error(INVALID);
        }
      }

      if (rawClaims.iat !== undefined && (typeof rawClaims.iat !== "number" || !Number.isFinite(rawClaims.iat))) {
        throw new Error(INVALID);
      }

      const sub = rawClaims.sub;
      if (!validActor(sub) || !allowedSubjects.has(sub)) {
        throw new Error(INVALID);
      }

      let actorId = sub;
      if (actorClaim !== "sub") {
        if (!Object.prototype.hasOwnProperty.call(rawClaims, actorClaim)) {
          throw new Error(INVALID);
        }
        const mapped = rawClaims[actorClaim];
        if (!validActor(mapped)) {
          throw new Error(INVALID);
        }
        actorId = mapped;
      }

      return { actorId, expiresAt };
    },
  };

  return Object.freeze(verifier);
}
