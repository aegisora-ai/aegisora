import assert from "node:assert/strict";
import test from "node:test";

import {
  mkdtempSync,
  rmSync,
} from "node:fs";

import { tmpdir } from "node:os";

import { join } from "node:path";

import {
  AgentRuntime,
  FileApprovalStore,
  PreviewingApprovalEngine,
} from "../src";

import type {
  ApprovalCreateInput,
} from "../src";

function approvalInput(
  overrides: Partial<ApprovalCreateInput> = {},
): ApprovalCreateInput {
  return {
    agentId: "agent-1",
    action: "tool.execute",
    traceId: "trace-1",
    decisionId: "decision-1",
    executionId: "execution-1",
    request: {
      customerId: "customer-42",
    },
    expiresAt: new Date(
      Date.now() + 60 * 60 * 1000,
    ).toISOString(),
    ...overrides,
  };
}

function withTempDir<T>(
  run: (dir: string) => T,
): T {
  const dir = mkdtempSync(
    join(tmpdir(), "aegisora-approval-runtime-"),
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

async function withTempDirAsync<T>(
  run: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(
    join(tmpdir(), "aegisora-approval-runtime-"),
  );

  try {
    return await run(dir);
  } finally {
    rmSync(dir, {
      recursive: true,
      force: true,
    });
  }
}

test("pending approvals survive an approval engine restart", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");

    const first = new PreviewingApprovalEngine(
      new FileApprovalStore(filePath),
    );

    const record = first.create(
      approvalInput(),
    );

    assert.ok(
      first.getPreview(record.approvalId),
    );

    const reloaded = new PreviewingApprovalEngine(
      new FileApprovalStore(filePath),
    );

    assert.equal(
      reloaded.get(record.approvalId)?.status,
      "pending",
    );

    // Previews stay memory-only and are not written to the approval store.
    assert.equal(
      reloaded.getPreview(record.approvalId),
      undefined,
    );
  });
});

test("rejecting an approval drops its preview", () => {
  withTempDir((dir) => {
    const filePath = join(dir, "approvals.jsonl");

    const engine = new PreviewingApprovalEngine(
      new FileApprovalStore(filePath),
    );

    const record = engine.create(
      approvalInput(),
    );

    assert.ok(engine.getPreview(record.approvalId));

    engine.reject({
      approvalId: record.approvalId,
      actorId: "user-approver",
      reason: "not allowed",
    });

    assert.equal(
      engine.getPreview(record.approvalId),
      undefined,
    );

    const reloaded = new PreviewingApprovalEngine(
      new FileApprovalStore(filePath),
    );

    assert.equal(
      reloaded.get(record.approvalId)?.status,
      "rejected",
    );
  });
});

test("AgentRuntime persists pending approvals across a restart", async () => {
  await withTempDirAsync(async (dir) => {
    const filePath = join(dir, "approvals.jsonl");

    const first = new AgentRuntime({
      approvalStore: new FileApprovalStore(filePath),
    });

    first.create("agent-1");

    first.registerProtectedTools(
      [{
        name: "crm.write",
        description: "Write a CRM record.",
        async execute() {
          throw new Error("must not run before approval");
        },
      }],
      {
        contractId: "contract-1",
        agentId: "agent-1",
        allowedTools: ["crm.write"],
        approvalRequiredTools: ["crm.write"],
      },
    );

    await assert.rejects(
      () => first.executeRegisteredTool(
        "agent-1",
        "crm.write",
        { customerId: "customer-42" },
      ),
      /ESCALATE/i,
    );

    const pending = first.getApprovals().listPending();
    assert.equal(pending.length, 1);

    const approvalId = pending[0]!.approvalId;
    assert.ok(pending[0]!.preview);

    const restarted = new AgentRuntime({
      approvalStore: new FileApprovalStore(filePath),
    });

    const pendingAfterRestart =
      restarted.getApprovals().listPending();

    assert.equal(pendingAfterRestart.length, 1);
    assert.equal(
      pendingAfterRestart[0]!.approvalId,
      approvalId,
    );
    assert.equal(
      pendingAfterRestart[0]!.preview,
      undefined,
    );

    const approved = restarted.getApprovals().approve({
      approvalId,
      actorId: "user-approver",
    });

    assert.equal(approved.status, "approved");
    assert.equal(
      restarted.getApprovals().listPending().length,
      0,
    );

    const reloaded = new PreviewingApprovalEngine(
      new FileApprovalStore(filePath),
    );

    assert.equal(
      reloaded.get(approvalId)?.status,
      "approved",
    );
  });
});
