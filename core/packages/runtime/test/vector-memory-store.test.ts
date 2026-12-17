import assert from "node:assert/strict";
import test from "node:test";

import type { VectorMemory } from "../src/memory/vector/vector-memory";
import { VectorMemoryStore } from "../src/memory/vector/vector-store";

function memory(id: string, agentId: string, content = `memory ${id}`): VectorMemory {
  return {
    id,
    agentId,
    content,
    embedding: [0.1, 0.2, 0.3],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

test("add returns the given memory and list returns all stored memories", () => {
  const store = new VectorMemoryStore();
  const first = memory("1", "agent-a");
  const second = memory("2", "agent-b");

  assert.equal(store.add(first), first);
  assert.equal(store.add(second), second);

  assert.deepEqual(store.list(), [first, second]);
});

test("adding a memory with an existing id replaces the previous one", () => {
  const store = new VectorMemoryStore();
  const original = memory("1", "agent-a", "original content");
  const replacement = memory("1", "agent-a", "replacement content");

  store.add(original);
  store.add(replacement);

  assert.deepEqual(store.list(), [replacement]);
});

test("findByAgent returns only the memories of the given agent", () => {
  const store = new VectorMemoryStore();
  const first = memory("1", "agent-a");
  const other = memory("2", "agent-b");
  const second = memory("3", "agent-a");

  store.add(first);
  store.add(other);
  store.add(second);

  assert.deepEqual(store.findByAgent("agent-a"), [first, second]);
  assert.deepEqual(store.findByAgent("agent-b"), [other]);
  assert.deepEqual(store.findByAgent("agent-c"), []);
});

test("clear empties the store", () => {
  const store = new VectorMemoryStore();
  store.add(memory("1", "agent-a"));
  store.add(memory("2", "agent-b"));

  store.clear();

  assert.deepEqual(store.list(), []);
  assert.deepEqual(store.findByAgent("agent-a"), []);
});
