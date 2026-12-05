import assert from "node:assert/strict";
import { RuntimeContext } from "../src/context/runtime-context";
import { Agent } from "../src/agent/core/agent";
import { AgentLoop } from "../src/loop/agent-loop";

function runRuntimeContextMonitorTests() {
  const context = new RuntimeContext();

  assert.deepEqual(context.monitor.getMetrics(), {
    total: 0,
    last: undefined,
    failures: 0,
  });

  context.eventBus.emit({
    id: "evt-1",
    type: "agent.created",
    agentId: "agent-1",
    timestamp: new Date(),
    payload: {},
  });

  context.eventBus.emit({
    id: "evt-2",
    type: "agent.failed",
    agentId: "agent-1",
    timestamp: new Date(),
    payload: { reason: "test failure" },
  });

  const metrics = context.monitor.getMetrics();
  assert.equal(metrics.total, 2);
  assert.equal(metrics.failures, 1);
  assert.equal(metrics.last?.id, "evt-2");
}

function makeStubLoop(executeFn: () => Promise<{ success: boolean; output?: unknown }>) {
  const planner = {
    createFromGoal: (goalId: string) => ({
      id: "plan-1",
      goalId,
      steps: [],
      createdAt: new Date(),
    }),
  };
  const executor = { execute: executeFn };
  const observer = { observe: (input: unknown) => input };
  const reflection = { reflect: () => ({ improvements: ["retry"] }) };
  const learning = { learn: () => undefined };

  return new AgentLoop(
    planner as never,
    executor as never,
    observer as never,
    reflection as never,
    learning as never,
  );
}

async function runAgentLoopTests() {
  const agent = new Agent({ id: "agent-loop-1", name: "loop-agent" });

  // 1. Retries on success === false and succeeds on iteration 2.
  let attempts = 0;
  const retryLoop = makeStubLoop(async () => {
    attempts++;
    return attempts < 2
      ? { success: false, output: "retry" }
      : { success: true, output: "done" };
  });

  const retryResult = await retryLoop.run(agent, "goal", "goal-1");
  assert.equal(retryResult.success, true);
  assert.equal(attempts, 2);
  assert.equal(retryLoop.getState().status, "completed");
  assert.equal(retryLoop.getState().iteration, 2);
  assert.equal(retryLoop.getState().lastAction, "learning-completed");

  // 2. Marks status "failed" when all maxIterations return success === false.
  let failAttempts = 0;
  const failLoop = makeStubLoop(async () => {
    failAttempts++;
    return { success: false, output: "still failing" };
  });

  const failResult = await failLoop.run(agent, "goal", "goal-2");
  assert.equal(failResult.success, false);
  assert.equal(failAttempts, 10);
  assert.equal(failLoop.getState().status, "failed");
  assert.equal(failLoop.getState().lastAction, "execution-failed");

  // 3. Rejects concurrent run() while already running.
  let releaseFirst!: () => void;
  const concurrentLoop = makeStubLoop(
    () =>
      new Promise((resolve) => {
        releaseFirst = () => resolve({ success: true, output: "ok" });
      }),
  );

  const firstRun = concurrentLoop.run(agent, "goal", "goal-3");
  await assert.rejects(
    () => concurrentLoop.run(agent, "goal", "goal-4"),
    /already running/,
  );
  releaseFirst();
  await firstRun;
}

async function main() {
  runRuntimeContextMonitorTests();
  await runAgentLoopTests();
  console.log("runtime-context-monitor-and-loop-regressions.test.ts passed");
}

main();
