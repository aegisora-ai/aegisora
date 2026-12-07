import assert from "node:assert/strict";
import test from "node:test";

import {
  EnterpriseRealtimeBus,
  createEnterpriseRealtimeSubscription,
  matchesEnterpriseRealtimeSubscription,
  type EnterpriseRealtimeEvent,
  type EnterpriseRealtimeEventType,
} from "../src/enterprise/realtime";

function createEvent(
  workspaceId: string,
  type: EnterpriseRealtimeEventType = "execution.completed",
): EnterpriseRealtimeEvent {
  return Object.freeze({
    id: `${workspaceId}-${type}`,
    workspaceId,
    type,
    traceId: "trace-reg-001",
    decisionId: "decision-reg-001",
    executionId: "execution-reg-001",
    evidenceId: "evidence-reg-001",
    agentId: "agent-reg-001",
    action: "provider.generate",
    decision: "ALLOW",
    riskScore: 10,
    timestamp: new Date("2026-09-07T18:00:00.000Z"),
    metadata: Object.freeze({}),
  });
}

test("matchesEnterpriseRealtimeSubscription matches zero events when eventTypes is an empty array", () => {
  const emptySubscription = createEnterpriseRealtimeSubscription({
    workspaceId: "workspace-a",
    eventTypes: [],
  });

  assert.deepEqual(emptySubscription.eventTypes, []);

  assert.equal(
    matchesEnterpriseRealtimeSubscription(
      createEvent("workspace-a", "execution.completed"),
      emptySubscription,
    ),
    false,
  );
  assert.equal(
    matchesEnterpriseRealtimeSubscription(
      createEvent("workspace-a", "decision.created"),
      emptySubscription,
    ),
    false,
  );
  assert.equal(
    matchesEnterpriseRealtimeSubscription(
      createEvent("workspace-a", "incident.created"),
      { workspaceId: "workspace-a", eventTypes: [] },
    ),
    false,
  );

  const wildcardSubscription = createEnterpriseRealtimeSubscription({
    workspaceId: "workspace-a",
  });
  assert.equal(wildcardSubscription.eventTypes, undefined);
  assert.equal(
    matchesEnterpriseRealtimeSubscription(
      createEvent("workspace-a", "execution.completed"),
      wildcardSubscription,
    ),
    true,
  );
});

test("EnterpriseRealtimeBus.publish isolates listener errors, delivers to all subscribers, and rethrows first error", async () => {
  const bus = new EnterpriseRealtimeBus();
  const calls: string[] = [];
  const firstError = new Error("listener-1 failure");
  const secondError = new Error("listener-2 failure");

  bus.subscribe((event) => {
    calls.push(`l1:${event.id}`);
    throw firstError;
  });
  bus.subscribe((event) => {
    calls.push(`l2:${event.id}`);
    throw secondError;
  });
  bus.subscribe((event) => {
    calls.push(`l3:${event.id}`);
  });

  const event = createEvent("workspace-a", "execution.completed");

  await assert.rejects(
    () => bus.publish(event),
    (err: unknown) => err === firstError,
  );

  assert.deepEqual(calls, [
    `l1:${event.id}`,
    `l2:${event.id}`,
    `l3:${event.id}`,
  ]);
});

test("EnterpriseRealtimeBus.publish preserves falsy thrown values as the first caught error", async () => {
  const bus = new EnterpriseRealtimeBus();
  const calls: string[] = [];

  bus.subscribe(() => {
    calls.push("l1");
    throw undefined;
  });
  bus.subscribe(() => {
    calls.push("l2");
    throw new Error("secondary failure");
  });
  bus.subscribe(() => {
    calls.push("l3");
  });

  let caught: unknown = Symbol("not-caught");
  try {
    await bus.publish(createEvent("workspace-a"));
    assert.fail("Expected publish() to reject");
  } catch (err) {
    caught = err;
  }

  assert.equal(caught, undefined);
  assert.deepEqual(calls, ["l1", "l2", "l3"]);
});

test("EnterpriseRealtimeBus.publish snapshots listeners so mid-loop mutations do not affect in-flight delivery", async () => {
  const bus = new EnterpriseRealtimeBus();
  const firstWave: string[] = [];
  const secondWave: string[] = [];
  let activeWave = firstWave;

  let unsubscribeSecond: () => void = () => {};
  let mutated = false;

  bus.subscribe(() => {
    activeWave.push("l1");
    if (!mutated) {
      mutated = true;
      unsubscribeSecond();
      bus.subscribe(() => {
        activeWave.push("l3");
      });
    }
  });

  unsubscribeSecond = bus.subscribe(() => {
    activeWave.push("l2");
  });

  await bus.publish(createEvent("workspace-a", "agent.started"));
  assert.deepEqual(firstWave, ["l1", "l2"]);

  activeWave = secondWave;
  await bus.publish(createEvent("workspace-a", "agent.completed"));
  assert.deepEqual(secondWave, ["l1", "l3"]);
});
