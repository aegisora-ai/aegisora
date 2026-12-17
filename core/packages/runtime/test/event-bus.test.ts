import assert from "node:assert/strict";
import test from "node:test";

import { EventBus } from "../src/events/event-bus";
import type { RuntimeEvent } from "../src/events/event";
import { EventStore } from "../src/observability";

function event(id: string): RuntimeEvent {
  return {
    id,
    type: "tool.called",
    agentId: "agent-1",
    timestamp: new Date("2026-01-01T00:00:00.000Z"),
    payload: { tool: "search" },
  };
}

test("emitting an event appends it to the store", () => {
  const store = new EventStore();
  const bus = new EventBus(store);
  const first = event("first");
  const second = event("second");

  bus.emit(first);
  bus.emit(second);

  assert.deepEqual(store.getAll(), [first, second]);
});

test("listeners receive the event in subscription order after it is stored", () => {
  const store = new EventStore();
  const bus = new EventBus(store);
  const sent = event("event-1");
  const calls: string[] = [];

  bus.subscribe((received) => {
    assert.strictEqual(received, sent);
    assert.deepEqual(store.getAll(), [sent]);
    calls.push("first");
  });
  bus.subscribe((received) => {
    assert.strictEqual(received, sent);
    calls.push("second");
  });

  bus.emit(sent);
  assert.deepEqual(calls, ["first", "second"]);
});

test("an event is stored when there are no listeners", () => {
  const store = new EventStore();
  const sent = event("unobserved");

  new EventBus(store).emit(sent);

  assert.deepEqual(store.getAll(), [sent]);
});
