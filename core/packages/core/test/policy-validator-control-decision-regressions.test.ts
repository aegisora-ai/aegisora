import assert from "node:assert/strict";
import test from "node:test";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

import {
  ControlPolicyResolver,
  EnterpriseControlSurface,
  resolveControlDecision,
  type PolicyResolution,
} from "../src/enterprise/control";

import {
  InMemoryPolicyRegistry,
  policyId,
  policyVersionId,
  validatePolicyDocument,
  type PolicyDefinition,
  type PolicyDocument,
  type PolicyRegistry,
  type PolicyRule,
  type PolicyVersion,
} from "../src/enterprise/policies";

import {
  DeterministicDetectionEngine,
  DeterministicRiskEngine,
  riskAssessmentId,
  type RiskAssessment,
} from "../src/enterprise/risk";

const ws = (value: string): WorkspaceId =>
  value as WorkspaceId;

function baseRule(
  overrides: Partial<PolicyRule> = {},
): PolicyRule {
  return {
    id: "rule-1",
    effect: "allow",
    action: "provider.generate",
    conditions: {},
    priority: 10,
    ...overrides,
  };
}

function baseDocument(
  overrides: Partial<PolicyDocument> = {},
): PolicyDocument {
  return {
    version: 1,
    defaultEffect: "block",
    rules: [baseRule()],
    ...overrides,
  };
}

function makeRiskAssessment(
  recommendedDecision: "ALLOW" | "BLOCK" | "ESCALATE",
): RiskAssessment {
  return {
    id: riskAssessmentId("risk-1"),
    workspaceId: ws("workspace-a"),
    agentId: "agent-a",
    action: "provider.generate",
    score:
      recommendedDecision === "BLOCK"
        ? 95
        : recommendedDecision === "ESCALATE"
          ? 60
          : 5,
    level:
      recommendedDecision === "BLOCK"
        ? "critical"
        : recommendedDecision === "ESCALATE"
          ? "medium"
          : "low",
    recommendedDecision,
    signals: [],
    evaluatedAt: "2026-12-07T00:00:00.000Z",
  };
}

test("validatePolicyDocument rejects non-array document.rules without throwing", () => {
  for (const invalidRules of [
    null,
    undefined,
    {},
    "rule-1",
    42,
  ]) {
    const result = validatePolicyDocument(
      baseDocument({
        rules: invalidRules as unknown as readonly PolicyRule[],
      }),
    );

    assert.equal(result.valid, false);
    assert.equal(
      result.errors.some((err) => err.includes("rules")),
      true,
    );
  }
});

test("validatePolicyDocument validates rule.effect against allow, block, or escalate", () => {
  for (const validEffect of [
    "allow",
    "block",
    "escalate",
  ] as const) {
    const result = validatePolicyDocument(
      baseDocument({
        rules: [baseRule({ effect: validEffect })],
      }),
    );
    assert.equal(result.valid, true);
    assert.equal(result.errors.length, 0);
  }

  for (const invalidEffect of [
    "BLOCK",
    "ALLOW",
    "ESCALATE",
    "deny",
    "",
    undefined,
    null,
  ]) {
    const result = validatePolicyDocument(
      baseDocument({
        rules: [
          baseRule({
            effect: invalidEffect as unknown as PolicyRule["effect"],
          }),
        ],
      }),
    );

    assert.equal(result.valid, false);
    assert.equal(
      result.errors.some((err) =>
        err.includes("rule[0].effect"),
      ),
      true,
    );
  }

  const registry = new InMemoryPolicyRegistry();
  registry.createPolicy({
    id: policyId("policy-invalid-effect"),
    workspaceId: ws("workspace-a"),
    name: "Invalid Rule Effect Policy",
    document: baseDocument(),
  });

  const invalidVersion = registry.createVersion({
    policyId: policyId("policy-invalid-effect"),
    workspaceId: ws("workspace-a"),
    document: baseDocument({
      rules: [
        baseRule({
          effect: "BLOCK" as unknown as PolicyRule["effect"],
        }),
      ],
    }),
  });

  assert.equal(invalidVersion.validation, "invalid");
  assert.throws(
    () =>
      registry.publishVersion(
        ws("workspace-a"),
        invalidVersion.id,
        "owner-a",
      ),
    /Cannot publish invalid policy version/,
  );
});

test("validatePolicyDocument rejects non-plain-object rule.conditions", () => {
  for (const invalidConditions of [
    null,
    [],
    ["env"],
    "env=prod",
    123,
    undefined,
    new Date(),
  ]) {
    const result = validatePolicyDocument(
      baseDocument({
        rules: [
          baseRule({
            conditions:
              invalidConditions as unknown as PolicyRule["conditions"],
          }),
        ],
      }),
    );

    assert.equal(result.valid, false);
    assert.equal(
      result.errors.some((err) =>
        err.includes("rule[0].conditions"),
      ),
      true,
    );
  }

  const validWithEntries = validatePolicyDocument(
    baseDocument({
      rules: [
        baseRule({
          conditions: { environment: "production", tier: 2 },
        }),
      ],
    }),
  );
  assert.equal(validWithEntries.valid, true);
  assert.equal(validWithEntries.errors.length, 0);
});

test("validatePolicyDocument trims rule.id when checking duplicate rule IDs", () => {
  const paddedSecond = validatePolicyDocument(
    baseDocument({
      rules: [
        baseRule({ id: "rule-1", action: "read.a" }),
        baseRule({ id: "  rule-1  ", action: "read.b" }),
      ],
    }),
  );

  assert.equal(paddedSecond.valid, false);
  assert.equal(
    paddedSecond.errors.includes("duplicate rule id: rule-1"),
    true,
  );

  const paddedFirst = validatePolicyDocument(
    baseDocument({
      rules: [
        baseRule({ id: " rule-alpha\t", action: "read.a" }),
        baseRule({ id: "rule-alpha", action: "read.b" }),
      ],
    }),
  );

  assert.equal(paddedFirst.valid, false);
  assert.equal(
    paddedFirst.errors.includes("duplicate rule id: rule-alpha"),
    true,
  );
});

test("resolveControlDecision allows only explicit lower-case allow or unresolved policy", () => {
  const lowRisk = makeRiskAssessment("ALLOW");

  assert.deepEqual(
    resolveControlDecision(lowRisk, {
      policy: null,
      version: null,
      matched: false,
    }),
    {
      decision: "ALLOW",
      reason: "combined",
    },
  );

  assert.deepEqual(
    resolveControlDecision(lowRisk, {
      policy: null,
      version: null,
      matched: true,
      effect: "allow",
    }),
    {
      decision: "ALLOW",
      reason: "policy",
    },
  );

  assert.deepEqual(
    resolveControlDecision(lowRisk, {
      policy: null,
      version: null,
      matched: true,
      effect: "escalate",
    }),
    {
      decision: "ESCALATE",
      reason: "policy",
    },
  );

  assert.deepEqual(
    resolveControlDecision(lowRisk, {
      policy: null,
      version: null,
      matched: true,
      effect: "block",
    }),
    {
      decision: "BLOCK",
      reason: "policy",
    },
  );
});

test("resolveControlDecision fails closed to BLOCK for unrecognized or corrupted policy effects", () => {
  const lowRisk = makeRiskAssessment("ALLOW");
  const escalateRisk = makeRiskAssessment("ESCALATE");
  const blockRisk = makeRiskAssessment("BLOCK");

  for (const unknownEffect of [
    "BLOCK",
    "ALLOW",
    "ESCALATE",
    "deny",
    "permit",
    "",
    null,
  ]) {
    const resolution: PolicyResolution = {
      policy: null,
      version: null,
      matched: true,
      effect: unknownEffect as unknown as PolicyResolution["effect"],
    };

    assert.deepEqual(
      resolveControlDecision(lowRisk, resolution),
      {
        decision: "BLOCK",
        reason: "policy",
      },
    );

    assert.deepEqual(
      resolveControlDecision(escalateRisk, resolution),
      {
        decision: "BLOCK",
        reason: "policy",
      },
    );

    assert.deepEqual(
      resolveControlDecision(blockRisk, resolution),
      {
        decision: "BLOCK",
        reason: "risk",
      },
    );
  }

  assert.deepEqual(
    resolveControlDecision(lowRisk, {
      policy: null,
      version: null,
      matched: true,
      effect: undefined,
    }),
    {
      decision: "BLOCK",
      reason: "policy",
    },
  );
});

test("EnterpriseControlSurface fails closed to BLOCK when resolved policy effect is corrupted", () => {
  const workspace = ws("workspace-a");
  const id = policyId("tampered-policy");
  const vId = policyVersionId("workspace-a:tampered-policy:v1");

  const tamperedPolicy: PolicyDefinition = {
    id,
    workspaceId: workspace,
    name: "Tampered Policy",
    state: "published",
    currentVersionId: vId,
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
  };

  const tamperedVersion: PolicyVersion = {
    id: vId,
    policyId: id,
    workspaceId: workspace,
    version: 1,
    document: {
      version: 1,
      defaultEffect: "allow",
      rules: [
        {
          id: "corrupted-rule",
          effect: "BLOCK" as unknown as PolicyRule["effect"],
          action: "read.profile",
          conditions: {},
          priority: 10,
        },
      ],
    },
    validation: "valid",
    validationErrors: [],
    createdAt: "2026-12-07T00:00:00.000Z",
    publishedAt: "2026-12-07T00:00:00.000Z",
    publishedBy: "owner-a",
    immutable: true,
  };

  const stubRegistry: PolicyRegistry = {
    createPolicy: () => {
      throw new Error("unused");
    },
    createVersion: () => {
      throw new Error("unused");
    },
    validateVersion: () => {
      throw new Error("unused");
    },
    publishVersion: () => {
      throw new Error("unused");
    },
    rollback: () => {
      throw new Error("unused");
    },
    getPolicy: () => tamperedPolicy,
    getVersion: () => tamperedVersion,
    listPolicies: () => [tamperedPolicy],
    listVersions: () => [tamperedVersion],
    bindPolicy: () => {},
    isPolicyEnabled: () => true,
  };

  const control = new EnterpriseControlSurface(
    new DeterministicRiskEngine(new DeterministicDetectionEngine()),
    new ControlPolicyResolver(stubRegistry),
  );

  const decision = control.evaluate({
    requestId: "req-corrupted-effect",
    workspaceId: workspace,
    agentId: "agent-a",
    action: "read.profile",
    declaredTool: true,
  });

  assert.equal(decision.decision, "BLOCK");
  assert.equal(decision.reason, "policy");
});
