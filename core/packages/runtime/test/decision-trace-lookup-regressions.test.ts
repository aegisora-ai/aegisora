import assert from "node:assert/strict";
import { test } from "node:test";

import { MemoryEvidenceStore } from "@aegisora/audit";
import { EnterpriseAuditLedger, EnterpriseEvidenceLedger, type EvidenceRecord } from "@aegisora/core";

import { Agent } from "../src/agent/core/agent";
import { DecisionTraceStore, type DecisionTrace } from "../src/audit";
import { RuntimeContext } from "../src/context/runtime-context";
import { BaseProvider, type ProviderRequest, type ProviderResponse } from "../src/providers/base-provider";
import { ProviderExecutionGateway } from "../src/providers/provider-execution-gateway";
import { ProviderRouter } from "../src/providers/provider-router";

const executed = {
  enforcementStatus: "executed",
  executionOutcome: "succeeded",
} as const;

function trace(overrides: Partial<DecisionTrace> = {}): DecisionTrace {
  return {
    id: "trace-1",
    agentId: "agent-1",
    action: "crm.lookup",
    decision: "allow",
    reason: "allowed",
    timestamp: new Date(0),
    ...overrides,
  };
}

function statuses(store: DecisionTraceStore): Array<string | undefined> {
  return store.getAll().map((item) => item.enforcementStatus);
}

// Count key reads instead of measuring time, so the tests cannot be flaky.
function countKeyReads(store: DecisionTraceStore): () => number {
  let reads = 0;
  const { traces } = store as unknown as { traces: DecisionTrace[] };
  for (const item of traces) {
    for (const key of ["id", "decisionId"] as const) {
      const value = item[key];
      Object.defineProperty(item, key, {
        enumerable: true,
        get: () => {
          reads++;
          return value;
        },
      });
    }
  }
  return () => reads;
}

class EchoProvider extends BaseProvider {
  readonly name = "echo";

  async generate(request: ProviderRequest): Promise<ProviderResponse> {
    if (request.prompt === "fail") throw new Error("provider down");
    return this.buildResponse(this.name, request.model, "ok");
  }
}

function createGateway() {
  const context = new RuntimeContext();
  context.agentRegistry.register(new Agent({ id: "agent-1", name: "Agent 1" }));
  const token = Symbol("decision-trace-lookup.test");
  const router = new ProviderRouter(token);
  router.register("openai", new EchoProvider());
  const gateway = new ProviderExecutionGateway(context, router, undefined, undefined, token);
  const generate = (prompt: string) =>
    gateway.generate({ agentId: "agent-1", provider: "openai", request: { prompt } });
  return { context, gateway, generate };
}

test("finalize does not scan the decision history", () => {
  const store = new DecisionTraceStore();
  for (let i = 0; i < 1000; i++) {
    store.record(trace({ id: `trace-${i}`, decisionId: `dec-${i}` }));
  }

  const reads = countKeyReads(store);
  assert.equal(store.finalize("dec-999", executed), true);
  assert.ok(reads() <= 2, `finalize read ${reads()} keys`);
  assert.equal(statuses(store).at(-1), "executed");
});

test("finalize finds a trace by decisionId and by id", () => {
  const store = new DecisionTraceStore();
  store.record(trace({ id: "trace-1", decisionId: "dec-1" }));
  store.record(trace({ id: "trace-2", decisionId: "dec-2" }));
  store.record(trace({ id: "trace-3" }));

  assert.equal(store.finalize("dec-1", executed), true);
  assert.deepEqual(statuses(store), ["executed", "not_executed", "not_executed"]);

  assert.equal(store.finalize("trace-2", executed), true);
  assert.equal(store.finalize("trace-3", executed), true);
  assert.deepEqual(statuses(store), ["executed", "executed", "executed"]);
});

test("finalize returns false for an unknown decision", () => {
  const store = new DecisionTraceStore();
  assert.equal(store.finalize("dec-1", executed), false);

  store.record(trace({ decisionId: "dec-1" }));
  assert.equal(store.finalize("dec-2", executed), false);
  assert.deepEqual(statuses(store), ["not_executed"]);
});

test("finalize updates the earliest trace when several share a key", () => {
  const store = new DecisionTraceStore();
  store.record(trace({ id: "trace-1", decisionId: "shared" }));
  store.record(trace({ id: "shared", decisionId: "dec-2" }));
  store.record(trace({ id: "trace-3", decisionId: "shared" }));

  assert.equal(store.finalize("shared", executed), true);
  assert.deepEqual(statuses(store), ["executed", "not_executed", "not_executed"]);
});

test("a second finalize updates the same trace and merges metadata", () => {
  const store = new DecisionTraceStore();
  store.record(trace({ decisionId: "dec-1", metadata: { a: 1 } }));

  store.finalize("dec-1", { ...executed, metadata: { b: 2 } });
  store.finalize("dec-1", { ...executed, metadata: { c: 3 } });

  assert.deepEqual(store.getAll()[0]?.metadata, { a: 1, b: 2, c: 3 });
});

test("changing the caller's trace after record does not change the lookup", () => {
  const store = new DecisionTraceStore();
  const input = trace({ decisionId: "dec-1" });
  store.record(input);
  input.id = "changed";
  input.decisionId = "changed";

  assert.equal(store.finalize("changed", executed), false);
  assert.equal(store.finalize("dec-1", executed), true);
});

test("finalize updates the evidence record of the trace it found", () => {
  const evidence = new MemoryEvidenceStore();
  const store = new DecisionTraceStore(evidence);
  for (const n of [1, 2]) {
    evidence.record({ evidenceId: `ev-${n}`, enforcementStatus: "not_executed" } as EvidenceRecord);
    store.record(trace({ id: `trace-${n}`, decisionId: `dec-${n}`, evidenceId: `ev-${n}` }));
  }

  store.finalize("dec-2", executed);
  assert.equal(evidence.getById("ev-1")?.enforcementStatus, "not_executed");
  assert.equal(evidence.getById("ev-2")?.enforcementStatus, "executed");
});

test("a governed call does not read older traces", async () => {
  const { context, generate } = createGateway();
  for (let i = 0; i < 50; i++) await generate("hello");

  const reads = countKeyReads(context.decisionStore);
  await generate("hello");
  assert.equal(reads(), 0);
  assert.equal(statuses(context.decisionStore).at(-1), "executed");
});

test("enterprise bridges finalize twice and both updates reach the right trace", async () => {
  const { context, gateway, generate } = createGateway();
  gateway.configureEnterpriseAudit({ workspaceId: "ws-1", writer: new EnterpriseAuditLedger() });
  gateway.configureEnterpriseEvidence({ workspaceId: "ws-1", writer: new EnterpriseEvidenceLedger() });

  await generate("hello");
  await assert.rejects(generate("fail"), /provider down/);
  await generate("hello");

  assert.deepEqual(
    context.decisionStore.getAll().map((item) => [
      item.executionOutcome,
      item.metadata?.enterpriseSynchronization,
    ]),
    ["succeeded", "failed", "succeeded"].map((outcome) => [
      outcome,
      { audit: "synchronized", evidence: "synchronized" },
    ]),
  );
});
