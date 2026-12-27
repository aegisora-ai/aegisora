import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EnterpriseEvidenceLedger,
  EnterpriseUsageLedger,
} from "@aegisora/core";
import { AgentRuntime } from "../src/agent/runtime/agent-runtime";
import type { EnterpriseUsageWriter } from "../src/enforcement/enterprise-usage-bridge";
import type { ProviderResponse } from "../src/providers/base-provider";

const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };
const answer: ProviderResponse = {
  provider: "openai",
  model: "m",
  output: "answer",
  usage,
};

function setup(
  respond: () => unknown,
  create?: EnterpriseUsageWriter["create"],
) {
  const calls = { provider: 0, writer: 0 };
  const runtime = new AgentRuntime();
  runtime.create("worker");
  const gateway = runtime.getProviderGateway();
  gateway.registerProvider("openai", {
    name: "openai",
    generate: async () => {
      calls.provider += 1;
      return respond() as ProviderResponse;
    },
  } as never);
  if (create) {
    gateway.configureEnterpriseUsage({
      workspaceId: "workspace-1",
      writer: {
        create(event) {
          calls.writer += 1;
          return create(event);
        },
      },
    });
  }
  return {
    calls,
    runtime,
    gateway,
    generate: (metadata?: Record<string, unknown>) =>
      gateway.generate({
        agentId: "worker",
        provider: "openai",
        request: { prompt: "hello", model: "m" },
        metadata,
      }),
    finalization() {
      const records = runtime.getEvidence();
      assert.equal(records.length, 1);
      const record = records[0]!;
      return {
        record,
        outcome: record.executionOutcome,
        details: record.metadata?.executionFinalization as Record<string, unknown>,
      };
    },
  };
}

const writerFailures: Array<[string, EnterpriseUsageWriter["create"], string]> = [
  ["rejects", async () => { throw new TypeError("key=secret-value"); }, "TypeError"],
  ["throws synchronously", () => { throw new Error("key=secret-value"); }, "Error"],
  ["rejects with a non-Error", () => Promise.reject("key=secret-value"), "UnknownError"],
  ["rejects with undefined", () => Promise.reject(undefined), "UnknownError"],
];

for (const [name, create, errorName] of writerFailures) {
  test(`the response is kept when the usage writer ${name}`, async () => {
    const run = setup(() => answer, create);

    assert.strictEqual(await run.generate(), answer);

    assert.deepEqual(run.calls, { provider: 1, writer: 1 });
    const { record, outcome, details } = run.finalization();
    assert.equal(record.enforcementStatus, "executed");
    assert.equal(outcome, "succeeded");
    assert.equal(details.outcome, "succeeded");
    assert.deepEqual(details.usageRecording, {
      status: "failed",
      errorName,
      usage,
    });
    assert.doesNotMatch(
      JSON.stringify([
        run.runtime.getEvidence(),
        run.runtime.getDecisionTraces(),
        run.runtime.getEventStore().getAll(),
      ]),
      /secret-value/,
    );
  });
}

const invalidUsage: Array<[string, unknown, unknown]> = [
  ["a wrong total", { ...usage, totalTokens: 99 }, { ...usage, totalTokens: 99 }],
  ["a negative count", { ...usage, promptTokens: -1 }, { ...usage, promptTokens: -1 }],
  ["missing counts", {}, undefined],
  ["non-numeric counts", { ...usage, promptTokens: () => "secret-value" }, undefined],
];

for (const [name, reported, recorded] of invalidUsage) {
  test(`the response is kept when the provider reports ${name}`, async () => {
    const run = setup(
      () => ({ ...answer, usage: reported }),
      async (event) => event as never,
    );

    assert.equal((await run.generate()).output, "answer");

    assert.deepEqual(run.calls, { provider: 1, writer: 0 });
    const { outcome, details } = run.finalization();
    assert.equal(outcome, "succeeded");
    assert.deepEqual(details.usageRecording, {
      status: "failed",
      errorName: "Error",
      ...(recorded ? { usage: recorded } : {}),
    });
  });
}

test("the evidence of a failed usage report is enough to retry it", async () => {
  const ledger = new EnterpriseUsageLedger();
  let ledgerDown = true;
  // The first attempt is stored, but its acknowledgement is lost.
  const run = setup(() => answer, async (event) => {
    const stored = ledger.create(event);
    if (ledgerDown) throw new Error("lost acknowledgement");
    return stored;
  });
  await run.generate();
  ledgerDown = false;

  const { record, details } = run.finalization();
  const recording = details.usageRecording as { usage: typeof usage };
  const event = await run.gateway.getEnterpriseUsageBridge()!.record({
    traceId: record.traceId!,
    decisionId: record.decisionId!,
    executionId: record.executionId!,
    evidenceId: record.evidenceId,
    agentId: record.agentId,
    providerId: details.provider as string,
    modelId: details.model as string,
    outcome: "executed",
    usage: recording.usage,
  });

  assert.deepEqual(ledger.list(), [event]);
  assert.equal(run.calls.provider, 1);
});

test("enterprise evidence is finalized once and includes the usage failure", async () => {
  const run = setup(() => answer, async () => { throw new Error("ledger down"); });
  const ledger = new EnterpriseEvidenceLedger();
  let finalizations = 0;
  run.gateway.configureEnterpriseEvidence({
    workspaceId: "workspace-1",
    writer: {
      create: (input) => ledger.create(input),
      finalize: (input) => {
        finalizations += 1;
        return ledger.finalize(input);
      },
    },
  });

  await run.generate();

  const { record } = run.finalization();
  const stored = ledger.get(record.evidenceId);
  assert.equal(finalizations, 1);
  assert.equal(stored.executionOutcome, "succeeded");
  assert.deepEqual(
    (stored.metadata.executionFinalization as Record<string, unknown>).usageRecording,
    { status: "failed", errorName: "Error", usage },
  );
});

test("a failing enterprise evidence writer does not discard the response", async () => {
  const run = setup(() => answer, async () => { throw new Error("ledger down"); });
  const ledger = new EnterpriseEvidenceLedger();
  run.gateway.configureEnterpriseEvidence({
    workspaceId: "workspace-1",
    writer: {
      create: (input) => ledger.create(input),
      finalize: () => { throw new Error("evidence down"); },
    },
  });

  assert.strictEqual(await run.generate(), answer);
  assert.equal(run.finalization().outcome, "succeeded");
  assert.equal(run.calls.provider, 1);
});

test("a provider error still fails the call without reporting usage", async () => {
  const failure = new RangeError("provider down");
  const run = setup(() => { throw failure; }, async (event) => event as never);

  await assert.rejects(run.generate(), (error) => error === failure);

  assert.deepEqual(run.calls, { provider: 1, writer: 0 });
  const { outcome, details } = run.finalization();
  assert.equal(outcome, "failed");
  assert.equal(details.errorName, "RangeError");
  assert.equal("usageRecording" in details, false);
});

test("a missing provider response still fails the call", async () => {
  const run = setup(() => undefined, async (event) => event as never);

  await assert.rejects(run.generate(), TypeError);

  assert.deepEqual(run.calls, { provider: 1, writer: 0 });
  assert.equal(run.finalization().outcome, "failed");
});

test("a blocked call reaches neither the provider nor the usage writer", async () => {
  const run = setup(() => answer, async () => { throw new Error("ledger down"); });
  run.runtime.stopAgent("worker");

  await assert.rejects(run.generate(), /\[ENFORCEMENT:BLOCK\]/);

  assert.deepEqual(run.calls, { provider: 0, writer: 0 });
});

const unaffected: Array<[string, unknown, EnterpriseUsageWriter["create"] | undefined, number]> = [
  ["usage is recorded", answer, async (event) => event as never, 1],
  ["usage recording is not configured", answer, undefined, 0],
  [
    "the response has no usage",
    { ...answer, usage: undefined },
    async () => { throw new Error("ledger down"); },
    0,
  ],
];

for (const [name, response, create, writes] of unaffected) {
  test(`no usage failure is reported when ${name}`, async () => {
    const run = setup(() => response, create);

    assert.strictEqual(await run.generate(), response);

    assert.deepEqual(run.calls, { provider: 1, writer: writes });
    const { outcome, details } = run.finalization();
    assert.equal(outcome, "succeeded");
    assert.equal("usageRecording" in details, false);
  });
}
