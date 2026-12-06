import assert from "node:assert/strict";
import test from "node:test";

import { AuditLogger } from "../src";
import { MemoryAuditStore } from "../src/storage/memory-store";

import type { AuditDecision } from "../src";

const DECISIONS: AuditDecision[] = ["ALLOW", "BLOCK", "ESCALATE"];

for (const decision of DECISIONS) {
  test(`AuditLogger records a ${decision} decision`, async () => {
    const logger = new AuditLogger();

    const recorded = await logger.record({
      agentId: "agent-1",
      action: "tool.execute",
      decision,
      riskScore: 42,
      metadata: { source: "audit-logger-test" },
    });

    assert.equal(recorded.agentId, "agent-1");
    assert.equal(recorded.action, "tool.execute");
    assert.equal(recorded.decision, decision);
    assert.equal(recorded.riskScore, 42);
    assert.deepEqual(recorded.metadata, {
      source: "audit-logger-test",
    });
    assert.ok(recorded.id.length > 0);
    assert.ok(recorded.timestamp instanceof Date);

    const events = await logger.getEvents();
    assert.equal(events.length, 1);
    assert.deepEqual(events[0], recorded);
  });
}

test("AuditLogger generates a fresh identity and timestamp for every event", async () => {
  const logger = new AuditLogger();

  const first = await logger.record({
    agentId: "agent-1",
    action: "tool.execute",
    decision: "ALLOW",
    riskScore: 1,
  });

  const second = await logger.record({
    agentId: "agent-1",
    action: "tool.execute",
    decision: "ALLOW",
    riskScore: 1,
  });

  assert.notEqual(first.id, second.id);
  assert.ok(first.timestamp instanceof Date);
  assert.ok(second.timestamp instanceof Date);
  assert.ok(second.timestamp.getTime() >= first.timestamp.getTime());
});

test("AuditLogger writes through the configured store", async () => {
  const store = new MemoryAuditStore();
  const logger = new AuditLogger(store);

  const event = await logger.record({
    agentId: "agent-2",
    action: "provider.generate",
    decision: "BLOCK",
    riskScore: 100,
  });

  assert.deepEqual(await store.list(), [event]);
});

test("AuditLogger returns a copy of the event list", async () => {
  const logger = new AuditLogger();

  await logger.record({
    agentId: "agent-3",
    action: "tool.execute",
    decision: "ESCALATE",
    riskScore: 75,
  });

  const firstRead = await logger.getEvents();
  firstRead.length = 0;

  const secondRead = await logger.getEvents();
  assert.equal(secondRead.length, 1);
  assert.equal(secondRead[0]?.decision, "ESCALATE");
});
