import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import type { KeyObject } from "node:crypto";
import test from "node:test";

import {
  createApprovalController,
  createOidcApproverVerifier,
  MemoryApprovalStore,
  PreviewingApprovalEngine,
} from "../src";
import type { OidcJwk, OidcSigningAlgorithm } from "../src";
import { createOidcApproverVerifier as createFromApprovalSubmodule } from "../src/approval";

const ISSUER = "https://idp.example.com";
const AUDIENCE = "aegisora-approvals";
const BASE_NOW_MS = 1_700_000_000_000;
const BASE_NOW_SEC = Math.floor(BASE_NOW_MS / 1000);

const rsaPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const rsaOtherPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ecPair = generateKeyPairSync("ec", { namedCurve: "P-256" });
const ecOtherPair = generateKeyPairSync("ec", { namedCurve: "P-256" });

const rsaPublicPem = rsaPair.publicKey.export({ type: "spki", format: "pem" }).toString();
const rsaPrivatePem = rsaPair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const rsaPublicJwk: OidcJwk = {
  ...rsaPair.publicKey.export({ format: "jwk" }),
  kid: "rsa-key-1",
  alg: "RS256",
  use: "sig",
};
const ecPublicJwk: OidcJwk = {
  ...ecPair.publicKey.export({ format: "jwk" }),
  kid: "ec-key-1",
  alg: "ES256",
  use: "sig",
};

function encodeJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function signJwt(params: {
  readonly alg: OidcSigningAlgorithm;
  readonly privateKey: KeyObject;
  readonly claims: Record<string, unknown>;
  readonly header?: Record<string, unknown>;
}): string {
  const header = {
    alg: params.alg,
    typ: "JWT",
    ...(params.header ?? {}),
  };
  const encodedHeader = encodeJson(header);
  const encodedPayload = encodeJson(params.claims);
  const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8");
  const signature =
    params.alg === "ES256"
      ? cryptoSign("sha256", signingInput, { key: params.privateKey, dsaEncoding: "ieee-p1363" })
      : cryptoSign("sha256", signingInput, params.privateKey);
  return `${encodedHeader}.${encodedPayload}.${signature.toString("base64url")}`;
}

function defaultClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: ISSUER,
    aud: AUDIENCE,
    sub: "approver-alice",
    iat: BASE_NOW_SEC - 30,
    exp: BASE_NOW_SEC + 300,
    ...overrides,
  };
}

test("re-exports createOidcApproverVerifier from runtime root and approval entrypoint", () => {
  assert.equal(createOidcApproverVerifier, createFromApprovalSubmodule);
});

test("verifies valid RS256 and ES256 OIDC ID tokens across PEM, KeyObject, JWK, and array aud", () => {
  const rsPemVerifier = createOidcApproverVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    allowedSubjects: ["approver-alice", "approver-bob"],
    publicKey: rsaPublicPem,
    now: () => BASE_NOW_MS,
  });

  const rsToken = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "idp-rotated-kid" },
    claims: defaultClaims({ exp: BASE_NOW_SEC + 600 }),
  });

  assert.deepEqual(rsPemVerifier.verify(rsToken), {
    actorId: "approver-alice",
    expiresAt: (BASE_NOW_SEC + 600) * 1000,
  });

  const esKeyVerifier = createOidcApproverVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    allowedSubjects: ["approver-bob"],
    publicKey: ecPair.publicKey,
    now: () => BASE_NOW_MS,
  });

  const esToken = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    claims: defaultClaims({
      sub: "approver-bob",
      aud: ["other-client", AUDIENCE],
      nbf: BASE_NOW_SEC,
    }),
  });

  assert.deepEqual(esKeyVerifier.verify(esToken), {
    actorId: "approver-bob",
    expiresAt: (BASE_NOW_SEC + 300) * 1000,
  });
});

test("matches kid across multiple JWKs and supports actorClaim while enforcing allowedSubjects on sub", () => {
  const verifier = createOidcApproverVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    allowedSubjects: ["oidc-sub-1", "oidc-sub-2"],
    jwks: { keys: [rsaPublicJwk, ecPublicJwk] },
    actorClaim: "email",
    now: () => BASE_NOW_MS,
  });

  const rsaSigned = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "rsa-key-1" },
    claims: defaultClaims({ sub: "oidc-sub-1", email: "alice@example.com" }),
  });
  assert.equal(verifier.verify(rsaSigned).actorId, "alice@example.com");

  const ecSigned = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ sub: "oidc-sub-2", email: "bob@example.com" }),
  });
  assert.equal(verifier.verify(ecSigned).actorId, "bob@example.com");

  const missingKid = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    claims: defaultClaims({ sub: "oidc-sub-1", email: "alice@example.com" }),
  });
  assert.throws(() => verifier.verify(missingKid), /Approver credential is invalid or expired\./);

  const unknownKid = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "unknown-key" },
    claims: defaultClaims({ sub: "oidc-sub-1", email: "alice@example.com" }),
  });
  assert.throws(() => verifier.verify(unknownKid), /Approver credential is invalid or expired\./);

  const mismatchedKeyForKid = signJwt({
    alg: "RS256",
    privateKey: rsaOtherPair.privateKey,
    header: { kid: "rsa-key-1" },
    claims: defaultClaims({ sub: "oidc-sub-1", email: "alice@example.com" }),
  });
  assert.throws(() => verifier.verify(mismatchedKeyForKid), /Approver credential is invalid or expired\./);

  const missingActorClaim = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "rsa-key-1" },
    claims: defaultClaims({ sub: "oidc-sub-1" }),
  });
  assert.throws(() => verifier.verify(missingActorClaim), /Approver credential is invalid or expired\./);
});

test("rejects expired tokens and future nbf tokens", () => {
  let currentNow = BASE_NOW_MS;
  const verifier = createOidcApproverVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    allowedSubjects: ["approver-alice"],
    publicKey: rsaPublicJwk,
    now: () => currentNow,
  });

  const token = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "rsa-key-1" },
    claims: defaultClaims({ exp: BASE_NOW_SEC + 60 }),
  });

  assert.equal(verifier.verify(token).actorId, "approver-alice");

  // Exact expiry boundary (exp * 1000 === now) must fail closed.
  currentNow = (BASE_NOW_SEC + 60) * 1000;
  assert.throws(() => verifier.verify(token), /Approver credential is invalid or expired\./);

  // Past expiry.
  currentNow = (BASE_NOW_SEC + 120) * 1000;
  assert.throws(() => verifier.verify(token), /Approver credential is invalid or expired\./);

  // Not-before in the future.
  currentNow = BASE_NOW_MS;
  const notYetValid = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "rsa-key-1" },
    claims: defaultClaims({ nbf: BASE_NOW_SEC + 10 }),
  });
  assert.throws(() => verifier.verify(notYetValid), /Approver credential is invalid or expired\./);
});

test("rejects wrong issuer, wrong audience, and unlisted or malformed subjects", () => {
  const verifier = createOidcApproverVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    allowedSubjects: ["approver-alice"],
    publicKey: ecPublicJwk,
    now: () => BASE_NOW_MS,
  });

  const wrongIssuer = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ iss: "https://evil.example.com" }),
  });
  assert.throws(() => verifier.verify(wrongIssuer), /Approver credential is invalid or expired\./);

  const wrongAudienceString = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ aud: "wrong-audience" }),
  });
  assert.throws(() => verifier.verify(wrongAudienceString), /Approver credential is invalid or expired\./);

  const wrongAudienceArray = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ aud: ["service-a", "service-b"] }),
  });
  assert.throws(() => verifier.verify(wrongAudienceArray), /Approver credential is invalid or expired\./);

  const malformedAudienceArray = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ aud: [AUDIENCE, 42] }),
  });
  assert.throws(() => verifier.verify(malformedAudienceArray), /Approver credential is invalid or expired\./);

  const unlistedSubject = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ sub: "approver-mallory" }),
  });
  assert.throws(() => verifier.verify(unlistedSubject), /Approver credential is invalid or expired\./);

  const missingSubject = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ sub: undefined }),
  });
  assert.throws(() => verifier.verify(missingSubject), /Approver credential is invalid or expired\./);
});

test('rejects tampered signatures, alg "none", symmetric HS256, DER ES256, and malformed tokens', () => {
  const verifier = createOidcApproverVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    allowedSubjects: ["approver-alice", "approver-admin"],
    jwks: [rsaPublicJwk, ecPublicJwk],
    now: () => BASE_NOW_MS,
  });

  const valid = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "rsa-key-1" },
    claims: defaultClaims(),
  });
  const [h, , s] = valid.split(".");
  const forgedPayload = encodeJson(defaultClaims({ sub: "approver-admin" }));
  assert.throws(() => verifier.verify(`${h}.${forgedPayload}.${s}`), /Approver credential is invalid or expired\./);

  const foreignSignature = signJwt({
    alg: "ES256",
    privateKey: ecOtherPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims(),
  });
  assert.throws(() => verifier.verify(foreignSignature), /Approver credential is invalid or expired\./);

  // alg: "none" with empty signature and with non-empty signature
  const noneHeader = encodeJson({ alg: "none", typ: "JWT" });
  const payload = encodeJson(defaultClaims());
  assert.throws(() => verifier.verify(`${noneHeader}.${payload}.`), /Approver credential is invalid or expired\./);
  assert.throws(() => verifier.verify(`${noneHeader}.${payload}.e30`), /Approver credential is invalid or expired\./);

  // Key confusion attempt: HS256 signed with public PEM bytes
  const hsHeader = encodeJson({ alg: "HS256", typ: "JWT", kid: "rsa-key-1" });
  const hsSig = createHmac("sha256", rsaPublicPem).update(`${hsHeader}.${payload}`).digest("base64url");
  assert.throws(() => verifier.verify(`${hsHeader}.${payload}.${hsSig}`), /Approver credential is invalid or expired\./);

  // DER-encoded ECDSA signature instead of JWS IEEE-P1363
  const esHeader = encodeJson({ alg: "ES256", typ: "JWT", kid: "ec-key-1" });
  const derSig = cryptoSign("sha256", Buffer.from(`${esHeader}.${payload}`, "utf8"), ecPair.privateKey).toString(
    "base64url",
  );
  assert.throws(() => verifier.verify(`${esHeader}.${payload}.${derSig}`), /Approver credential is invalid or expired\./);

  // Unsupported critical header extension
  const critToken = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "rsa-key-1", crit: ["b64"] },
    claims: defaultClaims(),
  });
  assert.throws(() => verifier.verify(critToken), /Approver credential is invalid or expired\./);

  // Algorithm restriction
  const esOnlyVerifier = createOidcApproverVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    allowedSubjects: ["approver-alice"],
    jwks: [rsaPublicJwk, ecPublicJwk],
    algorithms: ["ES256"],
    now: () => BASE_NOW_MS,
  });
  assert.throws(() => esOnlyVerifier.verify(valid), /Approver credential is invalid or expired\./);

  for (const malformed of [
    "",
    "not-a-jwt",
    "a.b",
    "a.b.c.d",
    `${h}.${payload}.${s}=`,
    "a".repeat(5000),
    null as unknown as string,
    undefined as unknown as string,
  ]) {
    assert.throws(() => verifier.verify(malformed), /Approver credential is invalid or expired\./);
  }
});

test("validates verifier construction options and rejects private or weak keys", () => {
  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: "",
        audience: AUDIENCE,
        allowedSubjects: ["approver-alice"],
        publicKey: rsaPublicPem,
      }),
    /issuer/i,
  );

  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: ISSUER,
        audience: " ",
        allowedSubjects: ["approver-alice"],
        publicKey: rsaPublicPem,
      }),
    /audience/i,
  );

  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        allowedSubjects: [],
        publicKey: rsaPublicPem,
      }),
    /allowedSubjects/i,
  );

  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        allowedSubjects: ["approver-alice"],
      }),
    /verification key/i,
  );

  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        allowedSubjects: ["approver-alice"],
        publicKey: rsaPrivatePem,
      }),
    /private key/i,
  );

  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        allowedSubjects: ["approver-alice"],
        publicKey: rsaPair.privateKey,
      }),
    /public key/i,
  );

  const privateJwk = rsaPair.privateKey.export({ format: "jwk" });
  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        allowedSubjects: ["approver-alice"],
        publicKey: privateJwk,
      }),
    /private/i,
  );

  const weakRsaJwk = {
    kty: "RSA",
    n: Buffer.concat([Buffer.from([0x80]), Buffer.alloc(126, 0), Buffer.from([0x01])]).toString("base64url"),
    e: "AQAB",
  };
  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        allowedSubjects: ["approver-alice"],
        publicKey: weakRsaJwk,
      }),
    /2048/i,
  );

  const p384 = generateKeyPairSync("ec", { namedCurve: "P-384" });
  assert.throws(
    () =>
      createOidcApproverVerifier({
        issuer: ISSUER,
        audience: AUDIENCE,
        allowedSubjects: ["approver-alice"],
        publicKey: p384.publicKey,
      }),
    /P-256/i,
  );
});

test("integrates with createApprovalController for approve, reject, actor matching, and separation of duties", () => {
  const engine = new PreviewingApprovalEngine(new MemoryApprovalStore());
  const verifier = createOidcApproverVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    allowedSubjects: ["approver-alice", "approver-bob", "agent-1"],
    jwks: [rsaPublicJwk, ecPublicJwk],
    now: () => BASE_NOW_MS,
  });

  const controller = createApprovalController(
    engine,
    { getVerifier: () => verifier },
    () => {},
  );

  const expiresIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const first = engine.create({
    agentId: "agent-1",
    action: "tool.execute",
    traceId: "trace-oidc-1",
    decisionId: "decision-oidc-1",
    executionId: "exec-oidc-1",
    request: { amount: 2500 },
    expiresAt: expiresIso,
  });

  const second = engine.create({
    agentId: "agent-1",
    action: "tool.execute",
    traceId: "trace-oidc-2",
    decisionId: "decision-oidc-2",
    executionId: "exec-oidc-2",
    request: { amount: 9000 },
    expiresAt: expiresIso,
  });

  // Missing credential fails closed.
  assert.throws(
    () => controller.approve({ approvalId: first.approvalId, actorId: "approver-alice" }),
    /credential is required/i,
  );

  const aliceToken = signJwt({
    alg: "RS256",
    privateKey: rsaPair.privateKey,
    header: { kid: "rsa-key-1" },
    claims: defaultClaims({ sub: "approver-alice" }),
  });

  // Mismatched claimed actorId is rejected.
  assert.throws(
    () =>
      controller.approve({
        approvalId: first.approvalId,
        actorId: "approver-bob",
        credential: aliceToken,
      }),
    /does not match/i,
  );

  // Unlisted subject token is rejected.
  const unlistedToken = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ sub: "unlisted-user" }),
  });
  assert.throws(
    () => controller.approve({ approvalId: first.approvalId, credential: unlistedToken }),
    /Approver credential is invalid or expired\./,
  );

  // Separation of duties still prevents agent-1 from self-approving even with a valid token.
  const selfToken = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ sub: "agent-1" }),
  });
  assert.throws(
    () => controller.approve({ approvalId: first.approvalId, credential: selfToken }),
    /Separation of duties/i,
  );

  // Valid RS256 token approves and records verified actor identity.
  const approved = controller.approve({
    approvalId: first.approvalId,
    credential: aliceToken,
  });
  assert.equal(approved.status, "approved");
  assert.equal(approved.approvedBy, "approver-alice");

  // Valid ES256 token rejects and records verified actor identity + reason.
  const bobToken = signJwt({
    alg: "ES256",
    privateKey: ecPair.privateKey,
    header: { kid: "ec-key-1" },
    claims: defaultClaims({ sub: "approver-bob" }),
  });
  const rejected = controller.reject({
    approvalId: second.approvalId,
    credential: bobToken,
    reason: "Exceeds quarterly threshold",
  });
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.rejectedBy, "approver-bob");
  assert.equal(rejected.rejectionReason, "Exceeds quarterly threshold");
});
