import assert from "node:assert/strict";

import { AgentRuntime } from "../src/agent/runtime/agent-runtime";
import { AgentOrchestrator } from "../src/orchestration/orchestrator";
import { AgentSnapshotEngine } from "../src/snapshot/agent-snapshot";
import { SupervisorAgent } from "../src/supervisor/supervisor-agent";

function testAgentSnapshotUsesHighestRiskLevel(): void {
  const runtime = new AgentRuntime();
  runtime.create("snap-agent");
  const context = runtime.getContext();

  context.eventStore.append({
    id: "ev-1",
    type: "tool.called",
    agentId: "snap-agent",
    timestamp: new Date(),
    payload: { tool: "echo" },
  });

  context.eventStore.append({
    id: "ev-2",
    type: "agent.failed",
    agentId: "snap-agent",
    timestamp: new Date(),
    payload: { reason: "boom" },
  });

  const snapshots = new AgentSnapshotEngine(context);
  const snap = snapshots.getSnapshot("snap-agent");
  assert.equal(snap?.risk, "high");
}

function testSupervisorAgentEnforcesTransitions(): void {
  const supervisor = new SupervisorAgent();
  const task = supervisor.createTask("verify output", ["agent-1"]);
  assert.equal(task.status, "idle");

  supervisor.start(task.id);
  assert.equal(task.status, "running");
  assert.throws(() => supervisor.start(task.id), /Cannot start supervision task/);

  supervisor.complete(task.id, { ok: true });
  assert.equal(task.status, "completed");
  assert.throws(() => supervisor.start(task.id), /Cannot start supervision task/);
  assert.throws(
    () => supervisor.complete(task.id, { ok: false }),
    /Cannot complete supervision task/,
  );
}

async function testAgentOrchestratorPassesGoalToPlanner(): Promise<void> {
  let receivedGoalId: string | undefined;

  const orchestrator = new AgentOrchestrator(
    { decide: () => ({ type: "continue", reason: "ok" }) } as never,
    {
      createFromGoal(goalId: string) {
        receivedGoalId = goalId;
        return { id: "plan-1", goalId, steps: [], createdAt: new Date() };
      },
    } as never,
    { execute: async () => ({ status: "ok" }) } as never,
    { evaluate: () => ({ score: 1 }) } as never,
    { reflect: () => ({ summary: "done" }) } as never,
  );

  const result = await orchestrator.run({ id: "agent-1" } as never, "goal-123");
  assert.equal(receivedGoalId, "goal-123");
  assert.equal(result.plan.goalId, "goal-123");
}

async function main(): Promise<void> {
  testAgentSnapshotUsesHighestRiskLevel();
  testSupervisorAgentEnforcesTransitions();
  await testAgentOrchestratorPassesGoalToPlanner();
  console.log("PASSED: snapshot-supervisor-orchestrator-regressions.test.ts");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
