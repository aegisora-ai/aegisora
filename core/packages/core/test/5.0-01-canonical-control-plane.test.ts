import assert from "node:assert/strict";

import {
  agentId,
  workspaceId,
  riskAssessmentId,
  policyId,
  policyVersionId,
} from "../src";

import {
  CanonicalExecutionControlPlane,
  CanonicalExecutionIntentEngine,
} from "../src/enterprise/canonical-control-plane";

import type {
  CanonicalExecutionIntentCurrentState,
} from "../src/enterprise/canonical-control-plane";

import type {
  RegisteredAgent,
  ControlDecision,
  AuthorityAwareExecutionDecision,
  RiskAssessment,
  PolicyDefinition,
  PolicyVersion,
} from "../src";

const WORKSPACE = workspaceId("ws-sovereign-5");
const AGENT = agentId("agent-sovereign-5");
const NOW = "2026-12-16T04:50:00.000Z";

const baseCurrent: CanonicalExecutionIntentCurrentState = {
  workspaceId: WORKSPACE,
  agentId: AGENT,
  requestId: "request-5-001",
  executionId: "execution-5-001",
  traceId: "trace-5-001",
  decisionId: "decision-5-001",
  action: "tool.execute",
  resourceType: "tool",
  resource: "crm://customers/42",
  tool: "crm.update",
  input: { customerId: "42", status: "active" },
};

function makeAgent(overrides: Partial<RegisteredAgent> = {}): RegisteredAgent {
  return {
    id: AGENT,
    workspaceId: WORKSPACE,
    metadata: {
      name: "Sovereign Test Agent",
      environment: "development",
      owner: { userId: "owner-1" },
      tags: ["test"],
    },
    status: "active",
    declaredTools: ["crm.update"],
    declaredProviders: [],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeRisk(overrides: Partial<RiskAssessment> = {}): RiskAssessment {
  return {
    id: riskAssessmentId("risk-5-001"),
    workspaceId: WORKSPACE,
    agentId: AGENT,
    action: "tool.execute",
    score: 10,
    level: "low",
    recommendedDecision: "ALLOW",
    signals: [],
    evaluatedAt: NOW,
    ...overrides,
  };
}

function makePolicy(): {
  policy: PolicyDefinition;
  version: PolicyVersion;
} {
  const id = policyId("policy-5-001");
  const versionId = policyVersionId("policy-version-5-001");
  return {
    policy: {
      id,
      workspaceId: WORKSPACE,
      name: "Sovereign Test Policy",
      state: "published",
      currentVersionId: versionId,
      createdAt: NOW,
      updatedAt: NOW,
    },
    version: {
      id: versionId,
      policyId: id,
      workspaceId: WORKSPACE,
      version: 1,
      document: {
        version: 1,
        rules: [],
        defaultEffect: "allow",
      },
      validation: "valid",
      validationErrors: [],
      createdAt: NOW,
      publishedAt: NOW,
      immutable: true,
    },
  };
}

function makeAuthority(
  overrides: Partial<AuthorityAwareExecutionDecision> = {},
): AuthorityAwareExecutionDecision {
  return {
    workspaceId: WORKSPACE,
    agentId: AGENT,
    executionId: baseCurrent.executionId,
    decision: "ALLOW",
    reasonCode: "AUTHORITY_OK",
    reason: "Authority state is within the allowed execution envelope.",
    requiresApproval: false,
    containmentRequired: false,
    authoritySnapshotId: "authority-snapshot-5-001",
    delegationDepth: 0,
    transitivelyReachableAgentIds: [],
    reachableResources: ["crm://customers/42"],
    sensitiveResources: [],
    productionResources: [],
    blastRadiusScore: 0,
    transitiveBlastRadiusIncrease: 0,
    authorityDriftSeverity: "NONE",
    ...overrides,
  } as AuthorityAwareExecutionDecision;
}

function makeInput() {
  const intentEngine = new CanonicalExecutionIntentEngine();
  const current = { ...baseCurrent };
  const intent = intentEngine.create({ ...current, createdAt: NOW });
  const risk = makeRisk();
  const controlDecision: ControlDecision = {
    requestId: current.requestId,
    workspaceId: WORKSPACE,
    agentId: AGENT,
    decision: "ALLOW",
    reason: "combined",
    risk,
    policy: {
      policy: null,
      version: null,
      matched: false,
    },
    decidedAt: NOW,
  };

  return {
    intent,
    current,
    agent: makeAgent(),
    controlDecision,
    authorityDecision: makeAuthority(),
  };
}

let passed = 0;
function test(name: string, run: () => void): void {
  run();
  passed++;
  console.log(`PASS: ${name}`);
}

function main(): void {
  const intentEngine = new CanonicalExecutionIntentEngine();
  const controlPlane = new CanonicalExecutionControlPlane();

  test("valid canonical intent is accepted", () => {
    const input = makeInput();
    const result = intentEngine.verify(input.intent, input.current);
    assert.equal(result.valid, true);
    assert.equal(result.code, "VALID");
  });

  test("canonical intent is independent of object key insertion order", () => {
    const first = intentEngine.create({
      ...baseCurrent,
      input: { a: 1, b: { x: true, y: "value" } },
      createdAt: NOW,
    });
    const second = intentEngine.create({
      ...baseCurrent,
      input: { b: { y: "value", x: true }, a: 1 },
      createdAt: NOW,
    });
    assert.equal(first.inputHash, second.inputHash);
    assert.equal(first.intentHash, second.intentHash);
  });

  test("input mutation is detected", () => {
    const input = makeInput();
    input.current = {
      ...input.current,
      input: { customerId: "42", status: "suspended" },
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "INTENT_MISMATCH");
  });

  test("resource and tool substitution is detected", () => {
    const input = makeInput();
    input.current = { ...input.current, tool: "shell.execute" };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "INTENT_MISMATCH");
  });

  test("tampered intent hash is rejected", () => {
    const input = makeInput();
    input.intent = { ...input.intent, intentHash: "0".repeat(64) };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "INTENT_TAMPERED");
  });

  test("inactive registered agent is blocked", () => {
    const input = makeInput();
    input.agent = makeAgent({ status: "suspended" });
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "AGENT_NOT_ACTIVE");
  });

  test("cross-workspace agent identity is blocked", () => {
    const input = makeInput();
    input.agent = makeAgent({ workspaceId: workspaceId("ws-other") });
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "IDENTITY_BINDING_MISMATCH");
  });

  test("risk assessment must match workspace, agent and action", () => {
    const input = makeInput();
    input.controlDecision = {
      ...input.controlDecision,
      risk: makeRisk({ action: "provider.generate" }),
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "RISK_BINDING_MISMATCH");
  });

  test("risk score outside 0..100 is rejected", () => {
    const input = makeInput();
    input.controlDecision = {
      ...input.controlDecision,
      risk: makeRisk({ score: 101 }),
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "RISK_SCORE_INVALID");
  });

  test("control decision cannot contradict risk and policy precedence", () => {
    const input = makeInput();
    input.controlDecision = {
      ...input.controlDecision,
      decision: "BLOCK",
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "CONTROL_DECISION_MISMATCH");
  });

  test("published policy version must remain workspace and version bound", () => {
    const input = makeInput();
    const policy = makePolicy();
    input.controlDecision = {
      ...input.controlDecision,
      policy: {
        policy: policy.policy,
        version: { ...policy.version, workspaceId: workspaceId("ws-other") },
        matched: false,
        effect: "allow",
      },
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "POLICY_BINDING_MISMATCH");
  });

  test("valid published policy version can pass", () => {
    const input = makeInput();
    const policy = makePolicy();
    input.controlDecision = {
      ...input.controlDecision,
      reason: "policy",
      policy: {
        policy: policy.policy,
        version: policy.version,
        matched: false,
        effect: "allow",
      },
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "ALLOW");
    assert.equal(result.policyVersionId, policy.version.id);
  });

  test("policy effect cannot be spoofed against its immutable version", () => {
    const input = makeInput();
    const policy = makePolicy();
    const blockVersion: PolicyVersion = {
      ...policy.version,
      document: {
        ...policy.version.document,
        defaultEffect: "block",
      },
    };
    input.controlDecision = {
      ...input.controlDecision,
      reason: "policy",
      policy: {
        policy: policy.policy,
        version: blockVersion,
        matched: false,
        effect: "allow",
      },
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "POLICY_BINDING_MISMATCH");
  });

  test("risk level and decision must match score and critical signals", () => {
    const input = makeInput();
    input.controlDecision = {
      ...input.controlDecision,
      risk: makeRisk({
        score: 10,
        level: "critical",
        recommendedDecision: "BLOCK",
      }),
      decision: "BLOCK",
      reason: "risk",
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "RISK_ASSESSMENT_INVALID");
  });

  test("authority execution identity must match canonical intent", () => {
    const input = makeInput();
    input.authorityDecision = makeAuthority({ executionId: "execution-other" });
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "AUTHORITY_BINDING_MISMATCH");
  });

  test("governance BLOCK cannot be downgraded by authority ESCALATE", () => {
    const input = makeInput();
    input.controlDecision = {
      ...input.controlDecision,
      decision: "BLOCK",
      reason: "risk",
      risk: makeRisk({
        score: 90,
        level: "critical",
        recommendedDecision: "BLOCK",
      }),
    };
    input.authorityDecision = makeAuthority({ decision: "ESCALATE" });
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "GOVERNANCE_BLOCK");
  });

  test("matched policy rule effect must come from the immutable version", () => {
    const input = makeInput();
    const policy = makePolicy();
    const ruleVersion: PolicyVersion = {
      ...policy.version,
      document: {
        version: 1,
        rules: [{
          id: "rule-block-tool-execute",
          action: "tool.execute",
          effect: "block",
          conditions: {},
          priority: 1,
        }],
        defaultEffect: "allow",
      },
    };
    input.controlDecision = {
      ...input.controlDecision,
      reason: "policy",
      policy: {
        policy: policy.policy,
        version: ruleVersion,
        matched: true,
        effect: "allow",
      },
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "POLICY_BINDING_MISMATCH");
  });

  test("authority BLOCK takes precedence", () => {
    const input = makeInput();
    input.authorityDecision = makeAuthority({ decision: "BLOCK", reason: "Containment active." });
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "AUTHORITY_BLOCK");
  });

  test("authority ESCALATE cannot be downgraded to ALLOW", () => {
    const input = makeInput();
    input.authorityDecision = makeAuthority({ decision: "ESCALATE" });
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "ESCALATE");
    assert.equal(result.reasonCode, "AUTHORITY_ESCALATION");
  });

  test("required Continuity Seal cannot be omitted", () => {
    const input = { ...makeInput(), requireContinuitySeal: true };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "CONTINUITY_REQUIRED");
  });

  test("invalid Continuity Seal verification blocks execution", () => {
    const input = {
      ...makeInput(),
      requireContinuitySeal: true,
      continuityVerification: {
        valid: false,
        code: "SEAL_TAMPERED",
        reason: "Test tampering.",
        sealId: "seal-1",
      },
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "CONTINUITY_INVALID");
  });

  test("valid Continuity Seal verification permits the remaining checks", () => {
    const input = {
      ...makeInput(),
      requireContinuitySeal: true,
      continuityVerification: {
        valid: true,
        code: "VALID",
        reason: "Seal verified.",
        sealId: "seal-1",
      },
    };
    const result = controlPlane.evaluate(input);
    assert.equal(result.decision, "ALLOW");
    assert.equal(result.reasonCode, "GOVERNANCE_ALLOW");
  });

  test("accessor-backed input is rejected without invoking its getter", () => {
    let getterCalled = false;
    const hostileInput = Object.defineProperty({}, "secret", {
      enumerable: true,
      get() {
        getterCalled = true;
        return "do-not-read";
      },
    });
    assert.throws(() => intentEngine.create({
      ...baseCurrent,
      input: hostileInput,
      createdAt: NOW,
    }), /accessor-backed/);
    assert.equal(getterCalled, false);
  });

  test("cyclic input is rejected", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    assert.throws(() => intentEngine.create({
      ...baseCurrent,
      input: cyclic,
      createdAt: NOW,
    }), /circular reference/);
  });

  const valid = controlPlane.evaluate(makeInput());
  assert.equal(valid.decision, "ALLOW");
  assert.equal(valid.reasonCode, "GOVERNANCE_ALLOW");

  console.log("");
  console.log(`AEGISORA 5.0 CANONICAL CONTROL PLANE: ${passed} INVARIANT TESTS PASSED.`);
}

main();