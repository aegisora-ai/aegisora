import assert from "node:assert/strict";

import {
  EnterpriseRuntimeApprovalBridge,
} from "@aegisora/core";

import {
  EnforcementGate,
} from "../src/enforcement";

import {
  PermissionEngine,
} from "../src/permissions";

import {
  RuntimeContext,
} from "../src/context/runtime-context";

async function main(): Promise<void> {

  console.log("");
  console.log(
    "============================================================",
  );
  console.log(
    " TRACE 345 - ENTERPRISE RECOVERABLE APPROVAL FAILURE",
  );
  console.log(
    "============================================================",
  );

  const context = new RuntimeContext();
  const bridge = new EnterpriseRuntimeApprovalBridge();

  const gate = new EnforcementGate(
    context,
    new PermissionEngine(),
    undefined,
    {
      workspaceId: "workspace-345",
      requesterId: "principal-345",
      bridge,
    },
  );

  context.agentRegistry.register({
    id: "trace-345-enterprise-agent",
    name: "trace-345-enterprise-agent",
  });

  const request = {
    agentId: "trace-345-enterprise-agent",
    resourceType: "provider" as const,
    tool: "provider:openai",
    action: "provider.generate",
    input: { prompt: "enterprise-controlled request" },
  };

  console.log(
    "[1] Unknown runtime approvalId under enterprise config must BLOCK...",
  );

  const unknown = await gate.enforce({
    ...request,
    metadata: {
      approvalId: "not-a-real-runtime-approval-id",
    },
  });

  assert.equal(
    unknown.decision,
    "BLOCK",
    "an unknown approvalId must BLOCK",
  );

  assert.equal(
    unknown.recoverableApprovalFailure,
    true,
    "an unmapped runtime approvalId is a mistake in what was supplied, " +
      "just like the non-enterprise 'Approval not found' case, and must " +
      "be marked recoverable so the caller isn't permanently failed over " +
      "a typo",
  );

  console.log(
    "Unknown approvalId correctly marked recoverable   PASS",
  );

  console.log(
    "[2] A genuine cross-workspace denial must stay terminal...",
  );

  const escalated = await gate.enforce({
    ...request,
    metadata: { requiresReview: true },
  });

  assert.equal(escalated.decision, "ESCALATE");

  const escalation = context.decisionStore
    .getAll()
    .find(
      (item: any) =>
        item.decision === "escalate" &&
        typeof item.metadata?.approvalId === "string",
    );

  assert.ok(
    escalation,
    "Escalation decision with runtime approvalId not found.",
  );

  const runtimeApprovalId =
    String((escalation as any).metadata.approvalId);

  // Same bridge (so the approval genuinely exists), a different
  // workspace config - this is the realistic shape of a cross-workspace
  // access attempt, not a typo.
  const crossWorkspaceGate = new EnforcementGate(
    context,
    new PermissionEngine(),
    undefined,
    {
      workspaceId: "workspace-other",
      requesterId: "principal-other",
      bridge,
    },
  );

  const denied = await crossWorkspaceGate.enforce({
    ...request,
    metadata: {
      approvalId: runtimeApprovalId,
    },
  });

  assert.equal(denied.decision, "BLOCK");

  assert.notEqual(
    denied.recoverableApprovalFailure,
    true,
    "a genuine cross-workspace access denial is a real decision, not a " +
      "typo, and must stay unrecoverable",
  );

  console.log(
    "Cross-workspace denial correctly stays terminal   PASS",
  );
}

main().catch(
  (
    error: unknown,
  ) => {

    console.error(error);
    process.exit(1);
  },
);
