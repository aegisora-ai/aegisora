import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { AgentRuntime } from "../src/agent/runtime/agent-runtime";

const STOPPED = /\[ENFORCEMENT:BLOCK\] Agent is stopped: worker/;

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

function createRuntime(execute: () => unknown): AgentRuntime {
  const runtime = new AgentRuntime();
  runtime.create("worker");
  for (const [name, description] of [
    ["crm.write", "Analyze objective"],
    ["crm.write.plan", "Create execution plan"],
    ["crm.write.select", "Select required tools"],
    ["crm.write.execute", "Execute task"],
    ["crm.write.evaluate", "Evaluate result"],
    ["crm.write.improve", "Improve strategy"],
  ]) {
    runtime.registerTool({
      name,
      description,
      execute: async () => execute(),
    });
  }
  return runtime;
}

for (const stopAfter of [1, 3, 6]) {
  test(`stopAgent ends a run after tool call ${stopAfter} of 6`, async (t) => {
    const provider = stubProvider(t);
    let calls = 0;
    const runtime = createRuntime(() => {
      calls += 1;
      if (calls === stopAfter) runtime.stopAgent("worker");
      return "ok";
    });

    await assert.rejects(() => runtime.runAgent("worker", "goal"), STOPPED);

    assert.equal(calls, stopAfter);
    assert.equal(provider.calls, stopAfter);
    assert.equal(runtime.getAgent("worker")?.status, "stopped");
    assert.equal(runtime.getState().goals[0]?.status, "failed");
    const events = runtime.getEventStore().getAll().map((event) => event.type);
    assert.equal(events.filter((type) => type === "agent.stopped").length, 1);
    assert.equal(events.includes("agent.failed"), false);
    assert.equal(events.includes("agent.completed"), false);
  });
}

test("a run that is not stopped still completes", async (t) => {
  stubProvider(t);
  let calls = 0;
  const runtime = createRuntime(() => (calls += 1));

  const result = await runtime.runAgent("worker", "goal");

  assert.equal(result.success, true);
  assert.equal(calls, 6);
  assert.equal(runtime.getAgent("worker")?.status, "completed");
});

test("a stopped agent cannot call tools and the attempt is recorded as BLOCK", async () => {
  let calls = 0;
  const runtime = createRuntime(() => (calls += 1));
  await runtime.executeRegisteredTool("worker", "crm.write", {});
  runtime.stopAgent("worker");

  await assert.rejects(
    () => runtime.executeRegisteredTool("worker", "crm.write", {}),
    /Agent is stopped: worker/,
  );

  assert.equal(calls, 1);
  const last = runtime.getEvidence().at(-1);
  assert.equal(last?.finalDecision, "BLOCK");
  assert.equal(last?.enforcementStatus, "prevented");
});

test("an agent stopped after authorization does not reach the tool handler", async () => {
  let calls = 0;
  const runtime = createRuntime(() => (calls += 1));
  const registry = runtime.getToolRegistry();
  const authorize = registry.authorize.bind(registry);
  registry.authorize = async (...args) => {
    const receipt = await authorize(...args);
    runtime.stopAgent("worker");
    return receipt;
  };

  await assert.rejects(
    () => runtime.executeRegisteredTool("worker", "crm.write", {}),
    STOPPED,
  );

  assert.equal(calls, 0);
  const last = runtime.getEvidence().at(-1);
  assert.equal(last?.enforcementStatus, "prevented");
  assert.equal(last?.executionOutcome, "not_attempted");
});

test("stopping one agent does not affect another", async () => {
  let calls = 0;
  const runtime = createRuntime(() => (calls += 1));
  runtime.create("other");
  runtime.stopAgent("worker");

  await runtime.executeRegisteredTool("other", "crm.write", {});

  assert.equal(calls, 1);
});

function stopAfterEnforcement(owner: unknown, stop: () => void): void {
  const { enforcement } = owner as {
    enforcement: { enforce(...args: unknown[]): Promise<unknown> };
  };
  const enforce = enforcement.enforce.bind(enforcement);
  enforcement.enforce = async (...args) => {
    const result = await enforce(...args);
    stop();
    return result;
  };
}

const providerCall = {
  agentId: "worker",
  provider: "openai" as const,
  request: { prompt: "hi" },
};

test("a stopped agent cannot call a model provider", async (t) => {
  const provider = stubProvider(t);
  const runtime = createRuntime(() => "ok");
  runtime.stopAgent("worker");

  await assert.rejects(
    () => runtime.getProviderGateway().generate(providerCall),
    STOPPED,
  );

  assert.equal(provider.calls, 0);
});

test("an agent stopped after authorization does not reach the model provider", async (t) => {
  const provider = stubProvider(t);
  const runtime = createRuntime(() => "ok");
  const gateway = runtime.getProviderGateway();
  stopAfterEnforcement(gateway, () => runtime.stopAgent("worker"));

  await assert.rejects(() => gateway.generate(providerCall), STOPPED);

  assert.equal(provider.calls, 0);
  assert.equal(runtime.getEvidence().at(-1)?.enforcementStatus, "prevented");
});

test("a stopped protected agent does not run", async () => {
  let runs = 0;
  const runtime = createRuntime(() => "ok");
  runtime.stopAgent("worker");

  await assert.rejects(
    () => runtime.runProtectedAgent("worker", "hi", async () => (runs += 1)),
    /BLOCKED/,
  );

  assert.equal(runs, 0);
});

test("a protected agent stopped after authorization does not run", async () => {
  let runs = 0;
  const runtime = createRuntime(() => "ok");
  stopAfterEnforcement(runtime, () => runtime.stopAgent("worker"));

  await assert.rejects(
    () => runtime.runProtectedAgent("worker", "hi", async () => (runs += 1)),
    STOPPED,
  );

  assert.equal(runs, 0);
  assert.equal(runtime.getEvidence().at(-1)?.enforcementStatus, "prevented");
});

test("a stopped agent cannot use or consume an earlier approval", async () => {
  let calls = 0;
  const runtime = createRuntime(() => "ok");
  runtime.registerProtectedTools(
    [{ name: "refund.create", description: "d", execute: async () => (calls += 1) }],
    {
      contractId: "contract",
      agentId: "worker",
      allowedTools: ["refund.create"],
      approvalRequiredTools: ["refund.create"],
    },
  );
  const refund = (metadata = {}) =>
    runtime.executeRegisteredTool("worker", "refund.create", { id: 1 }, metadata);
  await assert.rejects(() => refund(), /ESCALATE/);
  const approvals = runtime.getApprovals();
  const approvalId = approvals.listPending()[0]!.approvalId;
  approvals.approve({ approvalId, actorId: "reviewer" });
  runtime.stopAgent("worker");

  await assert.rejects(() => refund({ approvalId }), STOPPED);

  assert.equal(calls, 0);
  assert.equal(approvals.get(approvalId)?.status, "approved");
});

test("a stopped agent cannot create a team", async () => {
  const runtime = createRuntime(() => "ok");
  runtime.stopAgent("worker");

  await assert.rejects(
    () => runtime.getCollaborationManager().createTeam("worker", "team", ["worker"]),
    STOPPED,
  );
});
