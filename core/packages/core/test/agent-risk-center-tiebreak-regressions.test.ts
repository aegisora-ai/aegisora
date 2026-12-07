import assert from "node:assert/strict";
import test from "node:test";

import {
  AgentRiskCenter,
} from "../src/enterprise/risk-center";

import {
  InMemoryAgentRegistry,
} from "../src/enterprise/agents";

import {
  RiskAssessmentRegistry,
} from "../src/enterprise/risk";

import type {
  AgentId,
  RegisteredAgent,
} from "../src/enterprise/agents";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

import type {
  RiskAssessment,
  RiskEngine,
  RiskRequest,
} from "../src/enterprise/risk";

const ws = (
  value: string,
): WorkspaceId =>
  value as WorkspaceId;

const aid = (
  value: string,
): AgentId =>
  value as AgentId;

function agent(
  workspaceId: string,
  id: string,
): RegisteredAgent {
  const now = "2026-09-13T10:00:00.000Z";

  return {
    id: aid(id),
    workspaceId: ws(workspaceId),
    metadata: {
      name: id,
      environment: "production",
      owner: {
        userId: `${id}-owner`,
      },
      tags: [
        "risk-tiebreak-test",
      ],
    },
    status: "active",
    declaredTools: [
      "database.read",
    ],
    declaredProviders: [
      "test-provider",
    ],
    createdAt: now,
    updatedAt: now,
  };
}

function assessment(
  workspaceId: string,
  agentId: string,
  id: string,
  evaluatedAt: string,
  score: number,
  level: RiskAssessment["level"],
  recommendedDecision:
    RiskAssessment["recommendedDecision"],
  action: string,
  signalType:
    RiskAssessment["signals"][number]["type"],
): RiskAssessment {
  return {
    id: id as RiskAssessment["id"],
    workspaceId: ws(workspaceId),
    agentId,
    action,
    score,
    level,
    recommendedDecision,
    signals: [
      {
        id: `signal:${id}` as RiskAssessment["signals"][number]["id"],
        type: signalType,
        severity: level,
        score,
        confidence: 0.95,
        reason: `${signalType} detected`,
        metadata: {
          source: "tiebreak-regression-test",
        },
      },
    ],
    evaluatedAt,
  };
}

class SequentialFixtureRiskEngine
  implements RiskEngine {

  private cursor = 0;

  constructor(
    private readonly results:
      readonly RiskAssessment[],
  ) {}

  assess(
    _request: RiskRequest,
  ): RiskAssessment {
    const next =
      this.results[this.cursor];

    assert.ok(
      next,
      `No fixture assessment at cursor ${this.cursor}`,
    );

    this.cursor += 1;

    return next;
  }
}

function buildCenter(
  agents: readonly RegisteredAgent[],
  assessments: readonly RiskAssessment[],
): AgentRiskCenter {
  const agentRegistry =
    new InMemoryAgentRegistry();

  for (const item of agents) {
    agentRegistry.register({
      id: item.id,
      workspaceId: item.workspaceId,
      metadata: item.metadata,
      declaredTools: item.declaredTools,
      declaredProviders: item.declaredProviders,
      createdAt: item.createdAt,
    });
  }

  const riskRegistry =
    new RiskAssessmentRegistry(
      new SequentialFixtureRiskEngine(
        assessments,
      ),
    );

  for (const item of assessments) {
    riskRegistry.assess({
      workspaceId: item.workspaceId,
      agentId: item.agentId,
      action: item.action,
    });
  }

  return new AgentRiskCenter(
    agentRegistry,
    riskRegistry,
  );
}

test("same-millisecond assessments pick last-inserted assessment for both latestAssessment and trend", () => {
  const sameTimestamp =
    "2026-09-13T09:00:00.000Z";

  const center =
    buildCenter(
      [
        agent("workspace-a", "agent-a"),
      ],
      [
        assessment(
          "workspace-a",
          "agent-a",
          "allow-first",
          sameTimestamp,
          15,
          "low",
          "ALLOW",
          "file.read",
          "suspicious_network",
        ),
        assessment(
          "workspace-a",
          "agent-a",
          "block-second",
          sameTimestamp,
          90,
          "critical",
          "BLOCK",
          "database.drop",
          "destructive_action",
        ),
      ],
    );

  const posture =
    center.get(
      ws("workspace-a"),
      aid("agent-a"),
      {
        now: "2026-09-13T09:05:00.000Z",
      },
    );

  assert.ok(posture);
  assert.equal(
    posture.latestAssessment?.id,
    "block-second",
  );
  assert.equal(
    posture.score,
    90,
  );
  assert.equal(
    posture.level,
    "critical",
  );
  assert.equal(
    posture.recommendedDecision,
    "BLOCK",
  );
  assert.equal(
    posture.trend,
    "up",
  );

  const summary =
    center.summarize(
      ws("workspace-a"),
      {
        now: "2026-09-13T09:05:00.000Z",
      },
    );

  assert.equal(summary.allow, 0);
  assert.equal(summary.block, 1);
  assert.equal(summary.low, 0);
  assert.equal(summary.critical, 1);
  assert.equal(summary.averageScore, 90);
  assert.equal(summary.maxScore, 90);
  assert.deepEqual(
    summary.topSignals,
    [
      {
        type: "destructive_action",
        count: 1,
      },
    ],
  );
});

test("breaks ties across 3+ equivalent ISO timestamps using original insertion index", () => {
  const center =
    buildCenter(
      [
        agent("workspace-a", "agent-a"),
      ],
      [
        assessment(
          "workspace-a",
          "agent-a",
          "first-utc",
          "2026-09-13T09:00:00.000Z",
          20,
          "low",
          "ALLOW",
          "tool.call",
          "suspicious_network",
        ),
        assessment(
          "workspace-a",
          "agent-a",
          "second-offset",
          "2026-09-13T11:00:00.000+02:00",
          95,
          "critical",
          "BLOCK",
          "tool.call",
          "destructive_action",
        ),
        assessment(
          "workspace-a",
          "agent-a",
          "third-no-ms",
          "2026-09-13T09:00:00Z",
          45,
          "medium",
          "ESCALATE",
          "tool.call",
          "sensitive_data",
        ),
      ],
    );

  const posture =
    center.get(
      ws("workspace-a"),
      aid("agent-a"),
      {
        now: "2026-09-13T09:10:00.000Z",
      },
    );

  assert.ok(posture);
  assert.equal(
    posture.latestAssessment?.id,
    "third-no-ms",
  );
  assert.equal(
    posture.score,
    45,
  );
  assert.equal(
    posture.recommendedDecision,
    "ESCALATE",
  );
  assert.equal(
    posture.trend,
    "down",
  );
});

test("chronological timestamp order takes precedence before insertion-index tie-breaking", () => {
  const center =
    buildCenter(
      [
        agent("workspace-a", "agent-a"),
      ],
      [
        assessment(
          "workspace-a",
          "agent-a",
          "later-ts-inserted-first",
          "2026-09-13T09:05:00.000Z",
          85,
          "critical",
          "BLOCK",
          "database.drop",
          "destructive_action",
        ),
        assessment(
          "workspace-a",
          "agent-a",
          "earlier-ts-inserted-second",
          "2026-09-13T09:00:00.000Z",
          10,
          "low",
          "ALLOW",
          "file.read",
          "suspicious_network",
        ),
        assessment(
          "workspace-a",
          "agent-a",
          "later-ts-inserted-third",
          "2026-09-13T09:05:00.000Z",
          40,
          "medium",
          "ESCALATE",
          "api.call",
          "sensitive_data",
        ),
      ],
    );

  const posture =
    center.get(
      ws("workspace-a"),
      aid("agent-a"),
      {
        now: "2026-09-13T09:10:00.000Z",
      },
    );

  assert.ok(posture);
  assert.equal(
    posture.latestAssessment?.id,
    "later-ts-inserted-third",
  );
  assert.equal(
    posture.score,
    40,
  );
  assert.equal(
    posture.trend,
    "down",
  );
});

test("rejects invalid evaluatedAt timestamps during multi-assessment ordering", () => {
  const centerWithTrailingInvalid =
    buildCenter(
      [
        agent("workspace-a", "agent-a"),
      ],
      [
        assessment(
          "workspace-a",
          "agent-a",
          "valid-first",
          "2026-09-13T09:00:00.000Z",
          25,
          "low",
          "ALLOW",
          "file.read",
          "suspicious_network",
        ),
        assessment(
          "workspace-a",
          "agent-a",
          "invalid-second",
          "not-an-iso-timestamp",
          90,
          "critical",
          "BLOCK",
          "database.drop",
          "destructive_action",
        ),
      ],
    );

  assert.throws(
    () =>
      centerWithTrailingInvalid.get(
        ws("workspace-a"),
        aid("agent-a"),
        {
          now: "2026-09-13T09:10:00.000Z",
        },
      ),
    /evaluatedAt must be a valid ISO timestamp\./,
  );

  assert.throws(
    () =>
      centerWithTrailingInvalid.list(
        ws("workspace-a"),
        {
          now: "2026-09-13T09:10:00.000Z",
        },
      ),
    /evaluatedAt must be a valid ISO timestamp\./,
  );

  assert.throws(
    () =>
      centerWithTrailingInvalid.summarize(
        ws("workspace-a"),
        {
          now: "2026-09-13T09:10:00.000Z",
        },
      ),
    /evaluatedAt must be a valid ISO timestamp\./,
  );

  const centerWithMiddleInvalid =
    buildCenter(
      [
        agent("workspace-a", "agent-a"),
      ],
      [
        assessment(
          "workspace-a",
          "agent-a",
          "valid-early",
          "2026-09-13T08:00:00.000Z",
          20,
          "low",
          "ALLOW",
          "file.read",
          "suspicious_network",
        ),
        assessment(
          "workspace-a",
          "agent-a",
          "invalid-middle",
          "",
          50,
          "medium",
          "ESCALATE",
          "api.call",
          "sensitive_data",
        ),
        assessment(
          "workspace-a",
          "agent-a",
          "valid-late",
          "2026-09-13T09:00:00.000Z",
          85,
          "critical",
          "BLOCK",
          "database.drop",
          "destructive_action",
        ),
      ],
    );

  assert.throws(
    () =>
      centerWithMiddleInvalid.get(
        ws("workspace-a"),
        aid("agent-a"),
        {
          now: "2026-09-13T09:10:00.000Z",
        },
      ),
    /evaluatedAt must be a valid ISO timestamp\./,
  );
});
