import assert from "node:assert/strict";
import test from "node:test";

import {
  AgentRiskCenter,
} from "../src/enterprise/risk-center";

import {
  InMemoryAgentRegistry,
} from "../src/enterprise/agents";

import {
  DeterministicDetectionEngine,
  DeterministicRiskEngine,
  RiskAssessmentRegistry,
} from "../src/enterprise/risk";

import type {
  AgentId,
} from "../src/enterprise/agents";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

const workspaceId =
  "workspace-a" as WorkspaceId;

const agentId =
  "agent-a" as AgentId;

function freezeClock(
  t: test.TestContext,
): void {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse(
      "2026-09-13T10:00:00.000Z",
    ),
  });
}

function createRegistry(): RiskAssessmentRegistry {
  return new RiskAssessmentRegistry(
    new DeterministicRiskEngine(
      new DeterministicDetectionEngine(),
    ),
  );
}

function assess(
  registry: RiskAssessmentRegistry,
  action: string,
) {
  return registry.assess({
    workspaceId,
    agentId,
    action,
    declaredTool: true,
  });
}

test("same-millisecond assessments for one agent get distinct IDs", (t) => {
  freezeClock(t);

  const registry =
    createRegistry();

  const ids =
    Array.from(
      { length: 50 },
      () =>
        assess(
          registry,
          "read.customer.profile",
        ).id,
    );

  assert.equal(
    new Set(ids).size,
    50,
  );
  assert.equal(
    registry.list(workspaceId).length,
    50,
  );
});

test("a later same-millisecond ALLOW does not overwrite an ESCALATE", (t) => {
  freezeClock(t);

  const registry =
    createRegistry();

  const escalated =
    assess(
      registry,
      "drop table",
    );

  const allowed =
    assess(
      registry,
      "read.customer.profile",
    );

  assert.equal(
    escalated.recommendedDecision,
    "ESCALATE",
  );
  assert.equal(
    allowed.recommendedDecision,
    "ALLOW",
  );

  assert.equal(
    registry.get(
      workspaceId,
      escalated.id,
    ),
    escalated,
  );
  assert.equal(
    registry.get(
      workspaceId,
      allowed.id,
    ),
    allowed,
  );
  assert.deepEqual(
    registry.list(workspaceId),
    [
      escalated,
      allowed,
    ],
  );
});

test("agent risk center counts every same-millisecond assessment", (t) => {
  freezeClock(t);

  const agentRegistry =
    new InMemoryAgentRegistry();

  agentRegistry.register({
    id: agentId,
    workspaceId,
    metadata: {
      name: "agent-a",
      environment: "development",
      owner: {
        userId: "agent-a-owner",
      },
      tags: [],
    },
    declaredTools: [],
    declaredProviders: [],
    createdAt: new Date().toISOString(),
  });

  const registry =
    createRegistry();

  assess(
    registry,
    "drop table",
  );
  assess(
    registry,
    "read.customer.profile",
  );

  const posture =
    new AgentRiskCenter(
      agentRegistry,
      registry,
    ).get(
      workspaceId,
      agentId,
    );

  assert.ok(posture);
  assert.equal(
    posture.assessmentCount,
    2,
  );
  assert.equal(
    posture.trend,
    "down",
  );
});
