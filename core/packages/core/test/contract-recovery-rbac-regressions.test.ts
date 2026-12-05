import assert from "node:assert/strict";
import {
  DelegationAuthorityContractEngine,
  EnterpriseRecoveryEngine,
  hasWorkspacePermission,
  permissionsForRole,
  type WorkspaceRole,
} from "../src";

function runContractTests() {
  const engine = new DelegationAuthorityContractEngine();
  const now = new Date().toISOString();

  const valid = engine.issue({
    workspaceId: "ws-1",
    contractId: "c-1",
    issuerAgentId: "agent:parent",
    delegateAgentId: "agent:child",
    taskId: "task-1",
    scope: {
      capabilityIds: ["capability:echo"],
      toolIds: ["tool:echo"],
      providerIds: [],
      resourceIds: [],
    },
    issuedAt: now,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    maxDelegationDepth: 1,
  });

  const invalidTimestampResult = engine.evaluate({
    contract: { ...valid, issuedAt: "not-a-date" },
    graph: { nodes: [], edges: [] } as never,
    workspaceId: "ws-1",
    taskId: "task-1",
    now,
  });
  assert.equal(invalidTimestampResult.decision, "BLOCK");
  assert.ok(invalidTimestampResult.reasonCodes.includes("NOT_ACTIVE"));

  const malformedScopeResult = engine.evaluate({
    contract: {
      ...valid,
      scope: {
        ...valid.scope,
        toolIds: ["bad-prefix"],
      },
    },
    graph: { nodes: [], edges: [] } as never,
    workspaceId: "ws-1",
    taskId: "task-1",
    now,
  });
  assert.equal(malformedScopeResult.decision, "BLOCK");
  assert.ok(malformedScopeResult.reasonCodes.includes("HASH_MISMATCH"));
}

function runRecoveryTests() {
  const engine = new EnterpriseRecoveryEngine();
  const safeMode = engine.failClosedFor("ws-1", "AUDIT");
  assert.equal(engine.canExecute(safeMode), false);

  const recovering = engine.transition(safeMode, "RECOVERING");
  assert.equal(engine.canExecute(recovering), false);

  const healthy = engine.transition(recovering, "HEALTHY");
  assert.equal(healthy.state, "HEALTHY");
  assert.equal(engine.canExecute(healthy), true);

  const degraded = engine.transition(recovering, "DEGRADED");
  assert.equal(degraded.state, "DEGRADED");
  assert.equal(engine.canExecute(degraded), true);
}

function runRbacTests() {
  const unknownRole = "unknown_role" as WorkspaceRole;
  assert.equal(hasWorkspacePermission(unknownRole, "runtime.read"), false);
  assert.deepEqual(permissionsForRole(unknownRole), []);
}

runContractTests();
runRecoveryTests();
runRbacTests();
console.log("contract-recovery-rbac-regressions.test.ts passed");
