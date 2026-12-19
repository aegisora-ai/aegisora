import assert from "node:assert/strict";

import { AgentMemory } from "../src/memory/agent-memory";
import { SimilarityEngine } from "../src/memory/vector/similarity-engine";
import { TaskManager } from "../src/tasks/task-manager";

function testAgentMemorySetAndGetById(): void {
  const memory = new AgentMemory();
  memory.set("pref-key", { theme: "dark" });

  const first = memory.get("pref-key");
  assert.ok(first);
  assert.equal(first.id, "pref-key");
  assert.equal(first.content, JSON.stringify({ theme: "dark" }));

  memory.set("pref-key", "light");
  const updated = memory.get("pref-key");
  assert.ok(updated);
  assert.equal(updated.content, "light");
  assert.equal(memory.recall("default").length, 1);
}

function testSimilarityEngineRejectsMismatchedDimensions(): void {
  const sim = new SimilarityEngine();
  assert.equal(sim.compare([1, 0], [1, 0]), 1);
  assert.throws(() => sim.compare([1, 2, 3], [1, 2]), /Vector dimension mismatch/);
  assert.throws(() => sim.compare([1, 2], [1, 2, 3]), /Vector dimension mismatch/);
}

function testTaskManagerEnforcesTransitions(): void {
  const tasks = new TaskManager();
  const task = tasks.create("agent-1", "do work");
  assert.equal(task.status, "idle");

  tasks.start(task.id);
  assert.equal(tasks.get(task.id).status, "running");

  assert.throws(() => tasks.start(task.id), /Cannot start task/);

  tasks.complete(task.id, { ok: true });
  assert.equal(tasks.get(task.id).status, "completed");

  assert.throws(() => tasks.start(task.id), /Cannot start task/);
  assert.throws(() => tasks.complete(task.id, { ok: false }), /Cannot complete task/);
}

async function main(): Promise<void> {
  testAgentMemorySetAndGetById();
  testSimilarityEngineRejectsMismatchedDimensions();
  testTaskManagerEnforcesTransitions();
  console.log("PASSED: runtime-subsystems-regressions.test.ts");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
