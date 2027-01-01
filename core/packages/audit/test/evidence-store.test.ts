import assert from "node:assert/strict";
import test from "node:test";

import { MemoryEvidenceStore } from "../src";

import type { EvidenceRecord } from "@aegisora/core";

function evidence(
  overrides: Partial<EvidenceRecord> = {},
): EvidenceRecord {
  return {
    evidenceId: "evidence-1",
    traceId: "trace-1",
    decisionId: "decision-1",
    executionId: "execution-1",
    agentId: "agent-1",
    resourceType: "tool",
    tool: "crm.lookup",
    action: "tool.execute",
    finalDecision: "ALLOW",
    enforcementStatus: "executed",
    executionOutcome: "succeeded",
    reason: "Allowed by policy.",
    riskScore: 5,
    threats: [],
    type: "decision",
    status: "recorded",
    timestamp: new Date("2026-01-01T00:00:00.000Z"),
    metadata: {
      nested: {
        value: 1,
      },
    },
    ...overrides,
  };
}

test("MemoryEvidenceStore records and reads back evidence", () => {
  const store = new MemoryEvidenceStore();
  const record = evidence();

  store.record(record);

  assert.deepEqual(store.getAll(), [record]);
  assert.deepEqual(store.getById(record.evidenceId), record);
});

test("MemoryEvidenceStore ignores duplicate evidence ids on record", () => {
  const store = new MemoryEvidenceStore();
  const original = evidence({ reason: "original" });
  const duplicate = evidence({ reason: "duplicate" });

  store.record(original);
  store.record(duplicate);

  const records = store.getAll();
  assert.equal(records.length, 1);
  assert.equal(records[0]?.reason, "original");
});

test("MemoryEvidenceStore upsert replaces an existing record", () => {
  const store = new MemoryEvidenceStore();
  const original = evidence({ reason: "original" });
  const replacement = evidence({
    reason: "replacement",
    riskScore: 90,
  });

  store.record(original);
  store.upsert(replacement);

  const records = store.getAll();
  assert.equal(records.length, 1);
  assert.equal(records[0]?.reason, "replacement");
  assert.equal(records[0]?.riskScore, 90);
});

test("MemoryEvidenceStore returns copies that callers cannot mutate", () => {
  const store = new MemoryEvidenceStore();
  const record = evidence();

  store.record(record);

  const read = store.getAll();
  assert.notEqual(read[0], record);
  assert.notEqual(read[0]?.metadata, record.metadata);
  assert.notEqual(
    read[0]?.metadata?.nested,
    record.metadata?.nested,
  );

  read[0]!.reason = "mutated";
  (read[0]!.metadata!.nested as { value: number }).value = 999;
  read.length = 0;

  const reread = store.getAll();
  assert.equal(reread.length, 1);
  assert.equal(reread[0]?.reason, "Allowed by policy.");
  assert.deepEqual(reread[0]?.metadata, {
    nested: {
      value: 1,
    },
  });

  const byId = store.getById(record.evidenceId);
  assert.ok(byId);
  assert.notEqual(byId, record);
  assert.notEqual(byId?.metadata, record.metadata);

  byId!.reason = "mutated by id";
  (byId!.metadata!.nested as { value: number }).value = 1000;

  assert.equal(
    store.getById(record.evidenceId)?.reason,
    "Allowed by policy.",
  );
  assert.equal(
    (
      store.getById(record.evidenceId)?.metadata
        ?.nested as { value: number }
    ).value,
    1,
  );
});

test("MemoryEvidenceStore filters by trace, decision and agent", () => {
  const store = new MemoryEvidenceStore();

  store.record(evidence({ evidenceId: "evidence-1" }));

  store.record(
    evidence({
      evidenceId: "evidence-2",
      traceId: "trace-2",
      decisionId: "decision-2",
      agentId: "agent-2",
      finalDecision: "BLOCK",
    }),
  );

  store.record(
    evidence({
      evidenceId: "evidence-3",
      traceId: "trace-2",
      decisionId: "decision-1",
      agentId: "agent-1",
      finalDecision: "ESCALATE",
    }),
  );

  assert.deepEqual(
    store.getByTraceId("trace-2").map((record) => record.evidenceId),
    ["evidence-2", "evidence-3"],
  );

  assert.deepEqual(
    store.getByDecisionId("decision-1").map((record) => record.evidenceId),
    ["evidence-1", "evidence-3"],
  );

  assert.deepEqual(
    store.getByAgent("agent-2").map((record) => record.evidenceId),
    ["evidence-2"],
  );

  assert.deepEqual(store.getByTraceId("missing"), []);
  assert.deepEqual(store.getByDecisionId("missing"), []);
  assert.deepEqual(store.getByAgent("missing"), []);
});

test("MemoryEvidenceStore drops the oldest records above its limit", () => {
  const store = new MemoryEvidenceStore();
  const ids = () => store.getAll().map((record) => record.evidenceId);

  for (const evidenceId of ["1", "2", "3"]) {
    store.record(evidence({ evidenceId }));
  }
  assert.equal(store.evictedCount, 0);

  store.setMaxEvidence(2);
  assert.deepEqual(ids(), ["2", "3"]);

  store.record(evidence({ evidenceId: "4" }));
  store.upsert(evidence({ evidenceId: "5" }));
  assert.deepEqual(ids(), ["4", "5"]);
  assert.equal(store.has("3"), false);
  assert.equal(store.has("5"), true);
  assert.equal(store.evictedCount, 3);

  // Updating a record that is still kept does not drop anything.
  store.upsert(evidence({ evidenceId: "4", reason: "updated" }));
  assert.deepEqual(ids(), ["4", "5"]);
  assert.equal(store.evictedCount, 3);

  store.setMaxEvidence(undefined);
  store.record(evidence({ evidenceId: "6" }));
  assert.deepEqual(ids(), ["4", "5", "6"]);
});

test("MemoryEvidenceStore rejects a limit that is not a positive integer", () => {
  const store = new MemoryEvidenceStore();

  for (const limit of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => store.setMaxEvidence(limit), RangeError);
  }
});
