import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import {
  AgentRepository,
  DecisionRepository,
  FileStore,
  MemoryStore,
  isAgentStorageRecord,
  isDecisionStorageRecord,
  type AgentStorageRecord,
  type DecisionStorageRecord,
  type StorageAdapter,
  type StorageRecord,
} from "../src";

async function testMemoryStoreFindRequiresQueriedFields(): Promise<void> {
  const store = new MemoryStore();
  const agentOnly = {
    id: "rec-agent-1",
    agentId: "agent-1",
    createdAt: new Date(),
    updatedAt: new Date(),
  } as StorageRecord;

  await store.save(agentOnly);

  assert.equal(await store.find({ requestId: "req-missing" }), null);
  assert.deepEqual(await store.find({ agentId: "agent-1" }), agentOnly);
  assert.equal(await store.find({ agentId: "agent-2" }), null);

  const withoutAgent = {
    id: "rec-req-1",
    requestId: "req-1",
    createdAt: new Date(),
    updatedAt: new Date(),
  } as StorageRecord;

  await store.save(withoutAgent);
  assert.equal(await store.find({ agentId: "agent-missing" }), null);
  assert.deepEqual(await store.find({ requestId: "req-1" }), withoutAgent);
}

async function verifyRecordsOnlyChangeThroughSave(storage: StorageAdapter): Promise<void> {
  const agents = new AgentRepository(storage);
  const now = new Date();
  const agent: AgentStorageRecord = {
    id: "rec-1",
    agentId: "agent-1",
    name: "original",
    metadata: { nested: { env: "prod" } },
    createdAt: now,
    updatedAt: now,
  };
  const expected = structuredClone(agent);

  // The object passed to save(), on both the insert and the update path.
  await agents.create(agent);
  agent.name = "changed after create";
  assert.deepEqual(await agents.get("agent-1"), expected);

  const update = structuredClone(expected);
  await storage.save(update);
  (update.metadata!.nested as { env: string }).env = "changed after save";
  assert.deepEqual(await agents.get("agent-1"), expected);

  // Objects returned by find() and list().
  const found = await storage.find<AgentStorageRecord>({ id: "rec-1" });
  found!.agentId = "";
  found!.createdAt.setTime(0);
  assert.deepEqual(await agents.list(), [expected]);

  const [listed] = await storage.list<AgentStorageRecord>();
  (listed!.metadata!.nested as { env: string }).env = "changed after list";
  assert.deepEqual(await agents.get("agent-1"), expected);
}

async function testRecordsOnlyChangeThroughSave(): Promise<void> {
  await verifyRecordsOnlyChangeThroughSave(new MemoryStore());

  const dir = await mkdtemp(join(tmpdir(), "aegisora-storage-isolation-"));
  try {
    await verifyRecordsOnlyChangeThroughSave(
      new FileStore(join(dir, "records.json")),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function testFileStoreFindAndConcurrentWrites(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "aegisora-storage-test-"));
  try {
    const store = new FileStore(join(dir, "records.json"));

    const agentOnly = {
      id: "rec-agent-1",
      agentId: "agent-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as StorageRecord;

    await store.save(agentOnly);
    assert.equal(await store.find({ requestId: "req-missing" }), null);

    // Concurrent saves must not lose updates.
    const batch = Array.from({ length: 10 }, (_, idx) => ({
      id: `concurrent-${idx}`,
      agentId: `agent-${idx}`,
      createdAt: new Date(),
      updatedAt: new Date(),
    })) as StorageRecord[];

    await Promise.all(batch.map((record) => store.save(record)));
    const all = await store.list();
    assert.equal(all.length, 11);

    // Concurrent deletes must not lose updates.
    const deleted = await Promise.all(
      batch.slice(0, 5).map((record) => store.delete(record.id)),
    );
    assert.ok(deleted.every(Boolean));
    assert.equal((await store.list()).length, 6);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function testFileStoreSharedPath(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "aegisora-shared-file-"));
  try {
    const path = join(dir, "records.json");
    const first = new FileStore(path);
    const second = new FileStore(relative(process.cwd(), path));
    const record = (id: string) => ({ id, createdAt: new Date(), updatedAt: new Date() });

    const batch = Array.from({ length: 12 }, (_, i) => record(`record-${i}`));
    await Promise.all(batch.map((item, i) => (i % 2 ? first : second).save(item)));
    const reopened = new FileStore(path);
    assert.deepEqual(
      (await reopened.list()).map((item) => item.id).sort(),
      batch.map((item) => item.id).sort(),
    );

    // Reads submitted through a different instance must observe earlier writes.
    const [deleted, , removed, added] = await Promise.all([
      first.delete("record-0"),
      second.save(record("new")),
      second.find({ id: "record-0" }),
      first.find({ id: "new" }),
    ]);
    assert.equal(deleted, true);
    assert.equal(removed, null);
    assert.equal(added?.id, "new");
    assert.equal((await reopened.list()).length, batch.length);

    // A serialization failure must reach its caller without stalling later work.
    await Promise.all([
      assert.rejects(first.save({ ...record("bad"), value: 1n }), TypeError),
      second.save(record("after-error")),
    ]);
    assert.equal(await reopened.find({ id: "bad" }), null);
    assert.equal((await reopened.find({ id: "after-error" }))?.id, "after-error");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function testEntityTypePredicates(): void {
  const now = new Date();

  const validAgents: unknown[] = [
    {
      id: "agent-rec-1",
      agentId: "agent-1",
      name: "Agent One",
      metadata: { env: "prod" },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "agent-rec-2",
      agentId: "agent-2",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "agent-rec-3",
      agentId: "agent-3",
      name: "Agent Three",
      status: "ACTIVE",
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const record of validAgents) {
    assert.equal(isAgentStorageRecord(record), true);
    assert.equal(isDecisionStorageRecord(record), false);
  }

  const validDecisions: unknown[] = (
    ["ALLOW", "BLOCK", "ESCALATE"] as const
  ).map((decision, idx) => ({
    id: `dec-rec-${idx}`,
    requestId: `req-${idx}`,
    agentId: "agent-1",
    decision,
    reason: idx === 0 ? "" : "policy match",
    ...(idx === 0 ? { riskScore: 0.25, metadata: { rule: "r1" } } : {}),
    createdAt: now,
    updatedAt: now,
  }));

  for (const record of validDecisions) {
    assert.equal(isDecisionStorageRecord(record), true);
    assert.equal(isAgentStorageRecord(record), false);
  }

  const invalidRecords: unknown[] = [
    null,
    undefined,
    "not-an-object",
    [],
    { id: "bare-1", createdAt: now, updatedAt: now },
    { id: "partial-req", requestId: "req-1", createdAt: now, updatedAt: now },
    {
      id: "bad-agent-name",
      agentId: "agent-1",
      name: 123,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "bad-agent-status",
      agentId: "agent-1",
      name: "Agent",
      status: 123,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "bad-agent-date",
      agentId: "agent-1",
      createdAt: new Date("invalid"),
      updatedAt: now,
    },
    {
      id: "bad-agent-meta",
      agentId: "agent-1",
      metadata: ["not-plain"],
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "bad-decision-value",
      requestId: "req-bad",
      agentId: "agent-1",
      decision: "DENY",
      reason: "invalid decision enum",
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "bad-decision-risk",
      requestId: "req-nan",
      agentId: "agent-1",
      decision: "BLOCK",
      reason: "nan risk",
      riskScore: Number.NaN,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "hybrid-record",
      agentId: "agent-1",
      name: "Hybrid",
      status: "ACTIVE",
      requestId: "req-hybrid",
      decision: "ALLOW",
      reason: "ambiguous",
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const record of invalidRecords) {
    assert.equal(isAgentStorageRecord(record), false);
    assert.equal(isDecisionStorageRecord(record), false);
  }
}

async function verifySharedAdapterIsolation(
  storage: StorageAdapter,
): Promise<void> {
  const agents = new AgentRepository(storage);
  const decisions = new DecisionRepository(storage);
  const now = new Date("2026-12-07T00:00:00.000Z");

  // Unrelated raw storage records must not leak into either repository.
  const rawRecord = {
    id: "raw-rec-1",
    requestId: "raw-req-1",
    createdAt: now,
    updatedAt: now,
  } as StorageRecord;
  await storage.save(rawRecord);

  // Save a decision BEFORE the agent record sharing agentId "agent-1",
  // and another decision for an agentId with no AgentStorageRecord at all.
  const decisionBeforeAgent: DecisionStorageRecord = {
    id: "decision-1",
    requestId: "request-1",
    agentId: "agent-1",
    decision: "ALLOW",
    reason: "allowed pre-agent",
    riskScore: 0.1,
    metadata: { step: 1 },
    createdAt: now,
    updatedAt: now,
  };
  const decisionUnregisteredAgent: DecisionStorageRecord = {
    id: "decision-2",
    requestId: "request-2",
    agentId: "agent-unregistered",
    decision: "ESCALATE",
    reason: "manual review",
    createdAt: now,
    updatedAt: now,
  };

  await decisions.create(decisionBeforeAgent);
  await decisions.create(decisionUnregisteredAgent);

  // AgentRepository.get must not return a DecisionStorageRecord that shares agentId.
  assert.equal(await agents.get("agent-1"), null);
  assert.equal(await agents.get("agent-unregistered"), null);
  assert.equal(await agents.get("decision-1"), null);
  assert.equal(await agents.get("request-1"), null);

  const agentOne: AgentStorageRecord = {
    id: "agent-record-1",
    agentId: "agent-1",
    name: "Agent One",
    metadata: { tier: "standard" },
    createdAt: now,
    updatedAt: now,
  };
  await agents.create(agentOne);

  const decisionBlock: DecisionStorageRecord = {
    id: "decision-3",
    requestId: "request-3",
    agentId: "agent-1",
    decision: "BLOCK",
    reason: "policy violation",
    riskScore: 0.95,
    createdAt: now,
    updatedAt: now,
  };
  await decisions.create(decisionBlock);

  // AgentRepository.get resolves the AgentStorageRecord even though decision-1 came first.
  const fetchedAgentByAgentId = await agents.get("agent-1");
  assert.deepEqual(fetchedAgentByAgentId, agentOne);
  assert.deepEqual(await agents.get("agent-record-1"), agentOne);

  // DecisionRepository.get resolves only valid DecisionStorageRecords.
  assert.deepEqual(await decisions.get("request-1"), decisionBeforeAgent);
  assert.deepEqual(await decisions.get("decision-1"), decisionBeforeAgent);
  assert.equal(await decisions.get("agent-record-1"), null);
  assert.equal(await decisions.get("agent-1"), null);
  assert.equal(await decisions.get("raw-req-1"), null);
  assert.equal(await decisions.get("raw-rec-1"), null);

  // list() and findByAgent() isolate entity types strictly.
  const listedAgents = await agents.list();
  assert.equal(listedAgents.length, 1);
  assert.deepEqual(listedAgents, [agentOne]);

  const listedDecisions = await decisions.list();
  assert.equal(listedDecisions.length, 3);
  assert.deepEqual(
    listedDecisions.map((record) => record.id),
    ["decision-1", "decision-2", "decision-3"],
  );

  const agentOneDecisions = await decisions.findByAgent("agent-1");
  assert.equal(agentOneDecisions.length, 2);
  assert.deepEqual(
    agentOneDecisions.map((record) => record.id),
    ["decision-1", "decision-3"],
  );

  // Cross-entity remove() calls return false without deleting other records.
  assert.equal(await agents.remove("decision-1"), false);
  assert.equal(await agents.remove("request-1"), false);
  assert.equal(await agents.remove("raw-rec-1"), false);
  assert.deepEqual(await decisions.get("request-1"), decisionBeforeAgent);

  assert.equal(await decisions.remove("agent-record-1"), false);
  assert.equal(await decisions.remove("agent-1"), false);
  assert.equal(await decisions.remove("raw-rec-1"), false);
  assert.deepEqual(await agents.get("agent-1"), agentOne);
  assert.ok(await storage.find({ id: "raw-rec-1" }));

  // Removing own entity records succeeds and leaves the other repository intact.
  assert.equal(await decisions.remove("decision-1"), true);
  assert.equal(await decisions.get("request-1"), null);
  assert.equal((await decisions.findByAgent("agent-1")).length, 1);
  assert.deepEqual(await agents.get("agent-1"), agentOne);

  assert.equal(await agents.remove("agent-record-1"), true);
  assert.equal(await agents.get("agent-1"), null);
  assert.deepEqual(await decisions.get("request-3"), decisionBlock);
}

async function verifyCreateCollisionsAndValidation(
  storage: StorageAdapter,
  decisionStorage: StorageAdapter = storage,
): Promise<void> {
  const agents = new AgentRepository(storage);
  const decisions = new DecisionRepository(decisionStorage);
  const now = new Date("2026-12-07T01:00:00.000Z");

  const agent: AgentStorageRecord = {
    id: "shared-id-1",
    agentId: "agent-1",
    name: "Primary Agent",
    createdAt: now,
    updatedAt: now,
  };
  await agents.create(agent);

  // DecisionRepository.create must not overwrite an AgentStorageRecord with the same id.
  await assert.rejects(
    decisions.create({
      id: "shared-id-1",
      requestId: "req-collision-1",
      agentId: "agent-1",
      decision: "ALLOW",
      reason: "collision test",
      createdAt: now,
      updatedAt: now,
    }),
    /collision/i,
  );
  assert.deepEqual(await agents.get("agent-1"), agent);
  assert.equal(await decisions.get("req-collision-1"), null);

  // Duplicate agent id or agentId must be rejected.
  await assert.rejects(
    agents.create({
      id: "shared-id-1",
      agentId: "agent-2",
      name: "Duplicate Id",
      createdAt: now,
      updatedAt: now,
    }),
    /collision/i,
  );
  await assert.rejects(
    agents.create({
      id: "agent-id-2",
      agentId: "agent-1",
      name: "Duplicate AgentId",
      createdAt: now,
      updatedAt: now,
    }),
    /collision/i,
  );

  const decision: DecisionStorageRecord = {
    id: "shared-id-2",
    requestId: "req-1",
    agentId: "agent-1",
    decision: "BLOCK",
    reason: "blocked",
    createdAt: now,
    updatedAt: now,
  };
  await decisions.create(decision);

  // AgentRepository.create must not overwrite a DecisionStorageRecord with the same id.
  await assert.rejects(
    agents.create({
      id: "shared-id-2",
      agentId: "agent-new",
      name: "Colliding Agent",
      createdAt: now,
      updatedAt: now,
    }),
    /collision/i,
  );
  assert.deepEqual(await decisions.get("req-1"), decision);
  assert.equal(await agents.get("agent-new"), null);

  // Duplicate decision id or requestId must be rejected.
  await assert.rejects(
    decisions.create({
      id: "shared-id-2",
      requestId: "req-2",
      agentId: "agent-1",
      decision: "ALLOW",
      reason: "dup id",
      createdAt: now,
      updatedAt: now,
    }),
    /collision/i,
  );
  await assert.rejects(
    decisions.create({
      id: "decision-id-3",
      requestId: "req-1",
      agentId: "agent-1",
      decision: "ALLOW",
      reason: "dup requestId",
      createdAt: now,
      updatedAt: now,
    }),
    /collision/i,
  );

  // Concurrent cross-entity create() with the same id must accept exactly one and reject the other.
  const raceResults = await Promise.allSettled([
    agents.create({
      id: "race-id",
      agentId: "race-agent",
      name: "Race Agent",
      createdAt: now,
      updatedAt: now,
    }),
    decisions.create({
      id: "race-id",
      requestId: "race-request",
      agentId: "race-agent",
      decision: "ESCALATE",
      reason: "race check",
      createdAt: now,
      updatedAt: now,
    }),
  ]);
  assert.equal(
    raceResults.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    raceResults.filter((result) => result.status === "rejected").length,
    1,
  );

  const winner = raceResults.find((result) => result.status === "fulfilled");
  assert.deepEqual(await storage.find({ id: "race-id" }), winner?.value);

  // A concurrent retry may use a new record ID for the same request.
  const retry = { ...decision, id: "retry-original", requestId: "retried-request" };
  const retries = await Promise.allSettled([
    new DecisionRepository(storage).create(retry),
    decisions.create({ ...retry, id: "retry-duplicate" }),
  ]);
  assert.deepEqual(retries.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  const rejected = retries.find((result) => result.status === "rejected");
  assert.match(String(rejected?.reason), /requestId.*already exists/);
  assert.equal(
    (await decisions.list()).filter((record) => record.requestId === retry.requestId).length,
    1,
  );

  // The collision must not stall later operations on the same store.
  const fresh = { ...decision, id: "after-error", requestId: "after-error" };
  assert.deepEqual(await decisions.create(fresh), fresh);

  // Malformed records are rejected by create() before touching storage.
  await assert.rejects(
    agents.create({
      id: "bad-agent",
      agentId: "agent-bad",
      requestId: "leaked-req",
      createdAt: now,
      updatedAt: now,
    } as unknown as AgentStorageRecord),
    /Invalid AgentStorageRecord/,
  );
  await assert.rejects(
    decisions.create({
      id: "bad-decision",
      requestId: "req-bad",
      agentId: "agent-1",
      decision: "UNKNOWN",
      reason: "invalid decision",
      createdAt: now,
      updatedAt: now,
    }),
    /Invalid DecisionStorageRecord/,
  );
}

async function testSharedStorageEntityIsolationAndCollisions(): Promise<void> {
  await verifySharedAdapterIsolation(new MemoryStore());
  await verifyCreateCollisionsAndValidation(new MemoryStore());

  const dir = await mkdtemp(join(tmpdir(), "aegisora-storage-repo-isolation-"));
  try {
    await verifySharedAdapterIsolation(
      new FileStore(join(dir, "isolation.json")),
    );
    await verifyCreateCollisionsAndValidation(
      new FileStore(join(dir, "collisions.json")),
    );
    const sharedPath = join(dir, "shared-path.json");
    await verifyCreateCollisionsAndValidation(
      new FileStore(sharedPath),
      new FileStore(relative(process.cwd(), sharedPath)),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  await testMemoryStoreFindRequiresQueriedFields();
  await testRecordsOnlyChangeThroughSave();
  await testFileStoreFindAndConcurrentWrites();
  await testFileStoreSharedPath();
  testEntityTypePredicates();
  await testSharedStorageEntityIsolationAndCollisions();
  console.log("PASSED: storage-regressions.test.ts");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
