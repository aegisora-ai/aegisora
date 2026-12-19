import assert from "node:assert/strict";
import test from "node:test";
import { EventLogger, type PolicyEvent, type RuntimeEvent, type SecurityEvent } from "../src";

const request = {
  requestId: "request-1",
  agentId: "agent-1",
  timestamp: new Date("2026-01-01T00:00:00Z"),
};
const policy: PolicyEvent = { ...request, id: "p1", type: "POLICY_DENIED", policyId: "policy-1", decision: "deny" };
const runtime: RuntimeEvent = { ...request, id: "r1", type: "EXECUTION_COMPLETED", metadata: { durationMs: 42 } };
const security: SecurityEvent = { ...request, id: "s1", type: "SECURITY_BLOCKED", threat: "unauthorized action", severity: "HIGH" };

for (const event of [policy, runtime, security]) {
  test(`records all fields of ${event.type}`, () => {
    const logger = new EventLogger();
    const expected = structuredClone(event);
    logger.log(event);
    assert.deepEqual(logger.getEvents(), [expected]);
  });
}

test("retains insertion order across event families", () => {
  const logger = new EventLogger();
  for (const event of [runtime, policy, security]) logger.log(event);
  assert.deepEqual(logger.getEvents().map(event => event.id), ["r1", "p1", "s1"]);
});

test("a consumer removing an event from a snapshot leaves the log intact", () => {
  const logger = new EventLogger();
  logger.log(runtime);
  logger.getEvents().pop();
  assert.deepEqual(logger.getEvents(), [runtime]);
});

test("clearing one logger preserves earlier snapshots and other instances", () => {
  const first = new EventLogger();
  const second = new EventLogger();
  first.log(runtime);
  second.log(policy);
  const snapshot = first.getEvents();
  first.clear();
  assert.deepEqual(first.getEvents(), []);
  assert.deepEqual(snapshot, [runtime]);
  assert.deepEqual(second.getEvents(), [policy]);
});
