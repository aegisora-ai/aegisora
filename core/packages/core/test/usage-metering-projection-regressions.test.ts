import assert from "node:assert/strict";

import {
  EnterpriseUsageMetering,
  EnterpriseUsageProjection,
  type EnterpriseUsageEvent,
} from "../src/enterprise/usage";

function makeEvent(
  overrides: Partial<EnterpriseUsageEvent> = {},
): EnterpriseUsageEvent {
  const usage = overrides.usage ?? {
    promptTokens: 100,
    completionTokens: 25,
    totalTokens: 125,
  };

  return Object.freeze({
    eventId: "evt-001",
    workspaceId: "workspace-a",
    traceId: "trace-001",
    decisionId: "decision-001",
    executionId: "execution-001",
    evidenceId: "evidence-001",
    agentId: "agent-001",
    providerId: "openai",
    modelId: "gpt-4.1-mini",
    eventType: "provider.execution",
    outcome: "executed",
    createdAt: "2026-01-10T10:00:00.000Z",
    metadata: Object.freeze({}),
    ...overrides,
    usage: Object.freeze({ ...usage }),
  });
}

function testSeparatorCollisionsInGroupKeys(): void {
  const window = {
    startAt: "2026-01-10T00:00:00.000Z",
    endAt: "2026-01-11T00:00:00.000Z",
  };

  const eventA = makeEvent({
    eventId: "evt-sep-1",
    providerId: "p::1",
    modelId: "m",
    agentId: "a",
    usage: {
      promptTokens: 10,
      completionTokens: 5,
      totalTokens: 15,
    },
  });

  const eventB = makeEvent({
    eventId: "evt-sep-2",
    providerId: "p",
    modelId: "1::m",
    agentId: "a",
    usage: {
      promptTokens: 20,
      completionTokens: 10,
      totalTokens: 30,
    },
  });

  const eventC = makeEvent({
    eventId: "evt-sep-3",
    providerId: "p",
    modelId: "m::1",
    agentId: "a",
    usage: {
      promptTokens: 40,
      completionTokens: 20,
      totalTokens: 60,
    },
  });

  const eventD = makeEvent({
    eventId: "evt-sep-4",
    providerId: "p",
    modelId: "m",
    agentId: "1::a",
    usage: {
      promptTokens: 80,
      completionTokens: 40,
      totalTokens: 120,
    },
  });

  const metering = new EnterpriseUsageMetering();
  const metered = metering.aggregateForWorkspace(
    "workspace-a",
    window,
    [eventA, eventB, eventC, eventD],
  );

  assert.equal(metered.length, 4);
  assert.equal(
    metered.find(
      (g) =>
        g.providerId === "p::1" &&
        g.modelId === "m" &&
        g.agentId === "a",
    )?.totalTokens,
    15,
  );
  assert.equal(
    metered.find(
      (g) =>
        g.providerId === "p" &&
        g.modelId === "1::m" &&
        g.agentId === "a",
    )?.totalTokens,
    30,
  );
  assert.equal(
    metered.find(
      (g) =>
        g.providerId === "p" &&
        g.modelId === "m::1" &&
        g.agentId === "a",
    )?.totalTokens,
    60,
  );
  assert.equal(
    metered.find(
      (g) =>
        g.providerId === "p" &&
        g.modelId === "m" &&
        g.agentId === "1::a",
    )?.totalTokens,
    120,
  );

  const projection = new EnterpriseUsageProjection();
  for (const event of [eventA, eventB, eventC, eventD]) {
    const res = projection.apply("workspace-a", window, event);
    assert.equal(res.status, "applied");
  }

  const snapshot = projection.snapshotForWorkspace("workspace-a", window);
  assert.equal(snapshot.length, 4);
  assert.equal(
    snapshot.find(
      (g) =>
        g.providerId === "p::1" &&
        g.modelId === "m" &&
        g.agentId === "a",
    )?.totalTokens,
    15,
  );
  assert.equal(
    snapshot.find(
      (g) =>
        g.providerId === "p" &&
        g.modelId === "1::m" &&
        g.agentId === "a",
    )?.totalTokens,
    30,
  );
}

function testNormalizedProjectionWindowAndCreatedAtFingerprint(): void {
  const windowShortIso = {
    startAt: "2026-01-10T00:00:00Z",
    endAt: "2026-01-11T00:00:00Z",
  };
  const windowMillisIso = {
    startAt: "2026-01-10T00:00:00.000Z",
    endAt: "2026-01-11T00:00:00.000Z",
  };
  const windowOffsetIso = {
    startAt: "2026-01-10T02:00:00+02:00",
    endAt: "2026-01-11T02:00:00+02:00",
  };

  const eventShortTs = makeEvent({
    eventId: "evt-iso-1",
    createdAt: "2026-01-10T10:00:00Z",
  });
  const eventMillisTs = makeEvent({
    eventId: "evt-iso-1",
    createdAt: "2026-01-10T10:00:00.000Z",
  });
  const eventOffsetTs = makeEvent({
    eventId: "evt-iso-1",
    createdAt: "2026-01-10T12:00:00+02:00",
  });

  const projection = new EnterpriseUsageProjection();
  const applied = projection.apply(
    "workspace-a",
    windowShortIso,
    eventShortTs,
  );
  assert.equal(applied.status, "applied");
  assert.equal(applied.aggregate?.windowStart, windowShortIso.startAt);
  assert.equal(applied.aggregate?.windowEnd, windowShortIso.endAt);

  // Equivalent window + equivalent createdAt ISO representation must be deduplicated
  const duplicateMillis = projection.apply(
    "workspace-a",
    windowMillisIso,
    eventMillisTs,
  );
  assert.equal(duplicateMillis.status, "duplicate");
  assert.equal(duplicateMillis.aggregate?.eventCount, 1);
  assert.equal(duplicateMillis.aggregate?.windowStart, windowMillisIso.startAt);
  assert.equal(duplicateMillis.aggregate?.windowEnd, windowMillisIso.endAt);

  const duplicateOffset = projection.apply(
    "workspace-a",
    windowOffsetIso,
    eventOffsetTs,
  );
  assert.equal(duplicateOffset.status, "duplicate");
  assert.equal(duplicateOffset.aggregate?.eventCount, 1);

  assert.equal(
    projection.getProjectedEventCount("workspace-a", windowMillisIso),
    1,
  );

  const snapshotMillis = projection.snapshotForWorkspace(
    "workspace-a",
    windowMillisIso,
  );
  assert.equal(snapshotMillis.length, 1);
  assert.equal(snapshotMillis[0]?.totalTokens, 125);
  assert.equal(snapshotMillis[0]?.windowStart, windowMillisIso.startAt);
  assert.equal(snapshotMillis[0]?.windowEnd, windowMillisIso.endAt);

  const metering = new EnterpriseUsageMetering();
  const meteredMillis = metering.aggregateForWorkspace(
    "workspace-a",
    windowMillisIso,
    [eventShortTs, eventMillisTs, eventOffsetTs],
  );
  assert.deepEqual(snapshotMillis, meteredMillis);

  // Different createdAt instant with same eventId must still reject as duplicate conflict
  const conflictingTs = makeEvent({
    eventId: "evt-iso-1",
    createdAt: "2026-01-10T10:00:01.000Z",
  });
  assert.throws(
    () => projection.apply("workspace-a", windowMillisIso, conflictingTs),
    /\[PROJECTION:DUPLICATE\]/,
  );
}

function testMeteringInvalidCreatedAtAndConflictingDuplicates(): void {
  const window = {
    startAt: "2026-01-10T00:00:00.000Z",
    endAt: "2026-01-11T00:00:00.000Z",
  };
  const metering = new EnterpriseUsageMetering();

  const invalidCreatedAt = makeEvent({
    eventId: "evt-bad-ts",
    createdAt: "not-an-iso-timestamp",
  });

  assert.throws(
    () =>
      metering.aggregateForWorkspace("workspace-a", window, [
        invalidCreatedAt,
      ]),
    /\[METERING:INVALID\]/,
  );

  assert.throws(
    () =>
      metering.summarizeWorkspace("workspace-a", window, [
        invalidCreatedAt,
      ]),
    /\[METERING:INVALID\]/,
  );

  const base = makeEvent({
    eventId: "evt-dup-1",
    createdAt: "2026-01-10T10:00:00Z",
    metadata: Object.freeze({ attempt: 1 }),
  });

  // Malformed replay with existing eventId must still throw [METERING:INVALID]
  assert.throws(
    () =>
      metering.aggregateForWorkspace("workspace-a", window, [
        base,
        makeEvent({
          eventId: "evt-dup-1",
          createdAt: "invalid-date",
        }),
      ]),
    /\[METERING:INVALID\]/,
  );

  // Exact idempotent replay (including equivalent ISO timestamp and non-canonical metadata)
  const exactReplay = makeEvent({
    eventId: "evt-dup-1",
    createdAt: "2026-01-10T10:00:00.000Z",
    metadata: Object.freeze({ attempt: 2 }),
  });

  const deduplicated = metering.aggregateForWorkspace(
    "workspace-a",
    window,
    [base, exactReplay],
  );
  assert.equal(deduplicated.length, 1);
  assert.equal(deduplicated[0]?.eventCount, 1);
  assert.equal(deduplicated[0]?.totalTokens, 125);

  // Conflicting token counts on duplicate eventId must throw [METERING:DUPLICATE]
  const conflictingTokens = makeEvent({
    eventId: "evt-dup-1",
    usage: {
      promptTokens: 200,
      completionTokens: 50,
      totalTokens: 250,
    },
  });

  assert.throws(
    () =>
      metering.aggregateForWorkspace("workspace-a", window, [
        base,
        conflictingTokens,
      ]),
    /\[METERING:DUPLICATE\]/,
  );

  assert.throws(
    () =>
      metering.summarizeWorkspace("workspace-a", window, [
        base,
        conflictingTokens,
      ]),
    /\[METERING:DUPLICATE\]/,
  );

  // Conflicting canonical identity fields on duplicate eventId must throw [METERING:DUPLICATE]
  const conflictingIdentity = makeEvent({
    eventId: "evt-dup-1",
    modelId: "gpt-4o",
  });

  assert.throws(
    () =>
      metering.aggregateForWorkspace("workspace-a", window, [
        base,
        conflictingIdentity,
      ]),
    /\[METERING:DUPLICATE\]/,
  );

  // Conflicting timestamp even outside the window must throw [METERING:DUPLICATE]
  const conflictingOutsideWindow = makeEvent({
    eventId: "evt-dup-1",
    createdAt: "2026-01-12T00:00:00.000Z",
  });

  assert.throws(
    () =>
      metering.aggregateForWorkspace("workspace-a", window, [
        base,
        conflictingOutsideWindow,
      ]),
    /\[METERING:DUPLICATE\]/,
  );
}

testSeparatorCollisionsInGroupKeys();
testNormalizedProjectionWindowAndCreatedAtFingerprint();
testMeteringInvalidCreatedAtAndConflictingDuplicates();

console.log("usage-metering-projection-regressions.test.ts passed");
