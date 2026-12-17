import assert from "node:assert/strict";
import test from "node:test";

import type { RuntimeEvent, RuntimeEventType } from "../src/events/event";
import { EventStore } from "../src/observability/event-store";

function event(id: string, type: RuntimeEventType, agentId: string): RuntimeEvent {
  return { id, type, agentId, timestamp: new Date("2026-01-01T00:00:00.000Z") };
}

test("append followed by getAll returns events in insertion order", () => {
  const store = new EventStore();
  const first = event("1", "agent.started", "agent-a");
  const second = event("2", "tool.called", "agent-b");
  const third = event("3", "agent.completed", "agent-a");

  store.append(first);
  store.append(second);
  store.append(third);

  assert.deepEqual(store.getAll(), [first, second, third]);
});

test("getAll returns a copy that does not change the store when mutated", () => {
  const store = new EventStore();
  const stored = event("1", "agent.started", "agent-a");
  store.append(stored);

  const snapshot = store.getAll();
  snapshot.push(event("2", "tool.called", "agent-a"));
  snapshot.length = 0;

  assert.deepEqual(store.getAll(), [stored]);
});

test("getByAgent returns only the events of the given agent", () => {
  const store = new EventStore();
  const first = event("1", "agent.started", "agent-a");
  const other = event("2", "agent.started", "agent-b");
  const second = event("3", "tool.called", "agent-a");

  store.append(first);
  store.append(other);
  store.append(second);

  assert.deepEqual(store.getByAgent("agent-a"), [first, second]);
  assert.deepEqual(store.getByAgent("agent-b"), [other]);
  assert.deepEqual(store.getByAgent("agent-c"), []);
});

test("getByType returns only the events of the given type", () => {
  const store = new EventStore();
  const first = event("1", "tool.called", "agent-a");
  const other = event("2", "agent.started", "agent-a");
  const second = event("3", "tool.called", "agent-b");

  store.append(first);
  store.append(other);
  store.append(second);

  assert.deepEqual(store.getByType("tool.called"), [first, second]);
  assert.deepEqual(store.getByType("agent.started"), [other]);
  assert.deepEqual(store.getByType("agent.failed"), []);
});

test("clear empties the store", () => {
  const store = new EventStore();
  store.append(event("1", "agent.started", "agent-a"));
  store.append(event("2", "tool.called", "agent-a"));

  store.clear();

  assert.deepEqual(store.getAll(), []);
  assert.deepEqual(store.getByAgent("agent-a"), []);
  assert.deepEqual(store.getByType("tool.called"), []);
});
