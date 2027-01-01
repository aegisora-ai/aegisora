import assert from "node:assert/strict";
import test from "node:test";

import { AgentRuntime } from "../src";
import type { AgentRuntimeOptions, RuntimeEvent } from "../src";
import { DecisionTraceStore } from "../src/audit";
import { RuntimeMonitor } from "../src/monitoring";
import { EventStore } from "../src/observability/event-store";

const AGENT = "retention-agent";

function createRuntime(
  options: AgentRuntimeOptions,
  handler: (input: unknown) => Promise<unknown> = async () => "ok",
) {
  const runtime = new AgentRuntime(options);
  runtime.createAgent(AGENT);
  runtime.registerProtectedTools(
    [{ name: "crm.lookup", description: "Read a customer", execute: handler }],
    { contractId: "retention", agentId: AGENT, allowedTools: ["crm.lookup"] },
  );

  return {
    runtime,
    call: (id: number) =>
      runtime.executeRegisteredTool(AGENT, "crm.lookup", { id }),
  };
}

function event(
  id: string,
  type: RuntimeEvent["type"] = "tool.called",
): RuntimeEvent {
  return { id, type, agentId: AGENT, timestamp: new Date() };
}

test("a runtime keeps its whole history by default", async () => {
  const { runtime, call } = createRuntime({});

  for (let id = 0; id < 8; id++) {
    await call(id);
  }

  assert.equal(runtime.getDecisionTraces().length, 8);
  assert.equal(runtime.getEvidence().length, 8);
  assert.equal(runtime.getContext().decisionStore.evictedCount, 0);
  assert.equal(runtime.getContext().evidenceStore.evictedCount, 0);
  assert.equal(
    runtime.getMetrics().total,
    runtime.getEventStore().getAll().length,
  );
});

test("each limit keeps the newest records and counts the dropped ones", async () => {
  const { runtime, call } = createRuntime({
    retention: { maxEvents: 2, maxDecisions: 3, maxEvidence: 4 },
  });
  const seen: string[] = [];

  for (let id = 0; id < 8; id++) {
    await call(id);
    seen.push(runtime.getDecisionTraces().at(-1)!.id);
  }

  assert.equal(runtime.getEventStore().getAll().length, 2);
  assert.deepEqual(
    runtime.getDecisionTraces().map((trace) => trace.id),
    seen.slice(-3),
  );
  assert.deepEqual(
    runtime.getEvidence().map((record) => record.decisionId),
    seen.slice(-4),
  );
  assert.equal(runtime.getContext().decisionStore.evictedCount, 5);
  assert.equal(runtime.getContext().evidenceStore.evictedCount, 4);
});

test("getMetrics counts events that a limit has dropped", () => {
  const runtime = new AgentRuntime({ retention: { maxEvents: 1 } });

  runtime.getEventBus().emit(event("1", "agent.failed"));
  runtime.getEventBus().emit(event("2"));
  runtime.getEventBus().emit(event("3"));

  const metrics = runtime.getMetrics();
  assert.equal(metrics.total, 3);
  assert.equal(metrics.failures, 1);
  assert.equal(metrics.last?.id, "3");
  assert.equal(runtime.getEventStore().getAll().length, 1);
});

for (const outcome of ["succeeded", "failed"] as const) {
  test(`a call that ${outcome} after its records were dropped keeps its result and evidence`, async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));

    const { runtime, call } = createRuntime(
      { retention: { maxDecisions: 1, maxEvidence: 1 } },
      async (input) => {
        if ((input as { id: number }).id !== 0) {
          return "fast";
        }
        started();
        await released;
        if (outcome === "failed") {
          throw new Error("handler failed");
        }
        return "slow";
      },
    );

    const slow = call(0);
    // Observe a rejection right away; it is asserted below.
    slow.catch(() => undefined);
    await running;

    const [before] = runtime.getEvidence();
    const [traceBefore] = runtime.getDecisionTraces();
    await call(1);
    assert.deepEqual(runtime.getEvidenceByDecision(before.decisionId), []);

    release();
    if (outcome === "failed") {
      await assert.rejects(slow, /handler failed/);
    } else {
      assert.equal(await slow, "slow");
    }

    const [evidence] = runtime.getEvidenceByDecision(before.decisionId);
    assert.equal(evidence.evidenceId, before.evidenceId);
    assert.equal(evidence.traceId, before.traceId);
    assert.equal(evidence.executionId, before.executionId);
    assert.equal(evidence.enforcementStatus, "executed");
    assert.equal(evidence.executionOutcome, outcome);
    assert.equal(evidence.finalDecision, "ALLOW");
    assert.equal(evidence.tool, "crm.lookup");
    assert.deepEqual(evidence.timestamp, before.timestamp);

    const [trace] = runtime.getDecisionTraces();
    assert.equal(trace.id, traceBefore.id);
    assert.equal(trace.enforcementStatus, "executed");
    assert.equal(trace.executionOutcome, outcome);
    assert.equal(trace.reason, traceBefore.reason);
    assert.deepEqual(trace.timestamp, traceBefore.timestamp);

    assert.equal(runtime.getEvidence().length, 1);
    assert.equal(runtime.getDecisionTraces().length, 1);
  });
}

test("evidence keeps the outcome when only the evidence limit was reached", async () => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const { runtime, call } = createRuntime(
    { retention: { maxEvidence: 1 } },
    async (input) => {
      if ((input as { id: number }).id === 0) {
        await released;
      }
      return "ok";
    },
  );

  const slow = call(0);
  await call(1);
  release();
  await slow;

  const first = runtime.getDecisionTraces()[0];
  assert.equal(runtime.getDecisionTraces().length, 2);
  assert.equal(first.executionOutcome, "succeeded");
  assert.equal(
    runtime.getEvidenceByDecision(first.id)[0]?.executionOutcome,
    "succeeded",
  );
});

test("parallel calls above the limit all succeed", async () => {
  const { runtime, call } = createRuntime(
    { retention: { maxEvents: 2, maxDecisions: 2, maxEvidence: 2 } },
    async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return input;
    },
  );

  const results = await Promise.all(
    Array.from({ length: 20 }, (_, id) => call(id)),
  );

  assert.deepEqual(
    results,
    Array.from({ length: 20 }, (_, id) => ({ id })),
  );
  assert.equal(runtime.getDecisionTraces().length, 2);
  assert.equal(runtime.getEvidence().length, 2);
});

test("limits that are not positive integers are rejected", () => {
  for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    for (const name of ["maxEvents", "maxDecisions", "maxEvidence"]) {
      assert.throws(
        () => new AgentRuntime({ retention: { [name]: limit } }),
        new RangeError(`${name} must be a positive integer.`),
      );
    }
  }
});

test("lowering a limit drops the oldest records at once", () => {
  const events = new EventStore();
  const decisions = new DecisionTraceStore();
  for (const id of ["1", "2", "3"]) {
    events.append(event(id));
    decisions.record({
      id,
      agentId: AGENT,
      action: "read",
      decision: "allow",
      reason: "test",
      timestamp: new Date(),
    });
  }

  events.setMaxEvents(1);
  decisions.setMaxDecisions(2);

  assert.deepEqual(events.getAll().map((item) => item.id), ["3"]);
  assert.deepEqual(decisions.getAll().map((item) => item.id), ["2", "3"]);
});

test("the runtime monitor keeps totals instead of the events", () => {
  const initial = [event("1", "agent.failed")];
  const monitor = new RuntimeMonitor(initial);
  monitor.record(event("2"));

  assert.equal(initial.length, 1);
  assert.deepEqual(
    { ...monitor.getMetrics(), last: monitor.getMetrics().last?.id },
    { total: 2, last: "2", failures: 1 },
  );
  assert.equal(
    Object.values(monitor).some((value) => Array.isArray(value)),
    false,
  );
});
