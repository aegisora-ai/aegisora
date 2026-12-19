import assert from "node:assert/strict";
import { test } from "node:test";
import { TransitiveAuthorityEngine, workspaceId } from "@aegisora/core";
import type { ContinuitySeal, ContinuitySealInput } from "@aegisora/core";
import { ContinuitySealRuntime } from "../src/enforcement/continuity-seal-runtime";

function sampleInput(): ContinuitySealInput {
  const ws = workspaceId("ws-seal-runtime-reg");
  const engine = new TransitiveAuthorityEngine();
  const transitiveAuthority = engine.analyze({
    workspaceId: ws,
    sourceAgentId: "alpha",
    graph: {
      nodes: [{ id: "agent:alpha", workspaceId: ws, type: "agent" }],
      edges: [],
    },
  });

  return {
    workspaceId: ws,
    agentId: "alpha",
    executionId: "exec-101",
    action: "tool.execute",
    resource: "crm.lookup",
    tool: "crm.lookup",
    input: { customerId: "cust-42", nested: { tier: "gold" } },
    transitiveAuthority,
    authorityDriftSeverity: "NONE",
  };
}

test("ContinuitySealRuntime rejects foreign seals issued by another runtime instance", () => {
  const runtimeA = new ContinuitySealRuntime();
  const runtimeB = new ContinuitySealRuntime();
  const input = sampleInput();

  const foreignSeal = runtimeA.create(input);

  const verified = runtimeB.verify(foreignSeal, input);
  assert.equal(verified.valid, false);
  assert.equal(verified.code, "INVALID_SEAL");
  assert.match(verified.reason, /not registered/i);

  const reconciled = runtimeB.reconcileEffect(foreignSeal, {
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    executionId: input.executionId,
    action: input.action,
    resource: input.resource,
    tool: input.tool,
    input: input.input,
  });
  assert.equal(reconciled.valid, false);
  assert.equal(reconciled.code, "INVALID_SEAL");

  const ledgerB = runtimeB.getLedger();
  assert.equal(ledgerB.length, 2);
  assert.equal(ledgerB[0]?.verification?.valid, false);
  assert.equal(ledgerB[1]?.reconciliation?.valid, false);
});

test("ContinuitySealRuntime rejects seals after clear() and detects hash tampering", () => {
  const runtime = new ContinuitySealRuntime();
  const input = sampleInput();
  const seal = runtime.create(input);

  assert.equal(runtime.verify(seal, input).valid, true);
  assert.equal(
    runtime.reconcileEffect(seal, {
      workspaceId: input.workspaceId,
      agentId: input.agentId,
      executionId: input.executionId,
      action: input.action,
      resource: input.resource,
      tool: input.tool,
      input: input.input,
    }).valid,
    true,
  );

  const tampered: ContinuitySeal = { ...seal, sealHash: "0".repeat(64) };
  const tamperedVerify = runtime.verify(tampered, input);
  assert.equal(tamperedVerify.valid, false);
  assert.equal(tamperedVerify.code, "SEAL_TAMPERED");

  runtime.clear();
  const afterClear = runtime.verify(seal, input);
  assert.equal(afterClear.valid, false);
  assert.equal(afterClear.code, "INVALID_SEAL");

  const malformed = runtime.verify({} as ContinuitySeal, input);
  assert.equal(malformed.valid, false);
  assert.equal(malformed.code, "INVALID_SEAL");
});

test("ContinuitySealRuntime returns defensive copies from create, get, list, and getLedger", () => {
  const runtime = new ContinuitySealRuntime();
  const input = sampleInput();
  const created = runtime.create(input);

  (created.input as { customerId: string }).customerId = "tampered-outside";
  const fetched = runtime.get(created.sealId);
  assert.ok(fetched);
  assert.equal((fetched.input as { customerId: string }).customerId, "cust-42");

  (fetched.input as { nested: { tier: string } }).nested.tier = "compromised";
  const listed = runtime.list();
  assert.equal(
    (listed[0]!.input as { nested: { tier: string } }).nested.tier,
    "gold",
  );

  runtime.verify(runtime.get(created.sealId)!, sampleInput());
  const ledgerSnap = runtime.getLedger();
  (ledgerSnap[1]!.verification as { valid: boolean }).valid = false;
  assert.equal(runtime.getLedger()[1]?.verification?.valid, true);
});
