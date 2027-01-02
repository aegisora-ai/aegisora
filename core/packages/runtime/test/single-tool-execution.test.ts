import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { AgentRuntime } from "../src/agent/runtime/agent-runtime";

function stubProvider(t: TestContext): { calls: number } {
  const provider = { calls: 0 };
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
  t.mock.method(globalThis, "fetch", async () => {
    provider.calls += 1;
    return Response.json({ choices: [{ message: { content: "ok" } }] });
  });
  return provider;
}

test("one run executes a selected tool once instead of once per plan step", async (t) => {
  const provider = stubProvider(t);
  let refunds = 0;
  const runtime = new AgentRuntime();
  runtime.create("worker");
  runtime.registerProtectedTools(
    [
      {
        name: "payments.refund",
        description: "Refund an order",
        async execute() {
          refunds += 1;
          return refunds;
        },
      },
    ],
    {
      contractId: "refund-contract",
      agentId: "worker",
      allowedTools: ["payments.refund"],
      maxExecutions: 1,
    },
  );

  const result = await runtime.runAgent("worker", "Refund order 42");

  assert.equal(result.success, true);
  assert.equal(refunds, 1);
  assert.equal(provider.calls, 1);
});

test("an approval-required tool escalates once and runs once after resume", async (t) => {
  const provider = stubProvider(t);
  let refunds = 0;
  const runtime = new AgentRuntime();
  runtime.create("worker");
  runtime.registerProtectedTools(
    [
      {
        name: "payments.refund",
        description: "Refund an order",
        async execute() {
          refunds += 1;
          return refunds;
        },
      },
    ],
    {
      contractId: "refund-contract",
      agentId: "worker",
      allowedTools: ["payments.refund"],
      approvalRequiredTools: ["payments.refund"],
    },
  );

  await assert.rejects(
    () => runtime.runAgent("worker", "Refund order 42"),
    /\[ENFORCEMENT:ESCALATE\]/,
  );

  const pending = runtime.getApprovals().listPending();
  assert.equal(pending.length, 1);
  assert.equal(refunds, 0);
  assert.equal(provider.calls, 1);

  runtime.getApprovals().approve({
    approvalId: pending[0]!.approvalId,
    actorId: "reviewer",
  });

  const result = await runtime.runAgent(
    "worker",
    "Refund order 42",
    pending[0]!.approvalId,
  );

  assert.equal(result.success, true);
  assert.equal(refunds, 1);
  assert.equal(provider.calls, 1);
});
