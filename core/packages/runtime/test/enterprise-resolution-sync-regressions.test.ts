import assert from "node:assert/strict";

import { EnterpriseRuntimeApprovalBridge } from "@aegisora/core";

import { ApprovalEngine, EnterpriseApprovalResolutionSync } from "../src/approval";

function main(): void {
  const runtime = new ApprovalEngine();
  const bridge = new EnterpriseRuntimeApprovalBridge();
  const sync = new EnterpriseApprovalResolutionSync(bridge, runtime);
  const workspaceId = "ws-sync-regression";

  const runtimeRecord = runtime.create({
    agentId: "agent-sync",
    action: "tool.execute",
    traceId: "trace-sync",
    decisionId: "dec-sync",
    executionId: "exec-sync",
    request: { resourceType: "tool", tool: "echo", input: { text: "hi" } },
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });

  bridge.create({
    workspaceId,
    requesterId: "requester-user",
    runtimeApproval: {
      approvalId: runtimeRecord.approvalId,
      agentId: runtimeRecord.agentId,
      action: runtimeRecord.action,
      traceId: runtimeRecord.traceId,
      decisionId: runtimeRecord.decisionId,
      executionId: runtimeRecord.executionId,
      request: { resourceType: "tool", tool: "echo", input: { text: "hi" } },
      expiresAt: runtimeRecord.expiresAt,
      status: "pending",
    },
    evidenceId: "ev-sync",
    riskScore: 50,
    reason: "Needs approval",
  });

  // Self-approval by enterprise requester must fail without mutating runtime approval.
  assert.throws(
    () =>
      sync.approve({
        workspaceId,
        runtimeApprovalId: runtimeRecord.approvalId,
        actorId: "requester-user",
      }),
    /cannot approve/i,
  );
  assert.equal(runtime.get(runtimeRecord.approvalId)?.status, "pending");
  assert.equal(
    bridge.getByRuntimeApprovalId(workspaceId, runtimeRecord.approvalId)?.status,
    "pending",
  );

  // Self-approval by runtime agent must fail without mutating enterprise approval.
  assert.throws(
    () =>
      sync.approve({
        workspaceId,
        runtimeApprovalId: runtimeRecord.approvalId,
        actorId: "agent-sync",
      }),
    /Separation of duties/i,
  );
  assert.equal(runtime.get(runtimeRecord.approvalId)?.status, "pending");
  assert.equal(
    bridge.getByRuntimeApprovalId(workspaceId, runtimeRecord.approvalId)?.status,
    "pending",
  );

  console.log("PASSED: enterprise-resolution-sync-regressions.test.ts");
}

main();
