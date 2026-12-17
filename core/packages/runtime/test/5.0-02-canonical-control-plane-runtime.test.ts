import assert from "node:assert/strict";

import {
  agentId,
  riskAssessmentId,
  workspaceId,
} from "@aegisora/core";

import type {
  AuthorityAwareExecutionDecision,
  ControlDecision,
  ContinuitySealVerification,
  RegisteredAgent,
  RiskAssessment,
} from "@aegisora/core";

import {
  CanonicalExecutionControlPlaneRuntime,
} from "../src/enforcement/canonical-control-plane-runtime";

import type {
  CanonicalRuntimeControlPlaneContext,
  CanonicalRuntimeControlPlaneConfig,
} from "../src/enforcement/canonical-control-plane-runtime";

import type {
  EnforcementRequest,
} from "../src/enforcement/types";

const WORKSPACE = workspaceId("ws-sovereign-5-runtime");
const AGENT = agentId("agent-sovereign-5-runtime");
const NOW = "2026-12-16T05:00:00.000Z";

const request: EnforcementRequest = {
  agentId: AGENT,
  resourceType: "tool",
  tool: "echo",
  action: "tool.execute",
  input: { message: "hello" },
};

function makeAgent(status: RegisteredAgent["status"] = "active"): RegisteredAgent {
  return {
    id: AGENT,
    workspaceId: WORKSPACE,
    metadata: {
      name: "Sovereign Runtime Test Agent",
      environment: "development",
      owner: { userId: "runtime-test-owner" },
      tags: ["5.0-02", "test"],
    },
    status,
    declaredTools: ["echo"],
    declaredProviders: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeRisk(action: string, score = 10): RiskAssessment {
  const level: RiskAssessment["level"] = score >= 80
    ? "critical"
    : score >= 60
      ? "high"
      : score >= 30
        ? "medium"
        : "low";
  const recommendedDecision: RiskAssessment["recommendedDecision"] = score >= 80
    ? "BLOCK"
    : score >= 30
      ? "ESCALATE"
      : "ALLOW";
  return {
    id: riskAssessmentId(`risk-5-runtime-${score}`),
    workspaceId: WORKSPACE,
    agentId: AGENT,
    action,
    score,
    level,
    recommendedDecision,
    signals: [],
    evaluatedAt: NOW,
  };
}

function makeAuthority(
  executionId: string,
  overrides: Partial<AuthorityAwareExecutionDecision> = {},
): AuthorityAwareExecutionDecision {
  return {
    workspaceId: WORKSPACE,
    agentId: AGENT,
    executionId,
    decision: "ALLOW",
    reasonCode: "AUTHORITY_OK",
    reason: "Authority state is within the allowed execution envelope.",
    requiresApproval: false,
    containmentRequired: false,
    authoritySnapshotId: "authority-snapshot-5-runtime",
    delegationDepth: 0,
    transitivelyReachableAgentIds: [],
    reachableResources: ["echo"],
    sensitiveResources: [],
    productionResources: [],
    blastRadiusScore: 0,
    transitiveBlastRadiusIncrease: 0,
    authorityDriftSeverity: "NONE",
    ...overrides,
  } as AuthorityAwareExecutionDecision;
}

function makeSnapshot(
  context: CanonicalRuntimeControlPlaneContext,
  options: {
    agentStatus?: RegisteredAgent["status"];
    score?: number;
    authorityDecision?: "ALLOW" | "BLOCK" | "ESCALATE";
    authorityExecutionId?: string;
    requireContinuitySeal?: boolean;
    continuityVerification?: ContinuitySealVerification;
  } = {},
) {
  const risk = makeRisk(context.request.action, options.score ?? 10);
  const policy = { policy: null, version: null, matched: false } satisfies ControlDecision["policy"];
  // With an unmatched policy, this mirrors the core precedence contract:
  // risk BLOCK -> BLOCK, risk ESCALATE -> ESCALATE, otherwise ALLOW/combined.
  const resolved = risk.recommendedDecision === "BLOCK"
    ? { decision: "BLOCK" as const, reason: "risk" as const }
    : risk.recommendedDecision === "ESCALATE"
      ? { decision: "ESCALATE" as const, reason: "risk" as const }
      : { decision: "ALLOW" as const, reason: "combined" as const };
  const controlDecision: ControlDecision = {
    requestId: context.requestId,
    workspaceId: WORKSPACE,
    agentId: AGENT,
    decision: resolved.decision,
    reason: resolved.reason,
    risk,
    policy,
    decidedAt: NOW,
  };
  const authorityDecision = makeAuthority(
    options.authorityExecutionId ?? context.executionId,
    options.authorityDecision
      ? { decision: options.authorityDecision }
      : {},
  );
  return {
    agent: makeAgent(options.agentStatus),
    controlDecision,
    authorityDecision,
    requireContinuitySeal: options.requireContinuitySeal,
    continuityVerification: options.continuityVerification,
  };
}

function makeAdapter(
  snapshotFactory: (context: CanonicalRuntimeControlPlaneContext) => ReturnType<typeof makeSnapshot>,
  overrides: Partial<CanonicalRuntimeControlPlaneConfig> = {},
): CanonicalExecutionControlPlaneRuntime {
  const config: CanonicalRuntimeControlPlaneConfig = {
    resolveWorkspaceId: () => WORKSPACE,
    resolveGovernance: (context) => snapshotFactory(context),
    ...overrides,
  };
  return new CanonicalExecutionControlPlaneRuntime(config);
}

function evaluationInput(runtimeRiskScore = 10) {
  return {
    request,
    requestId: "request-5-runtime-001",
    executionId: "execution-5-runtime-001",
    traceId: "trace-5-runtime-001",
    decisionId: "decision-5-runtime-001",
    runtimeRiskScore,
    runtimeThreats: [],
  } as const;
}

async function run(): Promise<void> {
  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  };

  await test("runtime adapter produces a bound canonical ALLOW", async () => {
    const adapter = makeAdapter((context) => makeSnapshot(context));
    const result = await adapter.evaluate(evaluationInput());
    assert.equal(result.decision, "ALLOW");
    assert.equal(result.reasonCode, "GOVERNANCE_ALLOW");
    assert.equal(result.agentId, AGENT);
    assert.equal(result.executionId, "execution-5-runtime-001");
    assert.match(result.intentHash, /^[a-f0-9]{64}$/);
  });

  await test("inactive enterprise identity is blocked", async () => {
    const adapter = makeAdapter((context) => makeSnapshot(context, { agentStatus: "suspended" }));
    const result = await adapter.evaluate(evaluationInput());
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "AGENT_NOT_ACTIVE");
  });

  await test("authority escalation cannot become ALLOW", async () => {
    const adapter = makeAdapter((context) => makeSnapshot(context, { authorityDecision: "ESCALATE" }));
    const result = await adapter.evaluate(evaluationInput());
    assert.equal(result.decision, "ESCALATE");
    assert.equal(result.reasonCode, "AUTHORITY_ESCALATION");
  });

  await test("medium canonical risk remains escalated", async () => {
    const adapter = makeAdapter((context) => makeSnapshot(context, { score: 50 }));
    const result = await adapter.evaluate(evaluationInput());
    assert.equal(result.decision, "ESCALATE");
    assert.equal(result.reasonCode, "GOVERNANCE_ESCALATION");
  });

  await test("authority execution identity mismatch is blocked", async () => {
    const adapter = makeAdapter((context) => makeSnapshot(context, { authorityExecutionId: "execution-other" }));
    const result = await adapter.evaluate(evaluationInput());
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "AUTHORITY_BINDING_MISMATCH");
  });

  await test("enterprise risk cannot understate runtime risk", async () => {
    const adapter = makeAdapter((context) => makeSnapshot(context, { score: 10 }));
    await assert.rejects(
      () => adapter.evaluate(evaluationInput(50)),
      /lower than the runtime risk score/,
    );
  });

  await test("resolver-side input mutation is detected by the intent fingerprint", async () => {
    const adapter = makeAdapter((context) => {
      (context.request.input as { message: string }).message = "tampered";
      return makeSnapshot(context);
    });
    const result = await adapter.evaluate(evaluationInput());
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "INTENT_MISMATCH");
  });

  await test("required Continuity Seal cannot be omitted", async () => {
    const adapter = makeAdapter((context) => makeSnapshot(context, { requireContinuitySeal: true }));
    const result = await adapter.evaluate(evaluationInput());
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.reasonCode, "CONTINUITY_REQUIRED");
  });

  console.log("");
  console.log(`AEGISORA 5.0-02 RUNTIME CONTROL-PLANE TESTS: ${passed}/8 PASS`);
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});