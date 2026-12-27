import assert from "node:assert/strict";
import test from "node:test";
import { AgentRuntime, type AgentBudget } from "../src";
import { BaseProvider, type ProviderRequest, type ProviderResponse } from "../src/providers/base-provider";

function fixture(limits: AgentBudget, generate: () => Promise<ProviderResponse["usage"]> = async () => undefined) {
  const runtime = new AgentRuntime({ agentBudgets: { support: limits } });
  runtime.createAgent("support");
  runtime.createAgent("other");
  const gateway = runtime.getProviderGateway();
  let calls = 0;
  gateway.registerProvider("openai", new class extends BaseProvider {
    readonly name = "openai";
    async generate({ model }: ProviderRequest) {
      calls++;
      return { provider: "openai", model, output: "ok", usage: await generate() };
    }
  });
  const send = (maxTokens?: number, agentId = "support") =>
    gateway.generate({ agentId, request: { prompt: "Hi", maxTokens } });
  const echo = (agentId = "support") => runtime.executeRegisteredTool(agentId, "echo", "Hi");
  return { runtime, send, echo, calls: () => calls };
}

test("rejects bad limits and accepts an explicit zero", async () => {
  for (const limits of [{}, { maxTokens: Infinity }, { maxToolCalls: -1 },
    { maxTokens: 1.5 }, { maxTokens: 1, windowMs: 0 }]) {
    assert.throws(() => fixture(limits), /budget/);
  }
  const { echo, send } = fixture({ maxToolCalls: 0, maxTokens: 0 });
  await assert.rejects(echo(), /tool-call budget/);
  await assert.rejects(send(1), /token budget/);
});

test("tool reservations are atomic, isolated and recorded in evidence", async () => {
  const limits = { maxToolCalls: 1 };
  const { runtime, echo, send } = fixture(limits);
  limits.maxToolCalls = 100;
  const results = await Promise.allSettled([echo(), echo()]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const blocked = runtime.getEvidenceByAgent("support").filter(r => r.finalDecision === "BLOCK");
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].enforcementStatus, "prevented");
  await echo("other");
  await send();
  await fixture({ maxToolCalls: 1 }).echo();
});

test("pending review costs nothing and a budget denial preserves approval", async () => {
  const { runtime, echo } = fixture({ maxToolCalls: 1 });
  await assert.rejects(
    runtime.executeRegisteredTool("support", "echo", "Hi", { requiresReview: true }),
    /ENFORCEMENT:ESCALATE/,
  );
  await echo();
  const approvals = runtime.getApprovals();
  const [{ approvalId }] = approvals.listPending();
  approvals.approve({ approvalId, actorId: "reviewer" });
  await assert.rejects(
    runtime.executeRegisteredTool("support", "echo", "Hi", { requiresReview: true, approvalId }),
    /tool-call budget/,
  );
  assert.equal(approvals.get(approvalId)?.status, "approved");
});

const usage = { promptTokens: 2, completionTokens: 1, totalTokens: 3 };

test("settles provider reservations against valid usage and counts the input", async () => {
  const { send, calls, echo } = fixture({ maxTokens: 10 }, async () => usage);
  await send(8);
  await assert.rejects(send(6), /token budget/);
  await send(5);
  await assert.rejects(send(3), /token budget/);
  assert.equal(calls(), 2);
  await echo();
  await send(10, "other");
});

test("missing or inconsistent usage retains the full default reservation", async () => {
  for (const reported of [undefined, { ...usage, totalTokens: 1 }]) {
    const { send, calls } = fixture({ maxTokens: 1002 }, async () => reported);
    await send();
    await assert.rejects(send(1), /token budget/);
    assert.equal(calls(), 1);
  }
});

test("a failed provider attempt keeps its reservation", async () => {
  const { send } = fixture({ maxTokens: 10 }, async () => { throw new Error("offline"); });
  await assert.rejects(send(8), /offline/);
  await assert.rejects(send(1), /token budget/);
});

test("in-flight reservations and late refunds stay in their own window", async t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  let finish!: () => void;
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const { send, calls } = fixture({ maxTokens: 10, windowMs: 100 }, async () => {
    if (calls() > 1) return undefined;
    started();
    await pending;
    return usage;
  });
  const first = send(8);
  await ready;
  await assert.rejects(send(1), /token budget/);
  now = 100;
  await send(8);
  finish();
  await first;
  await assert.rejects(send(1), /token budget/);
  assert.equal(calls(), 2);
});

test("system prompts and multibyte input count before provider dispatch", async () => {
  const { runtime, send, calls } = fixture({ maxTokens: 5 });
  const gateway = runtime.getProviderGateway();
  await assert.rejects(gateway.generate({
    agentId: "support",
    request: { prompt: "Hi", systemPrompt: "é", maxTokens: 2 },
  }), /token budget/);
  await assert.rejects(send(1.5), /Invalid provider request/);
  await send(3);
  assert.equal(calls(), 1);
});

test("actual usage above the estimate prevents further calls", async () => {
  const { send, calls } = fixture({ maxTokens: 10 }, async () => ({
    promptTokens: 10, completionTokens: 1, totalTokens: 11,
  }));
  await send(2);
  await assert.rejects(send(1), /token budget/);
  assert.equal(calls(), 1);
});
