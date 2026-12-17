import assert from "node:assert/strict";
import test from "node:test";

import { DecisionEngine } from "../src/decision/decision-engine";

test("decide returns stop decision for empty goal", () => {
  const engine = new DecisionEngine();

  assert.deepEqual(engine.decide(""), {
    type: "stop",
    reason: "No goal provided",
    confidence: 1,
  });
});

test("decide returns stop decision for whitespace-only goal", () => {
  const engine = new DecisionEngine();

  for (const blank of ["   ", "\t\n  "]) {
    assert.deepEqual(engine.decide(blank), {
      type: "stop",
      reason: "No goal provided",
      confidence: 1,
    });
  }
});

test("decide returns plan decision containing the goal text for a normal goal", () => {
  const engine = new DecisionEngine();
  const goal = "Summarize repository security findings";
  const decision = engine.decide(goal);

  assert.equal(decision.type, "plan");
  assert.equal(decision.confidence, 0.9);
  assert.ok(decision.reason.includes(goal));
});
