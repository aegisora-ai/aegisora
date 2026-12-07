import assert from "node:assert/strict";
import test from "node:test";

import type { WorkspaceId } from "../src/enterprise/access";
import {
  EnterpriseApprovalAccessDeniedError,
  EnterpriseApprovalInvalidStateError,
  EnterpriseApprovalRegistry,
  EnterpriseApprovalWorkflow,
  EnterpriseRuntimeApprovalBridge,
} from "../src/enterprise/approvals";

function withControlledClock<T>(
  fn: (clock: {
    now: () => number;
    iso: (offsetMs?: number) => string;
    advanceMs: (deltaMs: number) => void;
  }) => T,
): T {
  const originalNow = Date.now;
  let currentMs = originalNow();

  Date.now = () => currentMs;

  try {
    return fn({
      now: () => currentMs,
      iso: (offsetMs = 0) => new Date(currentMs + offsetMs).toISOString(),
      advanceMs: (deltaMs: number) => {
        currentMs += deltaMs;
      },
    });
  } finally {
    Date.now = originalNow;
  }
}

function createRegistryInput(
  workspaceId: string,
  suffix: string,
  expiresAt: string,
) {
  return {
    workspaceId,
    runtimeApprovalId: `rt-${suffix}`,
    agentId: `agent-${suffix}`,
    requesterId: `requester-${suffix}`,
    decisionId: `decision-${suffix}`,
    traceId: `trace-${suffix}`,
    executionId: `execution-${suffix}`,
    evidenceId: `evidence-${suffix}`,
    action: "provider.generate",
    resourceType: "provider",
    resource: "provider:openai",
    riskScore: 80,
    policyVersion: 3,
    decision: "ESCALATE" as const,
    reason: "High-risk action requires approval.",
    expiresAt,
  };
}

function createRuntimeSnapshot(suffix: string, expiresAt: string) {
  return {
    approvalId: `rt-${suffix}`,
    agentId: `agent-${suffix}`,
    action: "provider.generate",
    traceId: `trace-${suffix}`,
    decisionId: `decision-${suffix}`,
    executionId: `execution-${suffix}`,
    request: {
      resourceType: "provider",
      tool: "provider:openai",
      input: { prompt: "sensitive action" },
    },
    expiresAt,
    status: "pending" as const,
  };
}

test("EnterpriseApprovalRegistry lazy-expires stale pending records on get, getForWorkspace, and list", () => {
  withControlledClock((clock) => {
    const registry = new EnterpriseApprovalRegistry();
    const expiresAt = clock.iso(60_000);

    const viaGet = registry.create(
      createRegistryInput("workspace-a", "get-pending", expiresAt),
    );
    const viaWorkspace = registry.create(
      createRegistryInput("workspace-a", "ws-pending", expiresAt),
    );
    const viaList = registry.create(
      createRegistryInput("workspace-a", "list-pending", expiresAt),
    );
    const foreign = registry.create(
      createRegistryInput("workspace-b", "foreign-pending", expiresAt),
    );

    // Advance to exact expiresAt boundary (<= Date.now() must expire).
    clock.advanceMs(60_000);

    // Unauthorized cross-workspace read must fail without mutating foreign record.
    assert.throws(
      () => registry.getForWorkspace("workspace-a", foreign.approvalId),
      EnterpriseApprovalAccessDeniedError,
    );

    const readGet = registry.get(viaGet.approvalId);
    assert.ok(readGet);
    assert.equal(readGet.status, "expired");
    assert.equal(readGet.resolvedBy, "system:ttl");
    assert.equal(readGet.resolutionReason, "Approval expired.");
    assert.equal(readGet.resolvedAt, clock.iso());

    const readWs = registry.getForWorkspace(
      "workspace-a",
      viaWorkspace.approvalId,
    );
    assert.ok(readWs);
    assert.equal(readWs.status, "expired");
    assert.equal(readWs.resolvedBy, "system:ttl");
    assert.equal(readWs.resolutionReason, "Approval expired.");
    assert.equal(readWs.resolvedAt, clock.iso());

    const listed = registry.list("workspace-a");
    assert.equal(listed.length, 3);
    const listedTarget = listed.find(
      (item) => item.approvalId === viaList.approvalId,
    );
    assert.ok(listedTarget);
    assert.equal(listedTarget.status, "expired");
    assert.equal(listedTarget.resolvedBy, "system:ttl");
    assert.equal(listedTarget.resolvedAt, clock.iso());

    // Subsequent reads do not overwrite the initial expiry timestamp.
    const firstExpiredAt = readGet.resolvedAt;
    clock.advanceMs(30_000);
    const rereadGet = registry.get(viaGet.approvalId);
    assert.equal(rereadGet?.status, "expired");
    assert.equal(rereadGet?.resolvedAt, firstExpiredAt);
    assert.equal(rereadGet?.resolvedBy, "system:ttl");
  });
});

test("EnterpriseApprovalRegistry expires unconsumed approved records past expiresAt and blocks consume", () => {
  withControlledClock((clock) => {
    const registry = new EnterpriseApprovalRegistry();
    const expiresAt = clock.iso(60_000);

    const forConsume = registry.create(
      createRegistryInput("workspace-a", "approved-consume", expiresAt),
    );
    const forRead = registry.create(
      createRegistryInput("workspace-a", "approved-read", expiresAt),
    );

    clock.advanceMs(10_000);

    registry.approve({
      approvalId: forConsume.approvalId,
      workspaceId: "workspace-a",
      approverId: "security-admin",
      reason: "Approved within window.",
    });
    const approvedSnapshot = registry.approve({
      approvalId: forRead.approvalId,
      workspaceId: "workspace-a",
      approverId: "security-admin",
      reason: "Approved within window.",
    });

    // Advance past expiresAt.
    clock.advanceMs(50_001);

    assert.throws(
      () =>
        registry.consume({
          approvalId: forConsume.approvalId,
          workspaceId: "workspace-a",
          executionId: forConsume.executionId,
        }),
      (error: unknown) =>
        error instanceof EnterpriseApprovalInvalidStateError &&
        /expired/i.test(error.message),
    );

    const postConsumeAttempt = registry.getForWorkspace(
      "workspace-a",
      forConsume.approvalId,
    );
    assert.ok(postConsumeAttempt);
    assert.equal(postConsumeAttempt.status, "expired");
    assert.equal(postConsumeAttempt.resolvedBy, "system:ttl");
    assert.equal(postConsumeAttempt.resolutionReason, "Approval expired.");
    assert.equal(postConsumeAttempt.resolvedAt, clock.iso());
    assert.equal(postConsumeAttempt.approvedBy, "security-admin");

    const lazyExpiredApproved = registry.getForWorkspace(
      "workspace-a",
      forRead.approvalId,
    );
    assert.ok(lazyExpiredApproved);
    assert.equal(lazyExpiredApproved.status, "expired");
    assert.equal(lazyExpiredApproved.resolvedBy, "system:ttl");
    assert.equal(lazyExpiredApproved.resolvedAt, clock.iso());
    assert.equal(
      lazyExpiredApproved.approvedAt,
      approvedSnapshot.approvedAt,
    );
  });
});

test("EnterpriseRuntimeApprovalBridge rejects expired approved bindings on validateForResume, consume, and getByRuntimeApprovalId", () => {
  withControlledClock((clock) => {
    const bridge = new EnterpriseRuntimeApprovalBridge();
    const workspaceId = "workspace-bridge";
    const expiresAt = clock.iso(60_000);

    bridge.create({
      workspaceId,
      requesterId: "requester-1",
      runtimeApproval: createRuntimeSnapshot("bridge-resume", expiresAt),
      evidenceId: "evidence-bridge-resume",
      riskScore: 85,
      reason: "Requires human approval.",
    });

    bridge.create({
      workspaceId,
      requesterId: "requester-1",
      runtimeApproval: createRuntimeSnapshot("bridge-consume", expiresAt),
      evidenceId: "evidence-bridge-consume",
      riskScore: 85,
      reason: "Requires human approval.",
    });

    bridge.create({
      workspaceId,
      requesterId: "requester-1",
      runtimeApproval: createRuntimeSnapshot("bridge-pending", expiresAt),
      evidenceId: "evidence-bridge-pending",
      riskScore: 85,
      reason: "Requires human approval.",
    });

    clock.advanceMs(5_000);

    bridge.approve({
      workspaceId,
      runtimeApprovalId: "rt-bridge-resume",
      actorId: "approver-1",
      reason: "Approved.",
    });

    bridge.approve({
      workspaceId,
      runtimeApprovalId: "rt-bridge-consume",
      actorId: "approver-1",
      reason: "Approved.",
    });

    // Sanity check: valid before expiry.
    const validBeforeExpiry = bridge.validateForResume({
      workspaceId,
      runtimeApprovalId: "rt-bridge-resume",
      agentId: "agent-bridge-resume",
      action: "provider.generate",
      decisionId: "decision-bridge-resume",
      traceId: "trace-bridge-resume",
      executionId: "execution-bridge-resume",
      evidenceId: "evidence-bridge-resume",
      resourceType: "provider",
      tool: "provider:openai",
    });
    assert.equal(validBeforeExpiry.status, "approved");

    // Advance to expiresAt boundary.
    clock.advanceMs(55_000);

    assert.throws(
      () =>
        bridge.validateForResume({
          workspaceId,
          runtimeApprovalId: "rt-bridge-resume",
          agentId: "agent-bridge-resume",
          action: "provider.generate",
          decisionId: "decision-bridge-resume",
          traceId: "trace-bridge-resume",
          executionId: "execution-bridge-resume",
          evidenceId: "evidence-bridge-resume",
          resourceType: "provider",
          tool: "provider:openai",
        }),
      (error: unknown) =>
        error instanceof EnterpriseApprovalInvalidStateError &&
        /expired/i.test(error.message),
    );

    assert.throws(
      () =>
        bridge.consume({
          workspaceId,
          runtimeApprovalId: "rt-bridge-consume",
          executionId: "execution-bridge-consume",
        }),
      (error: unknown) =>
        error instanceof EnterpriseApprovalInvalidStateError &&
        /expired/i.test(error.message),
    );

    const expiredApproved = bridge.getByRuntimeApprovalId(
      workspaceId,
      "rt-bridge-resume",
    );
    assert.equal(expiredApproved?.status, "expired");
    assert.equal(expiredApproved?.resolvedBy, "system:ttl");

    const expiredPending = bridge.getByRuntimeApprovalId(
      workspaceId,
      "rt-bridge-pending",
    );
    assert.equal(expiredPending?.status, "expired");
    assert.equal(expiredPending?.resolvedBy, "system:ttl");
  });
});

test("Terminal states (consumed, rejected, manually expired) remain intact after expiresAt passes and workflow reflects lazy expiry", () => {
  withControlledClock((clock) => {
    const registry = new EnterpriseApprovalRegistry();
    const ws = "workspace-terminal" as WorkspaceId;
    const expiresAt = clock.iso(60_000);

    const toConsume = registry.create(
      createRegistryInput(ws, "consumed", expiresAt),
    );
    const toReject = registry.create(
      createRegistryInput(ws, "rejected", expiresAt),
    );
    const toManualExpire = registry.create(
      createRegistryInput(ws, "manual-expire", expiresAt),
    );
    const inWorkflow = registry.create(
      createRegistryInput(ws, "workflow-ttl", expiresAt),
    );

    const workflow = new EnterpriseApprovalWorkflow({ registry });
    workflow.create({
      workspaceId: ws,
      approvalId: inWorkflow.approvalId,
      requiredPermission: "approvals.manage",
    });

    clock.advanceMs(10_000);

    registry.approve({
      approvalId: toConsume.approvalId,
      workspaceId: ws,
      approverId: "approver-1",
    });
    const consumedBefore = registry.consume({
      approvalId: toConsume.approvalId,
      workspaceId: ws,
      executionId: toConsume.executionId,
    });

    const rejectedBefore = registry.reject({
      approvalId: toReject.approvalId,
      workspaceId: ws,
      rejectorId: "reviewer-1",
      reason: "Policy violation.",
    });

    const manualExpiredBefore = registry.expire({
      approvalId: toManualExpire.approvalId,
      workspaceId: ws,
      actorId: "ops-admin",
      reason: "Cancelled window.",
    });

    assert.equal(workflow.listPending(ws).length, 1);

    // Advance well past expiresAt.
    clock.advanceMs(120_000);

    const consumedAfter = registry.getForWorkspace(ws, toConsume.approvalId);
    assert.equal(consumedAfter?.status, "consumed");
    assert.equal(consumedAfter?.consumedAt, consumedBefore.consumedAt);
    assert.equal(consumedAfter?.resolvedBy, "approver-1");

    const rejectedAfter = registry.getForWorkspace(ws, toReject.approvalId);
    assert.equal(rejectedAfter?.status, "rejected");
    assert.equal(rejectedAfter?.resolvedBy, "reviewer-1");
    assert.equal(rejectedAfter?.resolvedAt, rejectedBefore.resolvedAt);

    const manualExpiredAfter = registry.getForWorkspace(
      ws,
      toManualExpire.approvalId,
    );
    assert.equal(manualExpiredAfter?.status, "expired");
    assert.equal(manualExpiredAfter?.resolvedBy, "ops-admin");
    assert.equal(
      manualExpiredAfter?.resolvedAt,
      manualExpiredBefore.resolvedAt,
    );
    assert.equal(
      manualExpiredAfter?.resolutionReason,
      "Cancelled window.",
    );

    // Workflow syncs lazy-expired pending record out of pending queue.
    assert.equal(workflow.listPending(ws).length, 0);
    const syncedWorkflow = workflow.get(ws, inWorkflow.approvalId);
    assert.equal(syncedWorkflow?.status, "expired");
    assert.equal(syncedWorkflow?.resolvedBy, "system:ttl");
  });
});

test("EnterpriseRuntimeApprovalBridge enforces expiry directly even if underlying registry returns stale approved snapshot", () => {
  withControlledClock((clock) => {
    class StaleReadRegistry extends EnterpriseApprovalRegistry {
      private cachedApproved?: ReturnType<EnterpriseApprovalRegistry["approve"]>;

      captureApproved(record: ReturnType<EnterpriseApprovalRegistry["approve"]>) {
        this.cachedApproved = record;
      }

      override getForWorkspace(workspaceId: string, approvalId: string) {
        if (this.cachedApproved && this.cachedApproved.approvalId === approvalId) {
          return {
            ...this.cachedApproved,
            metadata: { ...this.cachedApproved.metadata },
          };
        }
        return super.getForWorkspace(workspaceId, approvalId);
      }
    }

    const staleRegistry = new StaleReadRegistry();
    const bridge = new EnterpriseRuntimeApprovalBridge(staleRegistry);
    const workspaceId = "workspace-stale-bridge";
    const expiresAt = clock.iso(30_000);

    bridge.create({
      workspaceId,
      requesterId: "requester-1",
      runtimeApproval: createRuntimeSnapshot("stale-bridge", expiresAt),
      evidenceId: "evidence-stale-bridge",
      riskScore: 70,
      reason: "Requires approval.",
    });

    const approved = bridge.approve({
      workspaceId,
      runtimeApprovalId: "rt-stale-bridge",
      actorId: "approver-1",
    });
    staleRegistry.captureApproved(approved);

    clock.advanceMs(30_001);

    const fetched = bridge.getByRuntimeApprovalId(workspaceId, "rt-stale-bridge");
    assert.equal(fetched?.status, "expired");
    assert.equal(fetched?.resolvedBy, "system:ttl");

    assert.throws(
      () =>
        bridge.validateForResume({
          workspaceId,
          runtimeApprovalId: "rt-stale-bridge",
          agentId: "agent-stale-bridge",
          action: "provider.generate",
          decisionId: "decision-stale-bridge",
          traceId: "trace-stale-bridge",
          executionId: "execution-stale-bridge",
          evidenceId: "evidence-stale-bridge",
          resourceType: "provider",
          tool: "provider:openai",
        }),
      (error: unknown) =>
        error instanceof EnterpriseApprovalInvalidStateError &&
        /expired/i.test(error.message),
    );

    assert.throws(
      () =>
        bridge.consume({
          workspaceId,
          runtimeApprovalId: "rt-stale-bridge",
          executionId: "execution-stale-bridge",
        }),
      (error: unknown) =>
        error instanceof EnterpriseApprovalInvalidStateError &&
        /expired/i.test(error.message),
    );
  });
});
