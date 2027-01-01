import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import {
  EnterpriseAlertEngine,
  type EnterpriseAlertEvent,
} from "../src/enterprise/alerts";

const WINDOW_MS = 1_000;
const START = Date.parse("2026-01-01T00:00:00.000Z");

function makeEngine(): EnterpriseAlertEngine {
  const engine = new EnterpriseAlertEngine();
  engine.createRule({
    ruleId: "rule-expiry",
    workspaceId: "workspace-a",
    name: "Expiry Rule",
    description: "Regression coverage for dedupe entry expiry",
    source: "risk",
    severity: "HIGH",
    dedupeWindowMs: WINDOW_MS,
  });
  return engine;
}

function alerts(
  engine: EnterpriseAlertEngine,
  traceId: string,
  atMs: number,
  overrides: Partial<EnterpriseAlertEvent> = {},
): number {
  return engine.evaluate({
    workspaceId: "workspace-a",
    source: "risk",
    traceId,
    occurredAt: new Date(atMs),
    ...overrides,
  }).length;
}

function entryCount(engine: EnterpriseAlertEngine): number {
  const { dedupe } = engine as unknown as {
    dedupe: Map<string, { seen: Map<string, unknown> }>;
  };
  return [...dedupe.values()].reduce((total, state) => total + state.seen.size, 0);
}

function mockUptime(t: TestContext): (ms: number) => void {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  return (ms) => {
    uptime += ms;
  };
}

test("expired dedupe entries are removed", (t) => {
  const advance = mockUptime(t);
  const engine = makeEngine();

  for (let i = 0; i < 1_000; i++) {
    assert.equal(alerts(engine, `trace-${i}`, START + i * WINDOW_MS), 1);
    advance(WINDOW_MS);
  }

  assert.equal(entryCount(engine), 2);
});

test("late and out-of-order events stay deduplicated for two windows", (t) => {
  const advance = mockUptime(t);
  const engine = makeEngine();

  assert.equal(alerts(engine, "trace-late", START), 1);
  // Event time far ahead of, and far behind, the first event.
  assert.equal(alerts(engine, "trace-future", START + 365 * 86_400_000), 1);
  assert.equal(alerts(engine, "trace-old", START - 3_600_000), 1);

  advance(2 * WINDOW_MS - 1);
  assert.equal(alerts(engine, "trace-late", START), 0);
  assert.equal(alerts(engine, "trace-old", START - 3_600_000), 0);

  // The next sweep is due one window after the last one.
  advance(WINDOW_MS);
  assert.equal(alerts(engine, "trace-late", START), 1);
});

test("a key that alerted again is kept from its latest alert", (t) => {
  const advance = mockUptime(t);
  const engine = makeEngine();

  assert.equal(alerts(engine, "trace-repeat", START), 1);
  assert.equal(alerts(engine, "trace-once", START), 1);

  advance(WINDOW_MS);
  assert.equal(alerts(engine, "trace-repeat", START + WINDOW_MS), 1);

  // trace-once has now expired; trace-repeat was stored again and has not.
  advance(WINDOW_MS);
  assert.equal(alerts(engine, "trace-repeat", START + WINDOW_MS), 0);
  assert.equal(entryCount(engine), 1);
});

test("a short-window rule does not expire a long-window rule's entries", (t) => {
  const advance = mockUptime(t);
  const engine = makeEngine();
  engine.createRule({
    ruleId: "rule-long",
    workspaceId: "workspace-a",
    name: "Long Rule",
    description: "Second rule with a longer window",
    source: "risk",
    severity: "HIGH",
    dedupeWindowMs: 100 * WINDOW_MS,
  });

  assert.equal(alerts(engine, "trace-both", START), 2);
  advance(5 * WINDOW_MS);
  // Only the short-window rule has forgotten the key.
  assert.equal(alerts(engine, "trace-both", START), 1);
});

test("an idle rule's entries are removed by events for other rules", (t) => {
  const advance = mockUptime(t);
  const engine = makeEngine();

  assert.equal(alerts(engine, "trace-idle", START), 1);
  advance(2 * WINDOW_MS);
  // No rule matches this event, but it still runs the cleanup.
  assert.equal(
    alerts(engine, "trace-other", START, { workspaceId: "workspace-b" }),
    0,
  );

  assert.equal(entryCount(engine), 0);
});
