import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FileStore, MemoryStore, type StorageRecord } from "../src";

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
  assert.equal(await store.find({ agentId: "agent-1" }), agentOnly);
  assert.equal(await store.find({ agentId: "agent-2" }), null);

  const withoutAgent = {
    id: "rec-req-1",
    requestId: "req-1",
    createdAt: new Date(),
    updatedAt: new Date(),
  } as StorageRecord;

  await store.save(withoutAgent);
  assert.equal(await store.find({ agentId: "agent-missing" }), null);
  assert.equal(await store.find({ requestId: "req-1" }), withoutAgent);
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

async function main(): Promise<void> {
  await testMemoryStoreFindRequiresQueriedFields();
  await testFileStoreFindAndConcurrentWrites();
  console.log("PASSED: storage-regressions.test.ts");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
