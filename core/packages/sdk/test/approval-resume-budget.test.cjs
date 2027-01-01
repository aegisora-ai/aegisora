const test = require("node:test");
const assert = require("node:assert/strict");
const { AegisoraClient } = require("../dist/index.js");

const LIMIT = /execution limit reached/;

function setup(agentId, maxExecutions) {
  const client = new AegisoraClient();
  client.agent({ name: agentId });
  const calls = { refund: 0, lookup: 0 };
  const [refund, lookup] = client.protectTools({
    agentId,
    contract: {
      contractId: `task-${agentId}`,
      agentId,
      maxExecutions,
      allowedTools: ["payments.refund", "crm.lookup"],
      approvalRequiredTools: ["payments.refund"],
    },
    tools: [
      { name: "payments.refund", description: "Refund", async execute() { calls.refund += 1; return "refunded"; } },
      { name: "crm.lookup", description: "Read", async execute() { calls.lookup += 1; return "ok"; } },
    ],
  });
  const escalate = async (input) => {
    await assert.rejects(() => refund.execute(input), /ENFORCEMENT:ESCALATE/);
    const pending = client.approvals.listPending().filter((a) => a.agentId === agentId);
    return pending[pending.length - 1].approvalId;
  };
  const approve = (approvalId) => client.approvals.approve({ approvalId, actorId: "reviewer" });
  return { client, refund, lookup, calls, escalate, approve };
}

test("resuming an approved call does not use a second attempt", async () => {
  const { refund, lookup, calls, escalate, approve } = setup("budget-resume", 1);
  const approvalId = await escalate({ amount: 5 });
  approve(approvalId);

  assert.equal(await refund.execute({ amount: 5 }, { approvalId }), "refunded");
  assert.equal(calls.refund, 1);
  await assert.rejects(() => lookup.execute({}), LIMIT);
});

test("an approved call still runs after other calls use up the budget", async () => {
  const { refund, lookup, calls, escalate, approve } = setup("budget-shared", 2);
  const approvalId = await escalate({ amount: 5 });
  await lookup.execute({});
  approve(approvalId);

  assert.equal(await refund.execute({ amount: 5 }, { approvalId }), "refunded");
  assert.equal(calls.refund, 1);
});

test("one approval gives at most one uncounted execution", async () => {
  const { refund, calls, escalate, approve } = setup("budget-replay", 1);
  const approvalId = await escalate({ amount: 5 });
  approve(approvalId);

  const results = await Promise.allSettled([
    refund.execute({ amount: 5 }, { approvalId }),
    refund.execute({ amount: 5 }, { approvalId }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  await assert.rejects(() => refund.execute({ amount: 5 }, { approvalId }), LIMIT);
  assert.equal(calls.refund, 1);
});

test("a rejected resume does not strand the approval", async () => {
  const { refund, calls, escalate, approve } = setup("budget-retry", 1);
  const approvalId = await escalate({ amount: 5 });
  approve(approvalId);

  await assert.rejects(() => refund.execute({ amount: 500 }, { approvalId }), /binding mismatch/);
  assert.equal(await refund.execute({ amount: 5 }, { approvalId }), "refunded");
  assert.equal(calls.refund, 1);
});

test("an unknown approvalId still counts against the budget", async () => {
  const { refund, calls, escalate } = setup("budget-unknown", 1);
  await escalate({ amount: 5 });

  await assert.rejects(() => refund.execute({ amount: 5 }, { approvalId: "does-not-exist" }), LIMIT);
  assert.equal(calls.refund, 0);
});

test("a rejected approval does not reopen an exhausted contract", async () => {
  const { client, refund, calls, escalate } = setup("budget-rejected", 1);
  const approvalId = await escalate({ amount: 5 });
  client.approvals.reject({ approvalId, actorId: "reviewer", reason: "no" });
  const evidence = () => client.runtimeInstance().getEvidenceByAgent("budget-rejected").length;
  const before = evidence();

  await assert.rejects(() => refund.execute({ amount: 5 }, { approvalId }), LIMIT);
  assert.equal(evidence(), before);
  assert.equal(calls.refund, 0);
});

test("resuming before the decision is counted, and the approval still works afterwards", async () => {
  const { refund, calls, escalate, approve } = setup("budget-pending", 1);
  const approvalId = await escalate({ amount: 5 });

  await assert.rejects(() => refund.execute({ amount: 5 }, { approvalId }), LIMIT);
  approve(approvalId);
  assert.equal(await refund.execute({ amount: 5 }, { approvalId }), "refunded");
  assert.equal(calls.refund, 1);
});

test("a duplicate resume with budget left runs the handler once", async () => {
  const { refund, lookup, calls, escalate, approve } = setup("budget-duplicate", 3);
  const approvalId = await escalate({ amount: 5 });
  approve(approvalId);

  const results = await Promise.allSettled([
    refund.execute({ amount: 5 }, { approvalId }),
    refund.execute({ amount: 5 }, { approvalId }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(calls.refund, 1);
  // Escalation and the duplicate used two of three attempts.
  await lookup.execute({});
  await assert.rejects(() => lookup.execute({}), LIMIT);
});
