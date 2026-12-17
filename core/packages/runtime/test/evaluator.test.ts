import assert from "node:assert/strict";
import test from "node:test";

import { Evaluator } from "../src/evaluation/evaluator";

test("truthy outputs return status success with score 0.9", () => {
  const evaluator = new Evaluator();

  for (const output of ["done", { result: 42 }, [], 1, true]) {
    const result = evaluator.evaluate(output);

    assert.equal(result.status, "success", `status for ${JSON.stringify(output)}`);
    assert.equal(result.score, 0.9, `score for ${JSON.stringify(output)}`);
  }
});

test("falsy outputs return status failed with score 0 and no-output feedback", () => {
  const evaluator = new Evaluator();

  for (const output of [null, undefined, "", 0]) {
    const result = evaluator.evaluate(output);

    assert.equal(result.status, "failed", `status for ${String(output)}`);
    assert.equal(result.score, 0, `score for ${String(output)}`);
    assert.equal(result.feedback, "No output produced", `feedback for ${String(output)}`);
  }
});
