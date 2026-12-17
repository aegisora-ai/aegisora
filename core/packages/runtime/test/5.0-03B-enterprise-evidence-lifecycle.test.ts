import assert from "node:assert/strict";

import {
  EnterpriseEvidenceLedger,
} from "@aegisora/core";

import {
  EnterpriseEvidenceRuntimeBridge,
  type EnterpriseEvidenceWriter,
} from "../src/enforcement/enterprise-evidence-bridge";

function main(): void {
  const workspaceId = "workspace-5.0-03B";
  const evidenceId = "evidence-5.0-03B";
  const traceId = "trace-5.0-03B";
  const decisionId = "decision-5.0-03B";
  const executionId = "execution-5.0-03B";
  const agentId = "agent-5.0-03B";

  const ledger = new EnterpriseEvidenceLedger();

  const bridge = new EnterpriseEvidenceRuntimeBridge({
    workspaceId,
    writer: ledger,
  });

  // 1. Initial immutable evidence revision.

  const revision1 = bridge.record({
    evidenceId,
    traceId,
    decisionId,
    executionId,
    agentId,
    riskScore: 20,
    finalDecision: "ALLOW",
    enforcementStatus: "not_executed",
    executionOutcome: "not_attempted",
    resourceType: "provider",
    action: "provider.generate",
    reason: "Canonical ALLOW decision",
  });

  assert.equal(revision1.revision, 1);
  assert.equal(revision1.enforcementStatus, "not_executed");
  assert.equal(revision1.executionOutcome, "not_attempted");
  assert.ok(Object.isFrozen(revision1));

  console.log("PASS: initial evidence is immutable revision 1");

  const finalizationInput = {
    evidenceId,
    workspaceId,
    traceId,
    decisionId,
    executionId,
    agentId,
    enforcementStatus: "executed" as const,
    executionOutcome: "succeeded" as const,
  };

  // 2. Identity substitution must be rejected.

  assert.throws(
    () => ledger.finalize({
      ...finalizationInput,
      traceId: "tampered-trace",
    }),
    /canonical identity mismatch/i,
  );

  console.log("PASS: trace identity substitution is rejected");

  // 3. Workspace substitution must be rejected.

  assert.throws(
    () => ledger.finalize({
      ...finalizationInput,
      workspaceId: "foreign-workspace",
    }),
    /does not belong to requested workspace/i,
  );

  console.log("PASS: cross-workspace finalization is rejected");

  // 4. Invalid execution lifecycle must be rejected.

  assert.throws(
    () => ledger.finalize({
      ...finalizationInput,
      executionOutcome: "not_attempted",
    }),
    /requires succeeded or failed outcome/i,
  );

  console.log("PASS: invalid execution outcome is rejected");

  // 5. Valid execution finalization creates revision 2.

  const revision2 = bridge.finalize({
    evidenceId,
    traceId,
    decisionId,
    executionId,
    agentId,
    enforcementStatus: "executed",
    executionOutcome: "succeeded",
    metadata: {
      lifecycleEvent: "execution-finalization",
    },
  });

  assert.equal(revision2.revision, 2);
  assert.equal(revision2.enforcementStatus, "executed");
  assert.equal(revision2.executionOutcome, "succeeded");
  assert.ok(Object.isFrozen(revision2));

  console.log("PASS: successful execution creates immutable revision 2");

  // 6. Revision history must preserve both snapshots.

  const history =
    ledger.listHistoryForWorkspace(workspaceId).filter(
      (record) => record.evidenceId === evidenceId,
    );

  assert.equal(history.length, 2);
  assert.deepEqual(
    history.map((record) => record.revision),
    [1, 2],
  );

  assert.strictEqual(history[0], revision1);
  assert.strictEqual(history[1], revision2);

  assert.equal(history[0].enforcementStatus, "not_executed");
  assert.equal(history[0].executionOutcome, "not_attempted");

  assert.equal(history[1].enforcementStatus, "executed");
  assert.equal(history[1].executionOutcome, "succeeded");

  console.log("PASS: immutable revision history is preserved");

  // 7. Duplicate finalization must be rejected.

  assert.throws(
    () => ledger.finalize(finalizationInput),
    /already been finalized|not eligible/i,
  );

  assert.equal(
    ledger.listHistoryForWorkspace(workspaceId).filter(
      (record) => record.evidenceId === evidenceId,
    ).length,
    2,
  );

  console.log("PASS: duplicate finalization is rejected");

  // 8. Bridge must propagate Enterprise Writer failures.

  const failingWriter: EnterpriseEvidenceWriter = {
    create: (input) => ledger.create(input),

    finalize: () => {
      throw new Error("simulated enterprise writer failure");
    },
  };

  const failingBridge = new EnterpriseEvidenceRuntimeBridge({
    workspaceId: "workspace-failure",
    writer: failingWriter,
  });

  assert.throws(
    () => failingBridge.finalize({
      evidenceId: "evidence-failure",
      traceId,
      decisionId,
      executionId,
      agentId,
      enforcementStatus: "executed",
      executionOutcome: "succeeded",
    }),
    /simulated enterprise writer failure/,
  );

  console.log("PASS: Enterprise Writer failure propagates through bridge");

  // 9. Legacy create-only writers must not silently initialize.

  const legacyWriter: EnterpriseEvidenceWriter = {
    create: (input) => ledger.create(input),
  };

  assert.throws(
    () => new EnterpriseEvidenceRuntimeBridge({
      workspaceId: "workspace-legacy",
      writer: legacyWriter,
    }),
    /must support immutable execution finalization/i,
  );

  console.log("PASS: unsupported legacy writer is rejected");

  // 10. Workspace history isolation.

  assert.equal(
    ledger.listHistoryForWorkspace("foreign-workspace").length,
    0,
  );

  console.log("PASS: evidence history respects workspace isolation");

  console.log("");
  console.log("============================================================");
  console.log(" AEGISORA 5.0-03B ENTERPRISE EVIDENCE LIFECYCLE: PASS");
  console.log(" 10 NEGATIVE / POSITIVE INVARIANTS VERIFIED");
  console.log("============================================================");
}

main();