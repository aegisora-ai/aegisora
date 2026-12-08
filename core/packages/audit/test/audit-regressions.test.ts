import assert from "node:assert/strict";

import { AuditLogger, type AuditDecision, type AuditEvent } from "../src";
import type { AuditInput } from "../src/logger/audit-logger";
import { MemoryAuditStore } from "../src/storage/memory-store";

async function main(): Promise<void> {
  const store = new MemoryAuditStore();
  const logger = new AuditLogger(store);

  const callerMetadata = {
    source: "gateway",
    nested: { tags: ["sensitive"] },
  };

  const forgedInput = {
    id: "forged-id",
    timestamp: new Date(0),
    injectedProperty: "must-not-persist",
    agentId: "agent-1",
    action: "tool.execute",
    decision: "BLOCK" as const,
    riskScore: 90,
    metadata: callerMetadata,
  };

  const recorded = await logger.record(forgedInput);
  assert.notEqual(recorded.id, "forged-id");
  assert.notEqual(recorded.timestamp.getTime(), 0);
  assert.equal("injectedProperty" in recorded, false);

  // 1. Mutating caller input metadata after record() must not alter stored record.
  callerMetadata.source = "tampered-by-caller";
  callerMetadata.nested.tags.push("forged-tag");

  // 2. Mutating the AuditEvent returned by record() must not alter stored record.
  recorded.decision = "ALLOW";
  recorded.riskScore = 0;
  recorded.timestamp.setTime(0);
  (
    recorded.metadata as {
      source: string;
      nested: { tags: string[] };
    }
  ).source = "tampered-on-returned-event";

  const listed = await logger.getEvents();
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.decision, "BLOCK");
  assert.equal(listed[0]?.riskScore, 90);
  assert.notEqual(listed[0]?.timestamp.getTime(), 0);
  assert.deepEqual(listed[0]?.metadata, {
    source: "gateway",
    nested: { tags: ["sensitive"] },
  });

  // 3. Mutating the returned array OR event objects from getEvents() / store.list() must not mutate internal store state.
  listed[0]!.decision = "ALLOW";
  (
    listed[0]!.metadata as {
      nested: { tags: string[] };
    }
  ).nested.tags.push("tampered-via-getEvents");
  listed.length = 0;

  const listedFromStore = await store.list();
  assert.equal(listedFromStore.length, 1);
  assert.equal(listedFromStore[0]?.decision, "BLOCK");
  assert.deepEqual(listedFromStore[0]?.metadata, {
    source: "gateway",
    nested: { tags: ["sensitive"] },
  });

  // 4. Direct MemoryAuditStore.save() also clones input events defensively.
  const directStore = new MemoryAuditStore();
  const rawEvent: AuditEvent = {
    id: "evt-direct-1",
    timestamp: new Date("2026-04-01T00:00:00.000Z"),
    agentId: "agent-direct",
    action: "provider.generate",
    decision: "ESCALATE",
    riskScore: 60,
    metadata: { nested: { count: 1 } },
  };
  await directStore.save(rawEvent);
  rawEvent.decision = "ALLOW";
  (rawEvent.metadata as { nested: { count: number } }).nested.count = 999;

  const directRead = await directStore.list();
  assert.equal(directRead[0]?.decision, "ESCALATE");
  assert.deepEqual(directRead[0]?.metadata, { nested: { count: 1 } });

  // 5. Runtime validation rejects malformed inputs and non-cloneable metadata.
  await assert.rejects(
    () =>
      logger.record({
        agentId: "   ",
        action: "tool.execute",
        decision: "ALLOW",
        riskScore: 10,
      }),
    /non-empty agentId/,
  );

  await assert.rejects(
    () =>
      logger.record({
        agentId: "agent-1",
        action: "",
        decision: "ALLOW",
        riskScore: 10,
      }),
    /non-empty action/,
  );

  await assert.rejects(
    () =>
      logger.record({
        agentId: "agent-1",
        action: "tool.execute",
        decision: "BYPASS" as unknown as AuditDecision,
        riskScore: 10,
      }),
    /Invalid audit decision: BYPASS/,
  );

  for (const badScore of [Number.NaN, Number.POSITIVE_INFINITY, -1, 101]) {
    await assert.rejects(
      () =>
        logger.record({
          agentId: "agent-1",
          action: "tool.execute",
          decision: "ALLOW",
          riskScore: badScore,
        }),
      /riskScore must be a finite number between 0 and 100/,
    );
  }

  await assert.rejects(
    () =>
      logger.record({
        agentId: "agent-1",
        action: "tool.execute",
        decision: "ALLOW",
        riskScore: 10,
        metadata: [] as unknown as Record<string, unknown>,
      }),
    /metadata must be a plain object/,
  );

  await assert.rejects(
    () =>
      logger.record({
        agentId: "agent-1",
        action: "tool.execute",
        decision: "ALLOW",
        riskScore: 10,
        metadata: { fn: () => "uncloneable" },
      } as AuditInput),
    /structured-cloneable/,
  );

  console.log("PASSED: audit-regressions.test.ts");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
