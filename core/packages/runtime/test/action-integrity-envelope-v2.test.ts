import assert from "node:assert/strict";

import {
  generateKeyPairSync,
  createPublicKey,
} from "node:crypto";

import type {
  ActionIntegrityBindingV2,
} from "../src/action-integrity/action-integrity-envelope-v2";

import {
  hashActionRequestV2,
  canonicalJson,
} from "../src/action-integrity/action-integrity-envelope-v2";

import {
  ActionIntegrityKeyring,
} from "../src/action-integrity/action-integrity-keyring";

import {
  ActionIntegritySigner,
} from "../src/action-integrity/action-integrity-signer";

import {
  ActionIntegrityVerifier,
} from "../src/action-integrity/action-integrity-verifier";

function makePair() {
  return generateKeyPairSync("ed25519");
}

async function run() {
  console.log("ACTION INTEGRITY ENVELOPE V2");

  let clock = 1_800_000_000_000;

  const pair1 = makePair();

  const signingKeyring = new ActionIntegrityKeyring();

  signingKeyring.registerKey({
    keyId: "aegisora-test-key-1",
    publicKey: pair1.publicKey,
    privateKey: pair1.privateKey,
  });

  signingKeyring.activateKey("aegisora-test-key-1");

  // Independent verification keyring receives PUBLIC KEY only.
  const verificationKeyring = new ActionIntegrityKeyring();

  const publicPem1 = pair1.publicKey.export({
    type: "spki",
    format: "pem",
  });

  verificationKeyring.registerKey({
    keyId: "aegisora-test-key-1",
    publicKey: createPublicKey(publicPem1),
  });

  const signer = new ActionIntegritySigner(
    signingKeyring,
    {
      ttlMs: 60_000,
      now: () => clock,
    },
  );

  const verifier = new ActionIntegrityVerifier(
    verificationKeyring,
    {
      now: () => clock,
    },
  );

  const binding: ActionIntegrityBindingV2 = {
    identity: {
      mode: "enterprise",
      workspaceId: "workspace-A",
      principalId: "user-17",
      agentId: "agent-alpha",
    },

    resource: "target.write",
    action: "tool.execute",

    request: {
      amount: 10,
      target: "account-A",
    },

    correlation: {
      traceId: "trace-77",
      decisionId: "decision-77",
    },
  };

  // 1. Independent verification.
  const envelope = signer.issue(binding);

  assert.equal(verifier.verify(envelope, binding).valid, true);

  const serialized = JSON.stringify(envelope);

  assert.equal(
    verifier.verifySerialized(serialized, binding).valid,
    true,
  );

  console.log("Independent public-key verification: PASS");

  // 2. Canonical request ordering.
  assert.equal(
    hashActionRequestV2({ z: 2, a: 1 }),
    hashActionRequestV2({ a: 1, z: 2 }),
  );

  assert.notEqual(
    hashActionRequestV2({ amount: 10 }),
    hashActionRequestV2({ amount: 100 }),
  );

  console.log("V2 canonical request hashing: PASS");

  // 3. Exact request binding.
  assert.equal(
    verifier.verify(
      envelope,
      {
        ...binding,
        request: {
          amount: 100,
          target: "account-A",
        },
      },
    ).valid,
    false,
  );

  console.log("Modified request binding rejection: PASS");

  // 4. Workspace identity binding.
  assert.equal(
    verifier.verify(
      envelope,
      {
        ...binding,
        identity: {
          ...binding.identity,
          workspaceId: "workspace-B",
        },
      },
    ).valid,
    false,
  );

  // 5. Principal identity binding.
  assert.equal(
    verifier.verify(
      envelope,
      {
        ...binding,
        identity: {
          ...binding.identity,
          principalId: "user-99",
        },
      },
    ).valid,
    false,
  );

  // 6. Agent identity binding.
  assert.equal(
    verifier.verify(
      envelope,
      {
        ...binding,
        identity: {
          ...binding.identity,
          agentId: "agent-forged",
        },
      },
    ).valid,
    false,
  );

  console.log("Workspace, principal and agent binding: PASS");

  // 7. Signature tampering.
  const corruptedSignature = {
    ...envelope,
    signature:
      (envelope.signature[0] === "A" ? "B" : "A") +
      envelope.signature.slice(1),
  };

  assert.equal(
    verifier.verify(corruptedSignature, binding).valid,
    false,
  );

  // 8. Signed payload tampering.
  const corruptedPayload = {
    ...envelope,
    expiresAt: envelope.expiresAt + 1,
  };

  assert.equal(
    verifier.verify(corruptedPayload, binding).valid,
    false,
  );

  console.log("Signature and payload tampering detection: PASS");

  // 9. Unknown key rejection.
  assert.equal(
    verifier.verify(
      {
        ...envelope,
        keyId: "unknown-key",
      },
      binding,
    ).valid,
    false,
  );

  console.log("Unknown key rejection: PASS");

  // 10. Key rotation.
  const pair2 = makePair();

  signingKeyring.registerKey({
    keyId: "aegisora-test-key-2",
    publicKey: pair2.publicKey,
    privateKey: pair2.privateKey,
  });

  signingKeyring.activateKey("aegisora-test-key-2");

  verificationKeyring.registerKey({
    keyId: "aegisora-test-key-2",
    publicKey: createPublicKey(
      pair2.publicKey.export({
        type: "spki",
        format: "pem",
      }),
    ),
  });

  const rotatedSigner = new ActionIntegritySigner(
    signingKeyring,
    {
      ttlMs: 60_000,
      now: () => clock,
    },
  );

  const rotatedEnvelope = rotatedSigner.issue(binding);

  assert.equal(rotatedEnvelope.keyId, "aegisora-test-key-2");
  assert.equal(verifier.verify(envelope, binding).valid, true);
  assert.equal(verifier.verify(rotatedEnvelope, binding).valid, true);

  console.log("Key rotation and previous-key verification: PASS");

  // 11. Revocation.
  verificationKeyring.revokeKey("aegisora-test-key-1");

  assert.equal(
    verifier.verify(envelope, binding).valid,
    false,
  );

  console.log("Key revocation: PASS");

  // 12. Expiration.
  let expiryClock = 1_800_000_100_000;

  const expiryPair = makePair();
  const expirySigningRing = new ActionIntegrityKeyring();

  expirySigningRing.registerKey({
    keyId: "expiry-key",
    publicKey: expiryPair.publicKey,
    privateKey: expiryPair.privateKey,
  });

  expirySigningRing.activateKey("expiry-key");

  const expiryVerifierRing = new ActionIntegrityKeyring();

  expiryVerifierRing.registerKey({
    keyId: "expiry-key",
    publicKey: createPublicKey(
      expiryPair.publicKey.export({
        type: "spki",
        format: "pem",
      }),
    ),
  });

  const expirySigner = new ActionIntegritySigner(
    expirySigningRing,
    {
      ttlMs: 10,
      now: () => expiryClock,
    },
  );

  const expiringEnvelope = expirySigner.issue(binding);

  expiryClock += 11;

  const expiryVerifier = new ActionIntegrityVerifier(
    expiryVerifierRing,
    {
      now: () => expiryClock,
      maxTtlMs: 1_000,
    },
  );

  assert.equal(
    expiryVerifier.verify(expiringEnvelope, binding).reason,
    "Envelope expired.",
  );

  console.log("Envelope expiration: PASS");

  // 13. Delegation chain.
  const delegatedBinding: ActionIntegrityBindingV2 = {
    ...binding,

    identity: {
      mode: "enterprise",
      workspaceId: "workspace-A",
      principalId: "user-17",
      agentId: "child-agent",
    },

    delegation: [
      {
        capabilityId: "capability-1",
        issuerAgentId: "parent-agent",
        delegateAgentId: "child-agent",
      },
    ],
  };

  const delegatedEnvelope = rotatedSigner.issue(delegatedBinding);

  assert.equal(
    verifier.verify(delegatedEnvelope, delegatedBinding).valid,
    true,
  );

  assert.throws(
    () =>
      rotatedSigner.issue({
        ...delegatedBinding,
        delegation: [
          {
            capabilityId: "capability-invalid",
            issuerAgentId: "parent-agent",
            delegateAgentId: "different-agent",
          },
        ],
      }),
    /does not terminate/i,
  );

  console.log("Delegation chain binding: PASS");

  // 14. Explicit local mode.
  const localBinding: ActionIntegrityBindingV2 = {
    identity: {
      mode: "local",
      workspaceId: null,
      principalId: null,
      agentId: "local-agent",
    },
    resource: "target.write",
    action: "tool.execute",
    request: {
      operation: "local-test",
    },
  };

  const localEnvelope = rotatedSigner.issue(localBinding);

  assert.equal(
    verifier.verify(localEnvelope, localBinding).valid,
    true,
  );

  console.log("Explicit local identity mode: PASS");

  // 15. Ambiguous canonical values.
  assert.throws(
    () => canonicalJson({ value: Number.NaN }),
    /Non-finite/,
  );

  assert.throws(
    () => canonicalJson({ value: undefined }),
    /Unsupported/,
  );

  console.log("Ambiguous canonical values rejected: PASS");

  // 15. Non-enumerable request properties must be rejected.
  const hiddenRequest: Record<string, unknown> = {
    visible: 1,
  };

  Object.defineProperty(hiddenRequest, "hidden", {
    value: "must-not-be-ignored",
    enumerable: false,
  });

  assert.throws(
    () => hashActionRequestV2(hiddenRequest),
    /non-enumerable/i,
  );

  console.log("Non-enumerable request property rejection: PASS");

  // 16. Accessor properties must be rejected.
  const getterRequest: Record<string, unknown> = {};

  Object.defineProperty(getterRequest, "danger", {
    enumerable: true,
    get: () => "dynamic-value",
  });

  assert.throws(
    () => hashActionRequestV2(getterRequest),
    /accessor/i,
  );

  console.log("Request accessor rejection: PASS");

  // 17. Arrays cannot hide custom fields.
  const hiddenArray = [1, 2];

  Object.defineProperty(hiddenArray, "hidden", {
    value: "ignored-property",
    enumerable: false,
  });

  assert.throws(
    () => canonicalJson(hiddenArray),
    /custom properties/i,
  );

  console.log("Hidden array property rejection: PASS");

  // 18. Array accessors must be rejected.
  const accessorArray = [1];

  Object.defineProperty(accessorArray, "0", {
    enumerable: true,
    configurable: true,
    get: () => 1,
  });

  assert.throws(
    () => canonicalJson(accessorArray),
    /accessors/i,
  );

  console.log("Array accessor rejection: PASS");

  // 19. Envelope must be deeply immutable.
  assert.equal(Object.isFrozen(envelope), true);
  assert.equal(Object.isFrozen(envelope.identity), true);
  assert.equal(Object.isFrozen(envelope.correlation), true);
  assert.equal(Object.isFrozen(envelope.delegation), true);

  assert.equal(
    Object.isFrozen(delegatedEnvelope.delegation[0]),
    true,
  );

  console.log("Deep envelope immutability: PASS");

  // 20. Hidden envelope properties must be rejected.
  const hiddenEnvelope = {
    ...envelope,
  };

  Object.defineProperty(hiddenEnvelope, "hidden", {
    value: true,
    enumerable: false,
  });

  assert.equal(
    verifier.verify(hiddenEnvelope, binding).valid,
    false,
  );

  console.log("Hidden envelope property rejection: PASS");

  // Verification is intentionally stateless.
  // Persistent single-use consumption is a separate stage.
  assert.equal(verifier.verify(rotatedEnvelope, binding).valid, true);
  assert.equal(verifier.verify(rotatedEnvelope, binding).valid, true);

  console.log("Stateless verification behavior: CONFIRMED");
  console.log("Persistent replay prevention: NOT IMPLEMENTED");

  console.log("");
  console.log("ACTION INTEGRITY ENVELOPE V2 CRYPTO CORE: PASS");
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});