import assert from "node:assert/strict";
import test from "node:test";

import type { UserId, WorkspaceId } from "../src/enterprise/access";
import {
  EnterpriseApprovalInvalidStateError,
  EnterpriseApprovalRegistry,
  EnterpriseApprovalWorkflow,
  EnterpriseRuntimeApprovalBridge,
} from "../src/enterprise/approvals";

const ws = (value: string): WorkspaceId => value as WorkspaceId;
const uid = (value: string): UserId => value as UserId;

test("EnterpriseApprovalWorkflow fails closed when membershipResolver is omitted", async () => {
  const registry = new EnterpriseApprovalRegistry();
  const workspaceId = ws("ws-workflow-auth");

  const approval = registry.create({
    workspaceId,
    runtimeApprovalId: "runtime-workflow-auth",
    requesterId: uid("requester-1"),
    agentId: "agent-1",
    decisionId: "dec-workflow-auth",
    traceId: "trace-workflow-auth",
    executionId: "exec-workflow-auth",
    evidenceId: "ev-workflow-auth",
    action: "tool.execute",
    resourceType: "tool",
    resource: "echo",
    riskScore: 50,
    decision: "ESCALATE",
    reason: "Needs review",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });

  const workflow = new EnterpriseApprovalWorkflow({ registry });

  workflow.create({
    workspaceId,
    approvalId: approval.approvalId,
    requiredPermission: "approvals.manage",
    requiredRoles: ["owner", "admin"],
  });

  await assert.rejects(
    () =>
      workflow.approve({
        workspaceId,
        approvalId: approval.approvalId,
        actor: { principal: { userId: uid("arbitrary-user") } },
        reason: "Attempted bypass",
      }),
    /Membership resolver is required/,
  );

  await assert.rejects(
    () =>
      workflow.reject({
        workspaceId,
        approvalId: approval.approvalId,
        actor: { principal: { userId: uid("arbitrary-user") } },
        reason: "Attempted bypass",
      }),
    /Membership resolver is required/,
  );
});

test("EnterpriseRuntimeApprovalBridge.validateForResume binds tool separately from custom resource", () => {
  const registry = new EnterpriseApprovalRegistry();
  const bridge = new EnterpriseRuntimeApprovalBridge(registry);
  const workspaceId = "ws-bridge-resource";

  const created = bridge.create({
    workspaceId,
    requesterId: "requester-1",
    runtimeApproval: {
      approvalId: "rt-app-1",
      agentId: "agent-1",
      action: "tool.execute",
      traceId: "trace-1",
      decisionId: "dec-1",
      executionId: "exec-1",
      request: {
        resourceType: "storage",
        tool: "s3.put",
        input: { key: "report.pdf" },
      },
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "pending",
    },
    evidenceId: "ev-1",
    riskScore: 60,
    resource: "s3://prod-bucket/report.pdf",
    reason: "Upload requires approval",
  });

  assert.equal(created.resource, "s3://prod-bucket/report.pdf");

  bridge.approve({
    workspaceId,
    runtimeApprovalId: "rt-app-1",
    actorId: "admin-1",
    reason: "Approved",
  });

  const validated = bridge.validateForResume({
    workspaceId,
    runtimeApprovalId: "rt-app-1",
    agentId: "agent-1",
    action: "tool.execute",
    decisionId: "dec-1",
    traceId: "trace-1",
    executionId: "exec-1",
    evidenceId: "ev-1",
    resourceType: "storage",
    tool: "s3.put",
  });

  assert.equal(validated.status, "approved");

  assert.throws(
    () =>
      bridge.validateForResume({
        workspaceId,
        runtimeApprovalId: "rt-app-1",
        agentId: "agent-1",
        action: "tool.execute",
        decisionId: "dec-1",
        traceId: "trace-1",
        executionId: "exec-1",
        evidenceId: "ev-1",
        resourceType: "storage",
        tool: "s3.delete",
      }),
    EnterpriseApprovalInvalidStateError,
  );
});
