import assert from "node:assert/strict";
import test from "node:test";

import { TaskDecomposer } from "../src/goal/decomposition/task-decomposer";

const GOAL_ID = "goal-1";
const OBJECTIVE = "summarize the quarterly report";

test("decompose returns 6 tasks ordered 1 to 6", () => {
  const tasks = new TaskDecomposer().decompose(GOAL_ID, OBJECTIVE);

  assert.equal(tasks.length, 6);
  assert.deepEqual(
    tasks.map((task) => task.order),
    [1, 2, 3, 4, 5, 6],
  );
});

test("every task has the given goalId and is not completed", () => {
  const tasks = new TaskDecomposer().decompose(GOAL_ID, OBJECTIVE);

  for (const task of tasks) {
    assert.equal(task.goalId, GOAL_ID);
    assert.equal(task.completed, false);
  }
});

test("every description contains the objective", () => {
  const tasks = new TaskDecomposer().decompose(GOAL_ID, OBJECTIVE);

  for (const task of tasks) {
    assert.ok(
      task.description.includes(OBJECTIVE),
      `expected "${task.description}" to contain "${OBJECTIVE}"`,
    );
  }
});

test("task ids are unique", () => {
  const tasks = new TaskDecomposer().decompose(GOAL_ID, OBJECTIVE);

  assert.equal(new Set(tasks.map((task) => task.id)).size, tasks.length);
});
