import assert from "node:assert/strict";
import { test } from "node:test";

import { DecisionTraceStore, type DecisionTrace } from "../src/audit";

const executed = {
  enforcementStatus: "executed",
  executionOutcome: "succeeded",
} as const;

function trace(overrides: Partial<DecisionTrace> = {}): DecisionTrace {
  return {
    id: "trace-1",
    agentId: "agent-1",
    action: "crm.lookup",
    decision: "allow",
    reason: "allowed",
    timestamp: new Date(0),
    ...overrides,
  };
}

function statuses(store: DecisionTraceStore): Array<string | undefined> {
  return store.getAll().map((item) => item.enforcementStatus);
}

test("finalize does not scan the decision history", () => {
  const store = new DecisionTraceStore();
  for (let i = 0; i < 1000; i++) {
    store.record(trace({ id: `trace-${i}`, decisionId: `dec-${i}` }));
  }

  // Count key reads instead of measuring time, so the test cannot be flaky.
  let reads = 0;
  const { traces } = store as unknown as { traces: DecisionTrace[] };
  for (const item of traces) {
    for (const key of ["id", "decisionId"] as const) {
      const value = item[key];
      Object.defineProperty(item, key, {
        enumerable: true,
        get: () => {
          reads++;
          return value;
        },
      });
    }
  }

  assert.equal(store.finalize("dec-999", executed), true);
  assert.ok(reads <= 2, `finalize read ${reads} keys`);
  assert.equal(statuses(store).at(-1), "executed");
});

test("finalize finds a trace by decisionId and by id", () => {
  const store = new DecisionTraceStore();
  store.record(trace({ id: "trace-1", decisionId: "dec-1" }));
  store.record(trace({ id: "trace-2", decisionId: "dec-2" }));
  store.record(trace({ id: "trace-3" }));

  assert.equal(store.finalize("dec-1", executed), true);
  assert.deepEqual(statuses(store), ["executed", "not_executed", "not_executed"]);

  assert.equal(store.finalize("trace-2", executed), true);
  assert.equal(store.finalize("trace-3", executed), true);
  assert.deepEqual(statuses(store), ["executed", "executed", "executed"]);
});

test("finalize returns false for an unknown decision", () => {
  const store = new DecisionTraceStore();
  assert.equal(store.finalize("dec-1", executed), false);

  store.record(trace({ decisionId: "dec-1" }));
  assert.equal(store.finalize("dec-2", executed), false);
  assert.deepEqual(statuses(store), ["not_executed"]);
});

test("finalize updates the earliest trace when several share a key", () => {
  const store = new DecisionTraceStore();
  store.record(trace({ id: "trace-1", decisionId: "shared" }));
  store.record(trace({ id: "shared", decisionId: "dec-2" }));
  store.record(trace({ id: "trace-3", decisionId: "shared" }));

  assert.equal(store.finalize("shared", executed), true);
  assert.deepEqual(statuses(store), ["executed", "not_executed", "not_executed"]);
});

test("a second finalize updates the same trace and merges metadata", () => {
  const store = new DecisionTraceStore();
  store.record(trace({ decisionId: "dec-1", metadata: { a: 1 } }));

  store.finalize("dec-1", { ...executed, metadata: { b: 2 } });
  store.finalize("dec-1", { ...executed, metadata: { c: 3 } });

  assert.deepEqual(store.getAll()[0]?.metadata, { a: 1, b: 2, c: 3 });
});
