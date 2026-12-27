import assert from "node:assert/strict";
import test from "node:test";

import {
  AgentFleetEngine,
  InMemoryAgentRegistry,
  agentId,
} from "../src/enterprise/agents";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

import type {
  AgentEnvironment,
} from "../src/enterprise/agents";

const workspace =
  "workspace-1" as WorkspaceId;

function registerAgent(
  registry: InMemoryAgentRegistry,
  id: string,
  environment: AgentEnvironment = "production",
): void {
  registry.register({
    id: agentId(id),
    workspaceId: workspace,
    metadata: {
      name: id,
      environment,
      owner: { userId: "user-1" },
      tags: [],
    },
  });
}

function heartbeat(
  registry: InMemoryAgentRegistry,
  id: string,
  observedAt: string,
) {
  return registry.heartbeat({
    agentId: agentId(id),
    workspaceId: workspace,
    observedAt,
  });
}

test("agent heartbeat rejects invalid observedAt without updating liveness", () => {
  const registry = new InMemoryAgentRegistry();
  registerAgent(registry, "a");

  for (const invalid of [
    "garbage",
    "",
    "not-a-date",
  ]) {
    assert.throws(
      () => heartbeat(registry, "a", invalid),
      /observedAt must be a valid ISO timestamp/,
    );
  }

  assert.equal(
    registry.getById(
      workspace,
      agentId("a"),
    )?.lastSeenAt,
    undefined,
  );

  heartbeat(
    registry,
    "a",
    "2026-12-25T11:59:30.000Z",
  );

  assert.throws(
    () => heartbeat(registry, "a", "garbage"),
    /observedAt must be a valid ISO timestamp/,
  );

  assert.equal(
    registry.getById(
      workspace,
      agentId("a"),
    )?.lastSeenAt,
    "2026-12-25T11:59:30.000Z",
  );

  const summary = new AgentFleetEngine(
    registry,
  ).summarize(workspace, {
    now: "2026-12-25T12:00:00.000Z",
  });

  assert.equal(summary.stale, 0);
  assert.equal(summary.healthy, 1);
});

test("agent heartbeat ignores an older observedAt", () => {
  const registry = new InMemoryAgentRegistry();
  registerAgent(registry, "a");

  const fresh = heartbeat(
    registry,
    "a",
    "2026-12-25T11:59:30.000Z",
  );

  const late = heartbeat(
    registry,
    "a",
    "2026-12-25T11:50:00.000Z",
  );

  assert.equal(
    late.lastSeenAt,
    "2026-12-25T11:59:30.000Z",
  );
  assert.equal(
    late.updatedAt,
    "2026-12-25T11:59:30.000Z",
  );
  assert.deepEqual(late, fresh);
  assert.equal(
    registry.getById(
      workspace,
      agentId("a"),
    )?.lastSeenAt,
    "2026-12-25T11:59:30.000Z",
  );

  const summary = new AgentFleetEngine(
    registry,
  ).summarize(workspace, {
    now: "2026-12-25T12:00:00.000Z",
  });

  assert.equal(summary.stale, 0);
  assert.equal(summary.healthy, 1);
});

test("agent heartbeat accepts equal or newer observedAt", () => {
  const registry = new InMemoryAgentRegistry();
  registerAgent(registry, "a");

  const first = heartbeat(
    registry,
    "a",
    "2026-12-25T11:50:00.000Z",
  );
  const equal = heartbeat(
    registry,
    "a",
    "2026-12-25T11:50:00.000Z",
  );

  assert.equal(equal.lastSeenAt, first.lastSeenAt);

  const newer = heartbeat(
    registry,
    "a",
    "2026-12-25T11:59:30.000Z",
  );

  assert.equal(
    newer.lastSeenAt,
    "2026-12-25T11:59:30.000Z",
  );
  assert.equal(
    newer.updatedAt,
    "2026-12-25T11:59:30.000Z",
  );
});
