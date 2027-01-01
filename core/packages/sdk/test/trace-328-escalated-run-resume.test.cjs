const test = require("node:test");
const assert = require("node:assert/strict");
const { AegisoraClient } = require("../dist/index.js");

process.env.OPENAI_API_KEY = "dummy";

// Each call returns different provider output, as a real provider would.
// A resume that re-invokes the provider and rebuilds the tool input from
// this new output would no longer hash to the request the approval was
// granted for.
let fetchCalls = 0;
globalThis.fetch = async () => {
  fetchCalls += 1;
  return new Response(
    JSON.stringify({ choices: [{ message: { content: `ok-${fetchCalls}` } }] }),
  );
};

test("agent.run() can be resumed with an approvalId after an ESCALATE, instead of staying failed forever", async () => {
  const client = new AegisoraClient();
  const agent = client.agent({ name: "trace-328-agent" });

  let ran = 0;
  client.protectTools({
    agentId: "trace-328-agent",
    contract: {
      contractId: "trace-328-contract",
      agentId: "trace-328-agent",
      allowedTools: ["refund"],
      approvalRequiredTools: ["refund"],
    },
    tools: [{
      name: "refund",
      // Matches only the planner's last fixed step ("Improve strategy
      // for <goal>"), so exactly one of the six steps in a run needs
      // approval; the other five always resolve to the built-in echo
      // tool.
      description: "Improve strategy by issuing a refund",
      async execute() {
        ran += 1;
        return ran;
      },
    }],
  });

  const runtime = client.runtimeInstance();

  await assert.rejects(
    () => agent.run("x"),
    /\[ENFORCEMENT:ESCALATE\]/,
    "run 1 must escalate for human approval",
  );

  assert.equal(
    runtime.getAgentById("trace-328-agent").status,
    "idle",
    "an ESCALATE must not leave the agent in the terminal 'failed' state",
  );

  const [pending] = client.approvals.listPending();
  assert.ok(pending, "the escalation must create a pending approval");

  client.approvals.approve({ approvalId: pending.approvalId, actorId: "reviewer" });

  await agent.run("x", pending.approvalId);

  assert.equal(ran, 1, "the approved tool must run exactly once after resuming");

  assert.equal(
    runtime.getAgentById("trace-328-agent").status,
    "completed",
  );
});

test("resuming after an ESCALATE does not replay an earlier step's side effect", async () => {
  const client = new AegisoraClient();
  const agent = client.agent({ name: "trace-328-replay-agent" });

  let notifications = 0;
  let refunds = 0;
  client.protectTools({
    agentId: "trace-328-replay-agent",
    contract: {
      contractId: "trace-328-replay-contract",
      agentId: "trace-328-replay-agent",
      allowedTools: ["notify", "refund"],
      approvalRequiredTools: ["refund"],
    },
    tools: [
      {
        // Matches only the planner's first fixed step ("Analyze
        // objective for <goal>") and has a real side effect that
        // must happen exactly once even though the run is resumed.
        name: "notify",
        description: "Analyze objective by sending a notification",
        async execute() {
          notifications += 1;
          return notifications;
        },
      },
      {
        // Matches only the planner's last fixed step, so it escalates
        // after "notify" has already run once.
        name: "refund",
        description: "Improve strategy by issuing a refund",
        async execute() {
          refunds += 1;
          return refunds;
        },
      },
    ],
  });

  await assert.rejects(
    () => agent.run("x"),
    /\[ENFORCEMENT:ESCALATE\]/,
    "the run must still escalate once it reaches the refund step",
  );

  assert.equal(notifications, 1, "the side-effecting step already ran once before the escalation");

  const [pending] = client.approvals.listPending();
  client.approvals.approve({ approvalId: pending.approvalId, actorId: "reviewer" });

  await agent.run("x", pending.approvalId);

  assert.equal(notifications, 1, "resuming must not replay the already-completed step's side effect");
  assert.equal(refunds, 1, "the approved step must still run exactly once");
});

test("agent.run() still fails closed on a real error, with no approvalId to retry", async () => {
  const client = new AegisoraClient();
  const agent = client.agent({ name: "trace-328-real-failure-agent" });

  const runtime = client.runtimeInstance();

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("simulated network outage");
  };

  try {
    await assert.rejects(() => agent.run("x"));
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(
    runtime.getAgentById("trace-328-real-failure-agent").status,
    "failed",
    "a non-ESCALATE failure must still be terminal",
  );

  await assert.rejects(
    () => agent.run("x"),
    /Illegal agent lifecycle transition/,
    "a genuinely failed agent must still refuse to run again",
  );
});

test("a mistyped approvalId rejects that resume but leaves the escalation resumable (#345)", async () => {
  const client = new AegisoraClient();
  const agent = client.agent({ name: "trace-345-bad-approval-agent" });

  let ran = 0;
  client.protectTools({
    agentId: "trace-345-bad-approval-agent",
    contract: {
      contractId: "trace-345-bad-approval-contract",
      agentId: "trace-345-bad-approval-agent",
      allowedTools: ["refund"],
      approvalRequiredTools: ["refund"],
    },
    tools: [{
      name: "refund",
      description: "Improve strategy by issuing a refund",
      async execute() {
        ran += 1;
        return ran;
      },
    }],
  });

  const runtime = client.runtimeInstance();

  await assert.rejects(
    () => agent.run("x"),
    /\[ENFORCEMENT:ESCALATE\]/,
    "run 1 must escalate for human approval",
  );

  const [pending] = client.approvals.listPending();
  assert.ok(pending, "the escalation must create a pending approval");

  await assert.rejects(
    () => agent.run("x", "not-a-real-approval-id"),
    /Approval not found/,
    "a mistyped approvalId must reject that specific resume attempt",
  );

  assert.equal(
    runtime.getAgentById("trace-345-bad-approval-agent").status,
    "idle",
    "a rejected resume attempt must not permanently fail the agent",
  );

  client.approvals.approve({ approvalId: pending.approvalId, actorId: "reviewer" });

  await agent.run("x", pending.approvalId);

  assert.equal(ran, 1, "the originally escalated goal must still be resumable and run exactly once");

  assert.equal(
    runtime.getAgentById("trace-345-bad-approval-agent").status,
    "completed",
  );
});

test("a rejected approval still fails the agent closed, unlike a mistyped id (#345)", async () => {
  const client = new AegisoraClient();
  const agent = client.agent({ name: "trace-345-rejected-approval-agent" });

  let ran = 0;
  client.protectTools({
    agentId: "trace-345-rejected-approval-agent",
    contract: {
      contractId: "trace-345-rejected-approval-contract",
      agentId: "trace-345-rejected-approval-agent",
      allowedTools: ["refund"],
      approvalRequiredTools: ["refund"],
    },
    tools: [{
      name: "refund",
      description: "Improve strategy by issuing a refund",
      async execute() {
        ran += 1;
        return ran;
      },
    }],
  });

  const runtime = client.runtimeInstance();

  await assert.rejects(
    () => agent.run("x"),
    /\[ENFORCEMENT:ESCALATE\]/,
    "run 1 must escalate for human approval",
  );

  const [pending] = client.approvals.listPending();
  assert.ok(pending, "the escalation must create a pending approval");

  client.approvals.reject({ approvalId: pending.approvalId, actorId: "reviewer" });

  await assert.rejects(
    () => agent.run("x", pending.approvalId),
    /Approval cannot be consumed from status: rejected/,
    "resuming with a rejected approval must reject",
  );

  assert.equal(
    runtime.getAgentById("trace-345-rejected-approval-agent").status,
    "failed",
    "a reviewer's explicit rejection is a final decision, not a retryable mistake, so it must fail the agent closed",
  );

  await assert.rejects(
    () => agent.run("x"),
    /Illegal agent lifecycle transition/,
    "a terminally failed agent must still refuse to run again",
  );

  assert.equal(ran, 0, "the rejected tool call must never have run");
});

test("agent.run() can resume an approved step when maxExecutions is 1", async () => {
  const client = new AegisoraClient();
  const agent = client.agent({ name: "budget-run-agent" });

  let ran = 0;
  client.protectTools({
    agentId: "budget-run-agent",
    contract: {
      contractId: "budget-run-contract",
      agentId: "budget-run-agent",
      maxExecutions: 1,
      allowedTools: ["refund"],
      approvalRequiredTools: ["refund"],
    },
    tools: [{
      name: "refund",
      description: "Improve strategy by issuing a refund",
      async execute() {
        ran += 1;
        return ran;
      },
    }],
  });

  await assert.rejects(() => agent.run("x"), /\[ENFORCEMENT:ESCALATE\]/);
  const [pending] = client.approvals.listPending();
  client.approvals.approve({ approvalId: pending.approvalId, actorId: "reviewer" });

  await agent.run("x", pending.approvalId);

  assert.equal(ran, 1);
  assert.equal(client.approvals.get(pending.approvalId).status, "consumed");
});
