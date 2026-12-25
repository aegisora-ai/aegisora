const test = require("node:test");
const assert = require("node:assert/strict");
const { AegisoraClient } = require("../dist/index.js");

process.env.OPENAI_API_KEY = "dummy";
globalThis.fetch = async () =>
  new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));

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
