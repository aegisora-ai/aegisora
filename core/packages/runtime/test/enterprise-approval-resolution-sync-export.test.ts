import assert from "node:assert/strict";

import { EnterpriseRuntimeApprovalBridge } from "@aegisora/core";

import {
  AgentRuntime,
  EnterpriseApprovalResolutionSync,
  type EnterpriseApprovalResolutionInput,
  type EnterpriseApprovalResolutionResult,
} from "../src";

async function testRootExportAndEndToEndApproveResume(): Promise<void> {
  assert.equal(typeof EnterpriseApprovalResolutionSync, "function");

  const bridge = new EnterpriseRuntimeApprovalBridge();
  const runtime = new AgentRuntime({
    enterpriseApprovalConfig: {
      workspaceId: "ws",
      requesterId: "requester",
      bridge,
    },
  });

  runtime.createAgent("bot");
  let sent = 0;
  runtime.registerProtectedTools(
    [
      {
        name: "email.send",
        description: "Send an email",
        execute: async () => {
          sent++;
          return "sent";
        },
      },
    ],
    {
      contractId: "c1",
      agentId: "bot",
      allowedTools: ["email.send"],
      approvalRequiredTools: ["email.send"],
    },
  );

  const input = { to: "a@example.com" };

  await assert.rejects(
    () => runtime.executeRegisteredTool("bot", "email.send", input),
    /\[ENFORCEMENT:ESCALATE\]/,
  );

  const [{ approvalId }] = runtime.getApprovals().listPending();
  assert.ok(approvalId, "expected a pending runtime approval");

  assert.throws(
    () =>
      runtime.getApprovals().approve({
        approvalId,
        actorId: "alice",
      }),
    /\[ENFORCEMENT:BLOCK\] Enterprise approval is configured\. Resolve approvals through EnterpriseApprovalResolutionSync\./,
  );

  const sync = runtime.getEnterpriseApprovalResolutionSync();
  assert.ok(sync instanceof EnterpriseApprovalResolutionSync);

  // Separation of duties: requester and runtime agent cannot self-approve.
  assert.throws(
    () =>
      sync.approve({
        workspaceId: "ws",
        runtimeApprovalId: approvalId,
        actorId: "requester",
      }),
    /cannot approve/i,
  );
  assert.throws(
    () =>
      sync.approve({
        workspaceId: "ws",
        runtimeApprovalId: approvalId,
        actorId: "bot",
      }),
    /Separation of duties/i,
  );
  assert.equal(runtime.getApprovals().get(approvalId)?.status, "pending");
  assert.equal(bridge.getByRuntimeApprovalId("ws", approvalId)?.status, "pending");

  const approveInput: EnterpriseApprovalResolutionInput = {
    workspaceId: "ws",
    runtimeApprovalId: approvalId,
    actorId: "alice",
    reason: "Approved by reviewer",
  };
  const resolution: EnterpriseApprovalResolutionResult = sync.approve(approveInput);

  assert.equal(resolution.runtimeApprovalId, approvalId);
  assert.ok(resolution.enterpriseApprovalId);
  assert.equal(resolution.status, "approved");
  assert.equal(resolution.runtimeStatus, "approved");
  assert.equal(runtime.getApprovals().get(approvalId)?.status, "approved");
  assert.equal(bridge.getByRuntimeApprovalId("ws", approvalId)?.status, "approved");

  const result = await runtime.executeRegisteredTool("bot", "email.send", input, {
    approvalId,
  });
  assert.equal(result, "sent");
  assert.equal(sent, 1);
  assert.equal(runtime.getApprovals().get(approvalId)?.status, "consumed");

  // Consumed approval cannot be reused.
  await assert.rejects(
    () => runtime.executeRegisteredTool("bot", "email.send", input, { approvalId }),
    /\[ENFORCEMENT:BLOCK\]/,
  );
  assert.equal(sent, 1);
}

async function testRejectAndExpireViaRuntimeSync(): Promise<void> {
  const bridge = new EnterpriseRuntimeApprovalBridge();
  const runtime = new AgentRuntime({
    enterpriseApprovalConfig: {
      workspaceId: "ws-reject-expire",
      requesterId: "requester",
      bridge,
    },
  });

  runtime.createAgent("bot");
  let executed = 0;
  runtime.registerProtectedTools(
    [
      {
        name: "email.send",
        description: "Send an email",
        execute: async () => {
          executed++;
          return "sent";
        },
      },
    ],
    {
      contractId: "c-re",
      agentId: "bot",
      allowedTools: ["email.send"],
      approvalRequiredTools: ["email.send"],
    },
  );

  const sync = runtime.getEnterpriseApprovalResolutionSync();

  // Reject flow
  await assert.rejects(
    () => runtime.executeRegisteredTool("bot", "email.send", { to: "reject@example.com" }),
    /\[ENFORCEMENT:ESCALATE\]/,
  );
  const [pendingReject] = runtime.getApprovals().listPending();
  const rejected = sync.reject({
    workspaceId: "ws-reject-expire",
    runtimeApprovalId: pendingReject.approvalId,
    actorId: "alice",
    reason: "Not permitted",
  });
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.runtimeStatus, "rejected");
  assert.equal(runtime.getApprovals().get(pendingReject.approvalId)?.status, "rejected");
  assert.equal(
    bridge.getByRuntimeApprovalId("ws-reject-expire", pendingReject.approvalId)?.status,
    "rejected",
  );
  await assert.rejects(
    () =>
      runtime.executeRegisteredTool(
        "bot",
        "email.send",
        { to: "reject@example.com" },
        { approvalId: pendingReject.approvalId },
      ),
    /\[ENFORCEMENT:BLOCK\]/,
  );

  // Expire flow
  await assert.rejects(
    () => runtime.executeRegisteredTool("bot", "email.send", { to: "expire@example.com" }),
    /\[ENFORCEMENT:ESCALATE\]/,
  );
  const [pendingExpire] = runtime.getApprovals().listPending();
  const expired = sync.expire({
    workspaceId: "ws-reject-expire",
    runtimeApprovalId: pendingExpire.approvalId,
    actorId: "system",
    reason: "Timed out",
  });
  assert.equal(expired.status, "expired");
  assert.equal(expired.runtimeStatus, "expired");
  assert.equal(runtime.getApprovals().get(pendingExpire.approvalId)?.status, "expired");
  assert.equal(
    bridge.getByRuntimeApprovalId("ws-reject-expire", pendingExpire.approvalId)?.status,
    "expired",
  );
  await assert.rejects(
    () =>
      runtime.executeRegisteredTool(
        "bot",
        "email.send",
        { to: "expire@example.com" },
        { approvalId: pendingExpire.approvalId },
      ),
    /\[ENFORCEMENT:BLOCK\]/,
  );

  assert.equal(executed, 0);
}

async function testDefaultBridgeAndUnconfiguredRuntime(): Promise<void> {
  // Without enterpriseApprovalConfig, accessor fails closed.
  const plainRuntime = new AgentRuntime();
  assert.throws(
    () => plainRuntime.getEnterpriseApprovalResolutionSync(),
    /\[ENFORCEMENT:BLOCK\].*Enterprise approval is not configured/i,
  );

  // With enterpriseApprovalConfig omitting bridge, runtime binds its internal bridge.
  const defaultBridgeRuntime = new AgentRuntime({
    enterpriseApprovalConfig: {
      workspaceId: "ws-default-bridge",
      requesterId: "requester",
    },
  });
  defaultBridgeRuntime.createAgent("bot");
  defaultBridgeRuntime.registerProtectedTools(
    [
      {
        name: "email.send",
        description: "Send an email",
        execute: async () => "ok",
      },
    ],
    {
      contractId: "c-default",
      agentId: "bot",
      allowedTools: ["email.send"],
      approvalRequiredTools: ["email.send"],
    },
  );

  await assert.rejects(
    () => defaultBridgeRuntime.executeRegisteredTool("bot", "email.send", { to: "b@example.com" }),
    /\[ENFORCEMENT:ESCALATE\]/,
  );
  const [{ approvalId }] = defaultBridgeRuntime.getApprovals().listPending();
  const sync = defaultBridgeRuntime.getEnterpriseApprovalResolutionSync();
  const resolved = sync.approve({
    workspaceId: "ws-default-bridge",
    runtimeApprovalId: approvalId,
    actorId: "bob",
  });
  assert.equal(resolved.status, "approved");
  assert.equal(resolved.runtimeStatus, "approved");

  const output = await defaultBridgeRuntime.executeRegisteredTool(
    "bot",
    "email.send",
    { to: "b@example.com" },
    { approvalId },
  );
  assert.equal(output, "ok");
}

async function main(): Promise<void> {
  await testRootExportAndEndToEndApproveResume();
  await testRejectAndExpireViaRuntimeSync();
  await testDefaultBridgeAndUnconfiguredRuntime();
  console.log("PASSED: enterprise-approval-resolution-sync-export.test.ts");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
