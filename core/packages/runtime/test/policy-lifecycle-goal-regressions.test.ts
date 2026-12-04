import assert from "node:assert/strict";
import { RuntimePolicyEngine } from "../src/policy/policy-engine";
import { RuntimeContext } from "../src/context/runtime-context";
import { AgentLifecycle } from "../src/lifecycle/agent-lifecycle";
import { GoalManager } from "../src/goal/goal-manager";

function runPolicyEngineTests() {
  const engine = new RuntimePolicyEngine();

  const makeEvent = (
    payload: Record<string, unknown>,
    metadata?: Record<string, unknown>,
  ) => ({
    id: "evt-1",
    type: "tool.called",
    agentId: "agent-1",
    timestamp: new Date(),
    payload,
    ...(metadata ? { metadata } : {}),
  });

  // Case and whitespace bypasses should be blocked.
  assert.equal(engine.evaluate(makeEvent({ tool: "SHELL" })).allowed, false);
  assert.equal(engine.evaluate(makeEvent({ tool: " shell " })).allowed, false);
  assert.equal(
    engine.evaluate(makeEvent({ metadata: { tool: "  Shell  " } })).allowed,
    false,
  );

  // Top-level event.metadata.tool should be evaluated.
  assert.equal(
    engine.evaluate(makeEvent({}, { tool: "shell" })).allowed,
    false,
  );

  // Non-string payload.tool should fail closed.
  assert.equal(engine.evaluate(makeEvent({ tool: 123 })).allowed, false);
  assert.equal(engine.evaluate(makeEvent({ tool: { name: "shell" } })).allowed, false);

  // Safe tools and rules without a tool matcher should not falsely block.
  assert.equal(engine.evaluate(makeEvent({ tool: "read_file" })).allowed, true);
  assert.equal(engine.evaluate(makeEvent({})).allowed, true);
}

function runAgentLifecycleTests() {
  const context = new RuntimeContext();
  const lifecycle = new AgentLifecycle(context);

  const emitted: string[] = [];
  context.eventBus.subscribe((event) => {
    emitted.push(event.type);
  });

  assert.throws(() => lifecycle.start("missing-agent"), /Agent not found/);
  assert.throws(() => lifecycle.complete("missing-agent"), /Agent not found/);
  assert.throws(
    () => lifecycle.fail("missing-agent", "boom"),
    /Agent not found/,
  );
  assert.throws(() => lifecycle.stop("missing-agent"), /Agent not found/);
  assert.equal(emitted.length, 0);
}

function runGoalManagerTests() {
  const manager = new GoalManager();
  const goal = manager.create("agent-1", "Inspect logs and summarize errors");

  const first = manager.tasks(goal.id);
  const second = manager.tasks(goal.id);

  assert.ok(first.length > 0);
  assert.deepEqual(
    first.map((t) => t.id),
    second.map((t) => t.id),
  );

  first[0].completed = true;
  assert.equal(manager.tasks(goal.id)[0].completed, true);
}

runPolicyEngineTests();
runAgentLifecycleTests();
runGoalManagerTests();
console.log("policy-lifecycle-goal-regressions.test.ts passed");
