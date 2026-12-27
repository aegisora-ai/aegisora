import assert from "node:assert/strict";
import test from "node:test";

import type { WorkspaceId } from "../src/enterprise/access";
import { ContinuitySealEngine } from "../src/enterprise/continuity-seal";
import { ControlPolicyResolver } from "../src/enterprise/control";
import {
  InMemoryPolicyRegistry,
  type PolicyId,
} from "../src/enterprise/policies";
import {
  DeterministicDetectionEngine,
  DeterministicRiskEngine,
} from "../src/enterprise/risk";

const ws = (value: string): WorkspaceId => value as WorkspaceId;
const policyId = (value: string): PolicyId => value as PolicyId;

test("DeterministicRiskEngine ignores non-finite historyRiskScore (NaN)", () => {
  const engine = new DeterministicRiskEngine(
    new DeterministicDetectionEngine(),
  );

  const assessment = engine.assess({
    workspaceId: ws("ws-risk"),
    agentId: "agent-1",
    action: "database.drop",
    payload: "drop table users",
    environment: "production",
    declaredTool: false,
    historyRiskScore: Number.NaN,
  });

  assert.ok(Number.isFinite(assessment.score));
  assert.ok(assessment.score >= 30);
  assert.notEqual(assessment.recommendedDecision, "ALLOW");
});

test("InMemoryPolicyRegistry.createPolicy rejects duplicate policy in same workspace", () => {
  const registry = new InMemoryPolicyRegistry();
  const doc = {
    version: 1,
    defaultEffect: "allow" as const,
    rules: [],
  };

  registry.createPolicy({
    id: policyId("dup-policy"),
    workspaceId: ws("ws-a"),
    name: "First",
    document: doc,
  });

  assert.throws(
    () =>
      registry.createPolicy({
        id: policyId("dup-policy"),
        workspaceId: ws("ws-a"),
        name: "Duplicate",
        document: doc,
      }),
    /Policy already exists: dup-policy/,
  );

  // Same policy id in a different workspace remains allowed.
  const otherWs = registry.createPolicy({
    id: policyId("dup-policy"),
    workspaceId: ws("ws-b"),
    name: "Other Workspace",
    document: doc,
  });
  assert.equal(otherWs.workspaceId, ws("ws-b"));
});

test("ContinuitySealEngine preserves __proto__ keys during canonicalization", () => {
  const engine = new ContinuitySealEngine();
  const baseInput = {
    workspaceId: "workspace-seal",
    agentId: "seal-agent",
    executionId: "execution-001",
    action: "tool.execute",
    resource: "tool:database.read",
    tool: "database.read",
    transitiveAuthority: {
      workspaceId: "workspace-seal",
      sourceAgentId: "seal-agent",
      directlyReachableAgentIds: [],
      transitivelyReachableAgentIds: [],
      delegationHops: [],
      delegationDepth: 0,
      transitivePaths: [],
      reachableResources: [],
      sensitiveResources: [],
      productionResources: [],
      blastRadiusScore: 0,
      riskLevel: "LOW" as const,
      directBlastRadiusScore: 0,
      transitiveBlastRadiusIncrease: 0,
    },
    authorityDriftSeverity: "NONE" as const,
    createdAt: "2026-09-23T00:00:00.000Z",
  };

  const seal = engine.create({
    ...baseInput,
    input: {},
  });

  const tamperedArgs = JSON.parse('{"__proto__":{"admin":true}}') as Record<
    string,
    unknown
  >;

  const verification = engine.verify(seal, {
    ...baseInput,
    input: tamperedArgs,
  });

  assert.equal(verification.valid, false);
});

test("ControlPolicyResolver evaluates all published policies and respects block precedence", () => {
  const registry = new InMemoryPolicyRegistry();
  const workspaceId = ws("ws-control");

  const allowDefault = registry.createPolicy({
    id: policyId("p-allow-default"),
    workspaceId,
    name: "Default Allow",
    document: {
      version: 1,
      defaultEffect: "allow",
      rules: [],
    },
  });
  registry.publishVersion(workspaceId, allowDefault.currentVersionId!, "owner");

  const blockDelete = registry.createPolicy({
    id: policyId("p-block-delete"),
    workspaceId,
    name: "Block Delete",
    document: {
      version: 1,
      defaultEffect: "allow",
      rules: [
        {
          id: "r-block-delete",
          action: "delete_db",
          effect: "block",
          priority: 1,
        },
      ],
    },
  });
  registry.publishVersion(workspaceId, blockDelete.currentVersionId!, "owner");

  const resolver = new ControlPolicyResolver(registry);
  const resolution = resolver.resolve({
    requestId: "req-1",
    workspaceId,
    agentId: "agent-1",
    action: "delete_db",
    payload: {},
    declaredTool: true,
  });

  assert.equal(resolution.matched, true);
  assert.equal(resolution.effect, "block");
  assert.equal(resolution.policy?.id, policyId("p-block-delete"));
});
