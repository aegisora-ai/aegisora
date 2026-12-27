import assert from "node:assert/strict";
import test from "node:test";

import {
  ControlPolicyResolver,
} from "../src/enterprise/control";

import {
  InMemoryPolicyRegistry,
  PolicySimulator,
  policyId,
} from "../src/enterprise/policies";

import {
  DeterministicDetectionEngine,
  DeterministicRiskEngine,
} from "../src/enterprise/risk";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

import type {
  ControlRequest,
} from "../src/enterprise/control";

import type {
  PolicyDecisionEffect,
  PolicyDocument,
  PolicyRegistry,
  PolicyRule,
} from "../src/enterprise/policies";

const workspace =
  "workspace-1" as WorkspaceId;

function rule(
  overrides: Partial<PolicyRule> = {},
): PolicyRule {
  return {
    id: "rule-1",
    effect: "block",
    action: "report.read",
    conditions: {},
    priority: 1,
    ...overrides,
  };
}

function policyDocument(
  rules: readonly PolicyRule[],
  defaultEffect: PolicyDecisionEffect = "allow",
): PolicyDocument {
  return {
    version: 1,
    defaultEffect,
    rules,
  };
}

function baseRequest(
  overrides: Partial<ControlRequest> = {},
): ControlRequest {
  return {
    requestId: "req-1",
    workspaceId: workspace,
    agentId: "agent-a",
    action: "report.read",
    environment: "development",
    declaredTool: true,
    payload: {},
    ...overrides,
  };
}

function simulatorFor(
  registry: PolicyRegistry,
): PolicySimulator {
  return new PolicySimulator({
    registry,
    riskEngine:
      new DeterministicRiskEngine(
        new DeterministicDetectionEngine(),
      ),
  });
}

function simulateRules(
  rules: readonly PolicyRule[],
  requestOverrides: Partial<ControlRequest> = {},
): string {
  const registry =
    new InMemoryPolicyRegistry();

  const policy = registry.createPolicy({
    id: policyId("simulation-policy"),
    workspaceId: workspace,
    name: "Simulation Policy",
    document: policyDocument([], "allow"),
  });

  registry.publishVersion(
    workspace,
    policy.currentVersionId!,
    "release-manager",
  );

  const candidate =
    registry.createVersion({
      policyId: policy.id,
      workspaceId: workspace,
      document: policyDocument(
        rules,
        "allow",
      ),
    });

  const result = simulatorFor(registry).simulate({
    workspaceId: workspace,
    policyId: policy.id,
    candidateVersionId: candidate.id,
    requests: [
      baseRequest(requestOverrides),
    ],
  });

  return result.cases[0].candidateDecision;
}

function resolvePolicy(
  rules: readonly PolicyRule[],
  defaultEffect: PolicyDecisionEffect,
  request: ControlRequest,
) {
  const registry =
    new InMemoryPolicyRegistry();

  const policy = registry.createPolicy({
    id: policyId("resolver-policy"),
    workspaceId: workspace,
    name: "Resolver Policy",
    document: policyDocument(
      rules,
      defaultEffect,
    ),
  });

  registry.publishVersion(
    workspace,
    policy.currentVersionId!,
    "release-manager",
  );

  return new ControlPolicyResolver(
    registry,
  ).resolve(request);
}

test("policy rules: higher priority wins regardless of array order", () => {
  assert.equal(
    simulateRules([
      rule({
        id: "allow-low",
        effect: "allow",
        priority: 1,
      }),
      rule({
        id: "block-high",
        effect: "block",
        priority: 100,
      }),
    ]),
    "BLOCK",
  );

  assert.equal(
    simulateRules([
      rule({
        id: "allow-high",
        effect: "allow",
        priority: 100,
      }),
      rule({
        id: "block-low",
        effect: "block",
        priority: 1,
      }),
    ]),
    "ALLOW",
  );
});

test("policy rules: conditions limit rules to matching requests", () => {
  const productionOnly = rule({
    id: "block-production",
    effect: "block",
    conditions: {
      environment: "production",
    },
  });

  assert.equal(
    simulateRules([productionOnly]),
    "ALLOW",
  );

  assert.equal(
    simulateRules(
      [productionOnly],
      { environment: "production" },
    ),
    "BLOCK",
  );
});

test("policy rules: all condition entries must match request fields", () => {
  assert.equal(
    simulateRules(
      [
        rule({
          conditions: {
            environment: "production",
            agentId: "agent-b",
          },
        }),
      ],
      {
        environment: "production",
        agentId: "agent-a",
      },
    ),
    "ALLOW",
  );

  assert.equal(
    simulateRules([
      rule({
        conditions: {
          environment: "production",
          tier: 2,
        },
      }),
    ]),
    "ALLOW",
  );

  assert.equal(
    simulateRules(
      [
        rule({
          conditions: {
            payload: {
              tool: "shell",
              args: { command: "ls" },
            },
          },
        }),
      ],
      {
        payload: {
          args: { command: "ls" },
          tool: "shell",
        },
      },
    ),
    "BLOCK",
  );
});

test("policy rules: equal priorities keep the first listed rule", () => {
  assert.equal(
    simulateRules([
      rule({
        id: "first",
        effect: "allow",
        priority: 5,
      }),
      rule({
        id: "second",
        effect: "block",
        priority: 5,
      }),
    ]),
    "ALLOW",
  );
});

test("policy rules: wildcard actions compete on priority with exact actions", () => {
  assert.equal(
    simulateRules([
      rule({
        id: "wildcard-allow",
        effect: "allow",
        action: "*",
        priority: 10,
      }),
      rule({
        id: "exact-block",
        effect: "block",
        priority: 20,
      }),
    ]),
    "BLOCK",
  );

  assert.equal(
    simulateRules([
      rule({
        id: "wildcard-block",
        effect: "block",
        action: "*",
        priority: 20,
      }),
      rule({
        id: "exact-allow",
        effect: "allow",
        priority: 10,
      }),
    ]),
    "BLOCK",
  );
});

test("control policy resolver: honors rule priority and conditions", () => {
  const priorityResolution = resolvePolicy(
    [
      rule({
        id: "allow-low",
        effect: "allow",
        priority: 1,
      }),
      rule({
        id: "block-high",
        effect: "block",
        priority: 100,
      }),
    ],
    "allow",
    baseRequest(),
  );

  assert.equal(priorityResolution.matched, true);
  assert.equal(priorityResolution.effect, "block");

  const conditionalRule = rule({
    id: "block-production",
    effect: "block",
    conditions: {
      environment: "production",
    },
    priority: 100,
  });

  const developmentResolution = resolvePolicy(
    [conditionalRule],
    "allow",
    baseRequest(),
  );

  assert.equal(
    developmentResolution.matched,
    false,
  );
  assert.equal(
    developmentResolution.effect,
    "allow",
  );

  const productionResolution = resolvePolicy(
    [conditionalRule],
    "allow",
    baseRequest({
      environment: "production",
    }),
  );

  assert.equal(productionResolution.matched, true);
  assert.equal(productionResolution.effect, "block");
});
