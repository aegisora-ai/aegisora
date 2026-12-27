import assert from "node:assert/strict";
import test from "node:test";

import fs, {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
  AgentRuntime,
  ApprovalEngine,
  FileApprovalStore,
} from "../src";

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

function tornFile(
  filePath: string,
  complete: readonly ApprovalRecord[],
  tail: string | Buffer,
): Buffer {
  const content = Buffer.concat([
    Buffer.from(
      complete
        .map((record) => `${JSON.stringify(record)}\n`)
        .join(""),
      "utf8",
    ),
    Buffer.from(tail),
  ]);

  writeFileSync(filePath, content);
  return content;
}

test("FileApprovalStore recovers from a last record cut at every byte offset", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const one = approval();
    const approved = approval({
      approvalId: "approval-2",
      status: "approved",
      approvedBy: "user-approver",
    });
    const consumed = {
      ...approved,
      status: "consumed" as const,
      // Multi-byte characters so that some cuts split a character.
      approvedBy: "user-\u00e9-\u20ac-\u{1f600}",
      consumedAt: "2026-01-01T00:30:00.000Z",
    };
    const three = approval({ approvalId: "approval-3" });
    const line = Buffer.from(JSON.stringify(consumed), "utf8");

    for (let cut = 0; cut <= line.length; cut += 1) {
      const content = tornFile(
        filePath,
        [one, approved],
        line.subarray(0, cut),
      );
      // Only the full record (missing just its newline) is a complete write.
      const expected =
        cut === line.length ? consumed : approved;

      const store = new FileApprovalStore(filePath);
      assert.deepEqual(
        store.list(),
        [one, expected],
        `load after cut at byte ${cut}`,
      );
      assert.deepEqual(
        readFileSync(filePath),
        content,
        `loading must not modify the file (cut at byte ${cut})`,
      );

      store.create(three);
      store.update("approval-1", { status: "rejected" });

      assert.deepEqual(
        new FileApprovalStore(filePath).list(),
        [{ ...one, status: "rejected" }, expected, three],
        `reload after cut at byte ${cut}`,
      );
      assert.equal(
        lineCount(filePath),
        cut === line.length ? 5 : 4,
      );
    }
  });
});

test("FileApprovalStore recovers a file that contains only a torn record", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");

    writeFileSync(filePath, "", "utf8");
    assert.deepEqual(new FileApprovalStore(filePath).list(), []);

    tornFile(filePath, [], '{"approvalId":"appro');
    const store = new FileApprovalStore(filePath);
    assert.deepEqual(store.list(), []);

    store.create(approval());
    assert.equal(
      readFileSync(filePath, "utf8"),
      `${JSON.stringify(approval())}\n`,
    );
  });
});

test("FileApprovalStore recovers torn records in CRLF files", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const one = approval();
    const two = approval({ approvalId: "approval-2" });
    const three = approval({ approvalId: "approval-3" });

    for (const [tail, expected] of [
      [JSON.stringify(two).slice(0, -5), [one]],
      [`${JSON.stringify(two)}\r`, [one, two]],
    ] as const) {
      writeFileSync(
        filePath,
        `${JSON.stringify(one)}\r\n${tail}`,
        "utf8",
      );

      const store = new FileApprovalStore(filePath);
      assert.deepEqual(store.list(), expected);

      store.create(three);
      assert.deepEqual(
        new FileApprovalStore(filePath).list(),
        [...expected, three],
      );
    }
  });
});

test("FileApprovalStore still rejects damage that is not a torn last record", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const torn = JSON.stringify(approval()).slice(0, -5);

    // Newline-terminated lines were written completely.
    tornFile(filePath, [], `${torn}\n`);
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid JSON at line 1/i,
    );

    tornFile(filePath, [], `${torn}\n${JSON.stringify(approval())}`);
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid JSON at line 1/i,
    );

    // A cut record cannot be parsed, so this one was written as invalid.
    tornFile(
      filePath,
      [approval()],
      JSON.stringify(approval({ status: "unknown" as never })),
    );
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid status at line 2/i,
    );

    // Not the beginning of a record.
    tornFile(filePath, [approval()], "not json");
    assert.throws(
      () => new FileApprovalStore(filePath),
      /invalid JSON at line 2/i,
    );
  });
});

const appendOriginal = appendFileSync;

/** Makes the next append write only part of its data and then fail. */
function tearNextAppend(
  t: test.TestContext,
): void {
  t.mock.method(
    fs,
    "appendFileSync",
    (fd: number, data: string) => {
      appendOriginal(fd, data.slice(0, -20));
      throw new Error("ENOSPC: simulated partial write");
    },
    { times: 1 },
  );
}

test("FileApprovalStore repairs a failed append before the next one", (t) => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");
    const store = new FileApprovalStore(filePath);
    const two = approval({ approvalId: "approval-2" });

    store.create(approval());

    tearNextAppend(t);
    assert.throws(
      () => store.update("approval-1", { status: "approved" }),
      /simulated partial write/,
    );
    assert.equal(store.getById("approval-1")?.status, "pending");

    store.create(two);
    assert.deepEqual(
      new FileApprovalStore(filePath).list(),
      [approval(), two],
    );
  });
});

test("FileApprovalStore flushes a record before reporting it as stored", (t) => {
  withTempDir((dir) => {
    const store = new FileApprovalStore(
      join(dir, "approvals.jsonl"),
    );

    store.create(approval());

    t.mock.method(
      fs,
      "fsyncSync",
      () => {
        throw new Error("EIO: simulated flush failure");
      },
      { times: 1 },
    );

    assert.throws(
      () => store.update("approval-1", { status: "approved" }),
      /simulated flush failure/,
    );
    assert.equal(store.getById("approval-1")?.status, "pending");
  });
});

test("a torn consume means the tool did not run, and the approval stays one-time", async (t) => {
  const dir = mkdtempSync(
    join(tmpdir(), "aegisora-approval-"),
  );

  try {
    const filePath = join(dir, "approvals.jsonl");
    let toolRuns = 0;
    let fileWhenToolRan = "";

    const start = () => {
      const runtime = new AgentRuntime({
        approvalStore: new FileApprovalStore(filePath),
      });
      runtime.create("agent-1");
      runtime.registerProtectedTools(
        [{
          name: "crm.write",
          description: "Write a CRM record.",
          async execute() {
            toolRuns += 1;
            fileWhenToolRan = readFileSync(filePath, "utf8");
            return "written";
          },
        }],
        {
          contractId: "contract-1",
          agentId: "agent-1",
          allowedTools: ["crm.write"],
          approvalRequiredTools: ["crm.write"],
        },
      );
      return runtime;
    };
    const run = (
      runtime: AgentRuntime,
      metadata?: Record<string, unknown>,
    ) => runtime.executeRegisteredTool(
      "agent-1",
      "crm.write",
      { customerId: "customer-42" },
      metadata,
    );

    const first = start();
    await assert.rejects(() => run(first), /ESCALATE/i);
    const approvalId =
      first.getApprovals().listPending()[0]!.approvalId;
    first.getApprovals().approve({
      approvalId,
      actorId: "user-approver",
    });

    // The consume record is torn: the tool must not have run.
    tearNextAppend(t);
    await assert.rejects(
      () => run(first, { approvalId }),
      /BLOCK.*simulated partial write/i,
    );
    assert.equal(toolRuns, 0);
    assert.equal(
      readFileSync(filePath, "utf8").endsWith("\n"),
      false,
    );

    // After a restart the unused approval works exactly once.
    const second = start();
    assert.equal(
      await run(second, { approvalId }),
      "written",
    );
    assert.equal(toolRuns, 1);

    // The complete consume record was on disk before the tool ran.
    assert.equal(fileWhenToolRan.endsWith("\n"), true);
    assert.equal(
      JSON.parse(
        fileWhenToolRan.trim().split("\n").at(-1)!,
      ).status,
      "consumed",
    );

    for (const runtime of [second, start()]) {
      await assert.rejects(
        () => run(runtime, { approvalId }),
        /BLOCK/i,
      );
    }
    assert.equal(toolRuns, 1);
    assert.equal(
      new ApprovalEngine(
        new FileApprovalStore(filePath),
      ).get(approvalId)?.status,
      "consumed",
    );
  } finally {
    rmSync(dir, {
      recursive: true,
      force: true,
    });
  }
});
