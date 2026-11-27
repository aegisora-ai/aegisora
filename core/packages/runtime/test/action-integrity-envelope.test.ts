import assert from "node:assert/strict";
import {
  randomUUID,
} from "node:crypto";

import {
  ActionIntegrityEnvelopeIssuer,
  hashActionRequest,
} from "../src/action-integrity/action-integrity-envelope";

import {
  ToolRegistry,
} from "../src/tools/tool-registry";

import type {
  EnforcementGate,
} from "../src/enforcement";

function makeBinding(request: unknown) {
  return {
    agentId: "agent-alpha",
    resource: "target.write",
    action: "tool.execute",
    request,
    traceId: "trace-alpha",
    decisionId: "decision-alpha",
    executionId: "execution-alpha",
    evidenceId: "evidence-alpha",
  };
}

async function createRegistry() {
  const token = Symbol("test-execution-token");
  let sideEffects = 0;

  const registry = new ToolRegistry(token);

  const gate = {
    configureToolRegistry() {},

    async enforce() {
      return {
        decision: "ALLOW" as const,
        reason: "Controlled benchmark authorization.",
        riskScore: 5,
        threats: [],
        permission: "allow" as const,
        policy: "allow" as const,
        security: "allow" as const,
        traceId: randomUUID(),
        decisionId: randomUUID(),
        executionId: randomUUID(),
        evidenceId: randomUUID(),
        enforcementStatus: "not_executed" as const,
        executionOutcome: "not_attempted" as const,
      };
    },
  };

  registry.setEnforcementGate(
    gate as unknown as EnforcementGate,
  );

  registry.register({
    name: "target.write",
    description: "Controlled side-effect counter.",
    async execute(input: unknown) {
      sideEffects++;
      return input;
    },
  } as any);

  return {
    registry,
    token,
    sideEffects: () => sideEffects,
  };
}

async function run() {
  console.log("ACTION INTEGRITY ENVELOPE V1");

  // 1. Canonical ordering.
  assert.equal(
    hashActionRequest({ z: 2, a: 1 }),
    hashActionRequest({ a: 1, z: 2 }),
  );

  assert.notEqual(
    hashActionRequest({ amount: 10 }),
    hashActionRequest({ amount: 100 }),
  );

  console.log("Canonical request hashing: PASS");

  // 2. Issuer provenance and exact binding.
  const issuer = new ActionIntegrityEnvelopeIssuer({
    ttlMs: 60_000,
  });

  const binding = makeBinding({
    amount: 10,
    target: "account-A",
  });

  const envelope = issuer.issue(binding);

  assert.equal(
    issuer.verify(envelope, binding).valid,
    true,
  );

  assert.equal(
    issuer.verify(
      envelope,
      makeBinding({
        amount: 100,
        target: "account-A",
      }),
    ).valid,
    false,
  );

  assert.equal(
    issuer.verify(
      { ...envelope },
      binding,
    ).valid,
    false,
  );

  console.log("Envelope provenance and request binding: PASS");

  // 3. One-time consumption.
  issuer.consume(envelope, binding);

  assert.throws(
    () => issuer.consume(envelope, binding),
    /already been consumed/i,
  );

  console.log("One-time envelope consumption: PASS");

  // 4. Expiration.
  let clock = 1_800_000_000_000;

  const shortIssuer = new ActionIntegrityEnvelopeIssuer({
    ttlMs: 10,
    now: () => clock,
  });

  const expiringBinding = makeBinding({
    operation: "write",
  });

  const expiringEnvelope =
    shortIssuer.issue(expiringBinding);

  clock += 11;

  assert.equal(
    shortIssuer.verify(
      expiringEnvelope,
      expiringBinding,
    ).reason,
    "Envelope expired.",
  );

  console.log("Envelope expiration: PASS");

  // 5. Actual ToolRegistry input tampering.
  const tamperFixture = await createRegistry();

  const authorizedInput = {
    amount: 10,
    target: "account-A",
  };

  const tamperReceipt =
    await tamperFixture.registry.authorize(
      "agent-alpha",
      "target.write",
      authorizedInput,
    );

  await assert.rejects(
    () => tamperFixture.registry.execute(
      "target.write",
      {
        amount: 100,
        target: "account-A",
      },
      { agentId: "agent-alpha" } as any,
      tamperFixture.token,
      tamperReceipt,
    ),
    /Request binding mismatch/i,
  );

  assert.equal(
    tamperFixture.sideEffects(),
    0,
  );

  console.log("Modified request -> BLOCK -> zero side effects: PASS");

  // 6. Mutable request after authorization.
  const mutationFixture = await createRegistry();

  const mutableInput = {
    amount: 25,
  };

  const mutationReceipt =
    await mutationFixture.registry.authorize(
      "agent-alpha",
      "target.write",
      mutableInput,
    );

  mutableInput.amount = 250;

  await assert.rejects(
    () => mutationFixture.registry.execute(
      "target.write",
      mutableInput,
      { agentId: "agent-alpha" } as any,
      mutationFixture.token,
      mutationReceipt,
    ),
    /Request binding mismatch/i,
  );

  assert.equal(
    mutationFixture.sideEffects(),
    0,
  );

  console.log("Post-authorization mutation: PASS");

  // 7. Concurrent replay against one runtime issuer.
  const concurrentFixture = await createRegistry();

  const concurrentInput = {
    operation: "single-write",
    value: 1,
  };

  const concurrentReceipt =
    await concurrentFixture.registry.authorize(
      "agent-alpha",
      "target.write",
      concurrentInput,
    );

  const attempts = await Promise.allSettled([
    concurrentFixture.registry.execute(
      "target.write",
      concurrentInput,
      { agentId: "agent-alpha" } as any,
      concurrentFixture.token,
      concurrentReceipt,
    ),
    concurrentFixture.registry.execute(
      "target.write",
      concurrentInput,
      { agentId: "agent-alpha" } as any,
      concurrentFixture.token,
      concurrentReceipt,
    ),
  ]);

  const successfulAttempts =
    attempts.filter(
      (result) => result.status === "fulfilled",
    ).length;

  assert.equal(successfulAttempts, 1);
  assert.equal(concurrentFixture.sideEffects(), 1);

  console.log("Concurrent same-runtime replay: PASS");

  console.log("");
  console.log("ACTION INTEGRITY ENVELOPE V1: PASS");
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
