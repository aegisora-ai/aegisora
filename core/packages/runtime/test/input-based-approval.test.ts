import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentRuntime } from "../src/index";
import type { RuntimeTool } from "../src/tools";

const TOOL = "payments.refund";

function setup(
  agentId: string,
  requiresApproval: unknown,
  contract: { approvalRequiredTools?: string[]; maxExecutions?: number } = {},
) {
  const runtime = new AgentRuntime();
  runtime.create(agentId);
  const refunds: unknown[] = [];

  runtime.registerProtectedTools(
    [
      {
        name: TOOL,
        description: "Refund a payment.",
        requiresApproval: requiresApproval as RuntimeTool["requiresApproval"],
        async execute(input) {
          refunds.push(input);
          return "refunded";
        },
      },
    ],
    {
      contractId: `contract-${agentId}`,
      agentId,
      allowedTools: [TOOL],
      ...contract,
    },
  );

  return {
    runtime,
    refunds,
    refund: (input: unknown, metadata?: Record<string, unknown>) =>
      runtime.executeRegisteredTool(agentId, TOOL, input, metadata),
  };
}

const over1000 = (input: unknown) => (input as { amount: number }).amount > 1000;

test("a small refund runs and a large one escalates before the handler", async () => {
  const { runtime, refunds, refund } = setup("approval-amount-agent", over1000);

  assert.equal(await refund({ amount: 5 }), "refunded");
  await assert.rejects(() => refund({ amount: 1_000_000 }), /\[ENFORCEMENT:ESCALATE\]/);

  assert.deepEqual(refunds, [{ amount: 5 }]);
  const evidence = runtime.getEvidenceByAgent("approval-amount-agent");
  assert.deepEqual(evidence.map((record) => record.finalDecision), ["ALLOW", "ESCALATE"]);
});

test("an async check is awaited", async () => {
  const { refunds, refund } = setup("approval-async-agent", async (input: unknown) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return over1000(input);
  });

  await assert.rejects(() => refund({ amount: 5000 }), /\[ENFORCEMENT:ESCALATE\]/);
  assert.equal(await refund({ amount: 5 }), "refunded");
  assert.equal(refunds.length, 1);
});

test("a check that throws blocks the call, records why and uses no budget", async () => {
  const { runtime, refunds, refund } = setup(
    "approval-throw-agent",
    (input: unknown) => {
      if ((input as { amount?: number }).amount === undefined) {
        throw new Error("amount is missing");
      }
      return false;
    },
    { maxExecutions: 1 },
  );

  await assert.rejects(
    () => refund({}),
    /\[ENFORCEMENT:BLOCK\] Tool approval check failed: payments\.refund: amount is missing/,
  );
  assert.equal(refunds.length, 0);

  const [record] = runtime.getEvidenceByAgent("approval-throw-agent");
  assert.equal(record!.finalDecision, "BLOCK");
  assert.equal(record!.enforcementStatus, "prevented");
  assert.equal(record!.executionOutcome, "not_attempted");
  assert.equal(record!.metadata?.approvalCheckFailed, true);

  assert.equal(await refund({ amount: 5 }), "refunded");
});

test("an answer that is not true or false blocks the call", async () => {
  for (const [index, answer] of [undefined, null, 0, 1, "false", "true", {}].entries()) {
    const { refunds, refund } = setup(`approval-answer-agent-${index}`, () => answer);
    await assert.rejects(
      () => refund({ amount: 5 }),
      /\[ENFORCEMENT:BLOCK\] Tool approval check must return true or false: payments\.refund/,
      `answer ${String(answer)} must not run the tool`,
    );
    assert.equal(refunds.length, 0);
  }
});

test("false does not remove an approval the contract or the caller asks for", async () => {
  const byContract = setup("approval-contract-agent", () => false, {
    approvalRequiredTools: [TOOL],
  });
  await assert.rejects(() => byContract.refund({ amount: 5 }), /\[ENFORCEMENT:ESCALATE\]/);
  assert.equal(byContract.refunds.length, 0);

  const byCaller = setup("approval-caller-agent", () => false);
  await assert.rejects(
    () => byCaller.refund({ amount: 5 }, { requiresReview: true }),
    /\[ENFORCEMENT:ESCALATE\]/,
  );
  assert.equal(byCaller.refunds.length, 0);
});

test("the check cannot change the input that is executed", async () => {
  const { refunds, refund } = setup("approval-mutation-agent", (input: unknown) => {
    (input as { amount: number }).amount = 999_999;
    return false;
  });

  await refund({ amount: 5 });
  assert.deepEqual(refunds, [{ amount: 5 }]);
});

test("a check that is not a function is rejected at registration", () => {
  assert.throws(
    () => setup("approval-invalid-agent", true),
    /\[ENFORCEMENT:BLOCK\] Invalid runtime tool registration/,
  );
});
