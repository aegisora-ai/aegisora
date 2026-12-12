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

import { FileApprovalStore } from "../src";

import type { ApprovalRecord } from "../src";

function approval(
  overrides: Partial<ApprovalRecord> = {},
): ApprovalRecord {
  return {
    approvalId: "approval-1",
    agentId: "agent-1",
    action: "tool.execute",
    traceId: "trace-1",
    decisionId: "decision-1",
    executionId: "execution-1",
    requestHash: "hash-1",
    decision: "ESCALATE",
    status: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T01:00:00.000Z",
    ...overrides,
  };
}

function withTempDir<T>(
  run: (dir: string) => T,
): T {
  const dir = mkdtempSync(
    join(tmpdir(), "aegisora-approval-"),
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

test("FileApprovalStore starts empty when the file does not exist", () => {
  withTempDir((dir) => {
    const store = new FileApprovalStore(
      join(dir, "nested", "approvals.jsonl"),
    );

    assert.deepEqual(store.list(), []);
    assert.equal(store.getById("missing"), undefined);
  });
});

test("FileApprovalStore creates and reloads approvals", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const first = new FileApprovalStore(filePath);

    const one = approval();
    const two = approval({
      approvalId: "approval-2",
      agentId: "agent-2",
      traceId: "trace-2",
      decisionId: "decision-2",
      executionId: "execution-2",
      requestHash: "hash-2",
    });

    assert.deepEqual(first.create(one), one);
    first.create(two);

    const reloaded = new FileApprovalStore(filePath);
    assert.deepEqual(reloaded.list(), [one, two]);
    assert.deepEqual(reloaded.getById("approval-2"), two);
  });
});

test("FileApprovalStore rejects duplicate approval ids", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const store = new FileApprovalStore(filePath);

    store.create(approval());

    assert.throws(
      () => store.create(approval()),
      /already exists/i,
    );

    assert.equal(lineCount(filePath), 1);
  });
});

test("FileApprovalStore appends updates and keeps the last record", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const store = new FileApprovalStore(filePath);

    store.create(approval());

    const updated = store.update(
      "approval-1",
      {
        status: "approved",
        approvedAt: "2026-01-01T00:15:00.000Z",
        approvedBy: "user-approver",
      },
    );

    assert.equal(updated.status, "approved");
    assert.equal(store.getById("approval-1")?.status, "approved");
    assert.equal(lineCount(filePath), 2);

    const reloaded = new FileApprovalStore(filePath);
    assert.equal(reloaded.list().length, 1);
    assert.equal(
      reloaded.getById("approval-1")?.approvedBy,
      "user-approver",
    );

    assert.throws(
      () => store.update("missing", { status: "approved" }),
      /not found/i,
    );
  });
});

test("FileApprovalStore returns copies that callers cannot mutate", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const store = new FileApprovalStore(filePath);

    const created = store.create(approval());
    created.status = "approved";
    created.approvedBy = "mutated";
    assert.equal(store.getById("approval-1")?.status, "pending");

    const listed = store.list();
    listed[0]!.status = "rejected";
    listed[0]!.rejectedBy = "mutated";
    listed.length = 0;

    const reread = store.getById("approval-1");
    assert.equal(reread?.status, "pending");
    assert.equal(reread?.rejectedBy, undefined);
  });
});

test("FileApprovalStore rejects invalid JSON and invalid records", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");

    writeFileSync(filePath, "not json\n", "utf8");
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid JSON at line 1/i,
    );

    writeFileSync(
      filePath,
      '{"approvalId":"approval-1"}\n',
      "utf8",
    );
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid agentId at line 1/i,
    );

    writeFileSync(
      filePath,
      `${JSON.stringify(approval({ status: "unknown" as never }))}\n`,
      "utf8",
    );
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid status at line 1/i,
    );

    writeFileSync(
      filePath,
      `${JSON.stringify(approval({ decision: "ALLOW" as never }))}\n`,
      "utf8",
    );
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid decision at line 1/i,
    );

    writeFileSync(
      filePath,
      `${JSON.stringify({ ...approval(), createdAt: "not-a-date" })}\n`,
      "utf8",
    );
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid timestamp at line 1/i,
    );
  });
});

test("FileApprovalStore ignores blank JSONL lines", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");

    writeFileSync(
      filePath,
      `\n${JSON.stringify(approval())}\n\n`,
      "utf8",
    );

    const store = new FileApprovalStore(filePath);
    assert.equal(store.list().length, 1);
  });
});

test("FileApprovalStore requires a file path", () => {
  assert.throws(
    () => new FileApprovalStore(""),
    /file path is required/i,
  );

  assert.throws(
    () => new FileApprovalStore("   "),
    /file path is required/i,
  );
});

test("FileApprovalStore rejects approvalId mutation and invalid patches without corrupting disk", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const store = new FileApprovalStore(filePath);

    assert.throws(
      () =>
        store.create(
          approval({
            status: "bogus" as ApprovalRecord["status"],
          }),
        ),
      /invalid status/i,
    );

    store.create(approval());

    assert.throws(
      () =>
        store.update("approval-1", {
          approvalId: "approval-2",
        }),
      /Approval ID cannot be changed/i,
    );

    assert.throws(
      () =>
        store.update("approval-1", {
          agentId: undefined,
        }),
      /invalid agentId/i,
    );

    const reloaded = new FileApprovalStore(filePath);
    assert.equal(reloaded.getById("approval-1")?.agentId, "agent-1");
    assert.equal(lineCount(filePath), 1);
  });
});
