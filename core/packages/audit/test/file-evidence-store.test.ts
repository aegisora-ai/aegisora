import assert from "node:assert/strict";
import test from "node:test";

import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

import { tmpdir } from "node:os";

import { join } from "node:path";

import { FileEvidenceStore } from "../src";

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

function withTempDir<T>(
  run: (dir: string) => T,
): T {
  const dir = mkdtempSync(
    join(tmpdir(), "aegisora-audit-"),
  );

  try {
    return run(dir);
  } finally {
    rmSync(dir, {
      recursive: true,
      force: true,
    });
  }
}

function lineCount(
  filePath: string,
): number {
  return readFileSync(filePath, "utf8")
    .trim()
    .split("\n")
    .filter((line) => line.trim() !== "")
    .length;
}

test("FileEvidenceStore starts empty when the file does not exist", () => {
  withTempDir((dir) => {
    const store = new FileEvidenceStore(
      join(dir, "nested", "evidence.jsonl"),
    );

    assert.deepEqual(store.getAll(), []);
    assert.equal(store.getById("missing"), undefined);
  });
});

test("FileEvidenceStore records and reloads evidence in order", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "evidence.jsonl");
    const first = new FileEvidenceStore(filePath);

    const record = evidence();
    const second = evidence({
      evidenceId: "evidence-2",
      traceId: "trace-2",
      decisionId: "decision-2",
      agentId: "agent-2",
    });

    first.record(record);
    first.record(second);

    const reloaded = new FileEvidenceStore(filePath);
    const records = reloaded.getAll();

    assert.deepEqual(
      records.map((item) => item.evidenceId),
      ["evidence-1", "evidence-2"],
    );
    assert.deepEqual(records[0], record);
    assert.deepEqual(records[1], second);
    assert.ok(records[0]?.timestamp instanceof Date);
    assert.equal(
      records[0]?.timestamp.toISOString(),
      "2026-01-01T00:00:00.000Z",
    );
  });
});

test("FileEvidenceStore ignores duplicate evidence ids on record", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "evidence.jsonl");
    const store = new FileEvidenceStore(filePath);

    store.record(evidence());
    store.record(evidence({ reason: "duplicate" }));

    assert.equal(lineCount(filePath), 1);
    assert.equal(
      new FileEvidenceStore(filePath)
        .getById("evidence-1")
        ?.reason,
      "Allowed by policy.",
    );
  });
});

test("FileEvidenceStore appends upserts and keeps the last record", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "evidence.jsonl");
    const store = new FileEvidenceStore(filePath);

    store.record(evidence());

    store.upsert(
      evidence({
        reason: "replacement",
        riskScore: 90,
      }),
    );

    assert.equal(store.getAll().length, 1);
    assert.equal(store.getAll()[0]?.reason, "replacement");
    assert.equal(lineCount(filePath), 2);

    const reloaded = new FileEvidenceStore(filePath);
    assert.equal(reloaded.getAll().length, 1);
    assert.equal(
      reloaded.getById("evidence-1")?.reason,
      "replacement",
    );
    assert.equal(
      reloaded.getById("evidence-1")?.riskScore,
      90,
    );
  });
});

test("FileEvidenceStore returns copies that callers cannot mutate", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "evidence.jsonl");
    const store = new FileEvidenceStore(filePath);

    store.record(evidence());

    const read = store.getAll();
    assert.notEqual(read[0], store.getById("evidence-1"));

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

    const byId = store.getById("evidence-1");
    assert.ok(byId);
    byId!.reason = "mutated by id";
    (byId!.metadata!.nested as { value: number }).value = 1000;

    assert.equal(
      store.getById("evidence-1")?.reason,
      "Allowed by policy.",
    );
    assert.equal(
      (
        store.getById("evidence-1")?.metadata
          ?.nested as { value: number }
      ).value,
      1,
    );
  });
});

test("FileEvidenceStore filters by trace, decision and agent", () => {
  withTempDir((dir) => {
    const store = new FileEvidenceStore(
      join(dir, "evidence.jsonl"),
    );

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
      store.getByTraceId("trace-2")
        .map((record) => record.evidenceId),
      ["evidence-2", "evidence-3"],
    );

    assert.deepEqual(
      store.getByDecisionId("decision-1")
        .map((record) => record.evidenceId),
      ["evidence-1", "evidence-3"],
    );

    assert.deepEqual(
      store.getByAgent("agent-2")
        .map((record) => record.evidenceId),
      ["evidence-2"],
    );

    assert.deepEqual(store.getByTraceId("missing"), []);
    assert.deepEqual(store.getByDecisionId("missing"), []);
    assert.deepEqual(store.getByAgent("missing"), []);
  });
});

test("FileEvidenceStore rejects invalid JSON and invalid records", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "evidence.jsonl");

    writeFileSync(filePath, "not json\n", "utf8");
    assert.throws(
      () => new FileEvidenceStore(filePath),
      /invalid JSON at line 1/i,
    );

    writeFileSync(
      filePath,
      '{"evidenceId":"evidence-1"}\n',
      "utf8",
    );
    assert.throws(
      () => new FileEvidenceStore(filePath),
      /invalid timestamp at line 1/i,
    );

    writeFileSync(filePath, "[]\n", "utf8");
    assert.throws(
      () => new FileEvidenceStore(filePath),
      /non-object at line 1/i,
    );
  });
});

test("FileEvidenceStore ignores blank JSONL lines", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "evidence.jsonl");

    writeFileSync(
      filePath,
      `\n${JSON.stringify(evidence())}\n\n`,
      "utf8",
    );

    const store = new FileEvidenceStore(filePath);
    assert.equal(store.getAll().length, 1);
  });
});

test("FileEvidenceStore requires a file path", () => {
  assert.throws(
    () => new FileEvidenceStore(""),
    /file path is required/i,
  );

  assert.throws(
    () => new FileEvidenceStore("   "),
    /file path is required/i,
  );
});
