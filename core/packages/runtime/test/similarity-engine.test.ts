import assert from "node:assert/strict";
import test from "node:test";

import { SimilarityEngine } from "../src/memory/vector/similarity-engine";

const TOLERANCE = 1e-12;

function assertClose(actual: number, expected: number) {
  assert.ok(
    Math.abs(actual - expected) < TOLERANCE,
    `expected ${actual} to be within ${TOLERANCE} of ${expected}`,
  );
}

test("identical vectors have a similarity of 1", () => {
  const engine = new SimilarityEngine();

  assertClose(engine.compare([1, 2, 3], [1, 2, 3]), 1);
  assertClose(engine.compare([0.1, 0.7, 0.2], [0.1, 0.7, 0.2]), 1);
});

test("orthogonal vectors have a similarity of 0", () => {
  const engine = new SimilarityEngine();

  assertClose(engine.compare([1, 0], [0, 1]), 0);
  assertClose(engine.compare([1, 2, 0], [-2, 1, 5]), 0);
});

test("opposite vectors have a similarity of -1", () => {
  const engine = new SimilarityEngine();

  assertClose(engine.compare([1, 2, 3], [-1, -2, -3]), -1);
});

test("scaling a vector does not change the similarity", () => {
  const engine = new SimilarityEngine();
  const a = [1, 2, 3];
  const b = [4, -1, 2];
  const expected = engine.compare(a, b);

  assertClose(engine.compare(a.map((value) => value * 10), b), expected);
  assertClose(engine.compare(a, b.map((value) => value * 0.25)), expected);
});

test("a zero vector on either side returns 0", () => {
  const engine = new SimilarityEngine();

  assert.equal(engine.compare([0, 0, 0], [1, 2, 3]), 0);
  assert.equal(engine.compare([1, 2, 3], [0, 0, 0]), 0);
  assert.equal(engine.compare([0, 0], [0, 0]), 0);
});
