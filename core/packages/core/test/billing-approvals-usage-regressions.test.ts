import assert from "node:assert/strict";
import {
  createEnterpriseSubscription,
  EnterpriseApprovalRegistry,
  EnterpriseUsageLedger,
} from "../src";
import { EnterpriseApprovalWorkflow } from "../src/enterprise/approvals/workflow";
import { workspaceId } from "../src/enterprise/access";

function runBillingTests() {
  assert.throws(
    () =>
      createEnterpriseSubscription({
        subscriptionId: "sub-1",
        workspaceId: "ws-1",
        planId: "pro",
        currentPeriodStart: "not-a-date",
        currentPeriodEnd: "2026-12-31T00:00:00Z",
      }),
    /invalid billing period/,
  );

  assert.throws(
    () =>
      createEnterpriseSubscription({
        subscriptionId: "sub-2",
        workspaceId: "ws-1",
        planId: "pro",
        currentPeriodStart: "2026-01-01T00:00:00Z",
        currentPeriodEnd: "",
      }),
    /invalid billing period/,
  );
}

function runApprovalRegistryTests() {
  const registry = new EnterpriseApprovalRegistry();
  const record = registry.create({
    workspaceId: "ws-1",
    runtimeApprovalId: "rt-app-1",
    agentId: "agent-1",
    requesterId: "user-req",
    action: "tool.execute",
    resourceType: "tool",
    resource: "echo",
    traceId: "tr-1",
    decisionId: "dec-1",
    executionId: "ex-1",
    evidenceId: "ev-1",
    riskScore: 50,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });

  assert.throws(
    () =>
      registry.approve({
        approvalId: record.approvalId,
        workspaceId: "ws-1",
        approverId: "   ",
      }),
    /approverId/,
  );

  assert.throws(
    () =>
      registry.reject({
        approvalId: record.approvalId,
        workspaceId: "ws-1",
        rejectorId: "",
        reason: "no",
      }),
    /rejectorId/,
  );

  assert.throws(
    () =>
      registry.expire({
        approvalId: record.approvalId,
        workspaceId: "ws-1",
        actorId: " ",
      }),
    /actorId/,
  );
}

function runApprovalWorkflowTests() {
  const ws = workspaceId("ws-1");
  const registry = new EnterpriseApprovalRegistry();
  const approval = registry.create({
    workspaceId: ws,
    runtimeApprovalId: "rt-app-2",
    agentId: "agent-1",
    requesterId: "user-req",
    action: "tool.execute",
    resourceType: "tool",
    resource: "echo",
    traceId: "tr-wf-1",
    decisionId: "dec-wf-1",
    executionId: "ex-wf-1",
    evidenceId: "ev-wf-1",
    riskScore: 50,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });

  const workflow = new EnterpriseApprovalWorkflow({
    registry,
  });

  workflow.create({
    workspaceId: ws,
    approvalId: approval.approvalId,
  });

  assert.equal(workflow.listPending(ws).length, 1);

  registry.expire({
    approvalId: approval.approvalId,
    workspaceId: ws,
    actorId: "system-expiry",
  });

  assert.equal(workflow.listPending(ws).length, 0);
  assert.equal(workflow.get(ws, approval.approvalId)?.status, "expired");
}

function runUsageLedgerTests() {
  const ledger = new EnterpriseUsageLedger();
  const base = {
    eventId: "evt-u-1",
    workspaceId: "ws-1",
    traceId: "tr-1",
    decisionId: "dec-1",
    executionId: "ex-1",
    evidenceId: "ev-1",
    agentId: "agent-1",
    providerId: "openai",
    modelId: "gpt-4.1-mini",
    outcome: "SUCCESS" as const,
    usage: {
      promptTokens: 10,
      completionTokens: 20,
      totalTokens: 30,
    },
  };

  const first = ledger.create(base);
  const replay = ledger.create(base);
  assert.equal(replay, first);

  assert.throws(
    () =>
      ledger.create({
        ...base,
        usage: {
          promptTokens: 100,
          completionTokens: 200,
          totalTokens: 300,
        },
      }),
    /\[USAGE:DUPLICATE\]/,
  );
}

runBillingTests();
runApprovalRegistryTests();
runApprovalWorkflowTests();
runUsageLedgerTests();
console.log("billing-approvals-usage-regressions.test.ts passed");
