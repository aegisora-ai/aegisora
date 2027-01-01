import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { RuntimeContext } from "../src/context/runtime-context";
import { AgentRuntime } from "../src";
import { ProviderError } from "../src/errors/provider-error";
import { AgentRuntime } from "../src";
import { AnthropicProvider } from "../src/providers/anthropic-provider";
import type { BaseProvider } from "../src/providers/base-provider";
import { GeminiProvider } from "../src/providers/gemini-provider";
import { GroqProvider } from "../src/providers/groq-provider";
import { LiteLLMProvider } from "../src/providers/litellm-provider";
import { OpenAIProvider } from "../src/providers/openai-provider";
import { ProviderExecutionGateway } from "../src/providers/provider-execution-gateway";
import { ProviderRouter } from "../src/providers/provider-router";
import type { ProviderRuntimeContext } from "../src/types/context";

const context: ProviderRuntimeContext = {
  agentId: "agent-finish-reason",
  traceId: "trace-finish-reason",
  decisionId: "dec-finish-reason",
  executionId: "exec-finish-reason",
};

const ENV: Record<string, string> = {
  OPENAI_API_KEY: "test-key",
  ANTHROPIC_API_KEY: "test-key",
  GEMINI_API_KEY: "test-key",
  GROQ_API_KEY: "test-key",
  AEGISORA_LITELLM_BASE_URL: "http://proxy.local:4000",
};

function mockReply(t: TestContext, body: unknown): void {
  for (const [name, value] of Object.entries(ENV)) {
    const original = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (original === undefined) delete process.env[name];
      else process.env[name] = original;
    });
  }
  t.mock.method(globalThis, "fetch", async () => Response.json(body));
}

const chat = (finish_reason: string | undefined, message: unknown) => ({
  choices: [{ finish_reason, message }],
});
const claude = (stop_reason: string | undefined, text?: string) => ({
  stop_reason,
  content: text === undefined ? [] : [{ type: "text", text }],
});
const gemini = (finishReason: string | undefined, text?: string) => ({
  candidates: [
    { finishReason, content: text === undefined ? {} : { parts: [{ text }] } },
  ],
});

const openAICompatible: Array<[string, () => BaseProvider]> = [
  ["OpenAI", () => new OpenAIProvider()],
  ["Groq", () => new GroqProvider()],
  ["LiteLLM", () => new LiteLLMProvider()],
];

const reported: Array<[string, () => BaseProvider, unknown, string | undefined]> = [
  ...openAICompatible.flatMap(([name, create]): typeof reported => [
    [`${name} complete`, create, chat("stop", { content: "text" }), "stop"],
    [`${name} cut off`, create, chat("length", { content: "text" }), "length"],
    [`${name} filtered`, create, chat("content_filter", { content: "text" }), "content_filter"],
    [`${name} unknown reason`, create, chat("new_reason", { content: "text" }), "other"],
    [`${name} no reason`, create, chat(undefined, { content: "text" }), undefined],
  ]),
  ["Anthropic complete", () => new AnthropicProvider(), claude("end_turn", "text"), "stop"],
  ["Anthropic cut off", () => new AnthropicProvider(), claude("max_tokens", "text"), "length"],
  ["Anthropic refused part way", () => new AnthropicProvider(), claude("refusal", "text"), "content_filter"],
  ["Anthropic no reason", () => new AnthropicProvider(), claude(undefined, "text"), undefined],
  ["Gemini complete", () => new GeminiProvider(), gemini("STOP", "text"), "stop"],
  ["Gemini cut off", () => new GeminiProvider(), gemini("MAX_TOKENS", "text"), "length"],
  ["Gemini filtered", () => new GeminiProvider(), gemini("SAFETY", "text"), "content_filter"],
  ["Gemini no reason", () => new GeminiProvider(), gemini(undefined, "text"), undefined],
];

for (const [name, create, body, finishReason] of reported) {
  test(`${name}: keeps the text and reports ${finishReason}`, async (t) => {
    mockReply(t, body);
    const response = await create().generate({ model: "m", prompt: "p" }, context);
    assert.equal(response.output, "text");
    assert.equal(response.finishReason, finishReason);
    assert.equal("finishReason" in response, finishReason !== undefined);
  });
}

const TOKEN_LIMIT = /token limit before any text/;
const REFUSED = /refused or blocked/;
const NO_TEXT = /no text content/;

const rejected: Array<[string, () => BaseProvider, unknown, RegExp]> = [
  ...openAICompatible.flatMap(([name, create]): typeof rejected => [
    [`${name} token limit without text`, create, chat("length", { content: "" }), TOKEN_LIMIT],
    [`${name} refusal`, create, chat("stop", { content: null, refusal: "I can't help with that." }), REFUSED],
    [`${name} no choices`, create, {}, NO_TEXT],
    [`${name} blank text`, create, chat("stop", { content: " \n" }), NO_TEXT],
  ]),
  ["Anthropic token limit without text", () => new AnthropicProvider(), claude("max_tokens"), TOKEN_LIMIT],
  ["Anthropic refusal", () => new AnthropicProvider(), claude("refusal"), REFUSED],
  ["Anthropic empty reply", () => new AnthropicProvider(), claude("end_turn"), NO_TEXT],
  ["Gemini token limit without text", () => new GeminiProvider(), gemini("MAX_TOKENS"), TOKEN_LIMIT],
  ["Gemini safety stop", () => new GeminiProvider(), gemini("SAFETY"), REFUSED],
  ["Gemini blocked prompt", () => new GeminiProvider(), { promptFeedback: { blockReason: "SAFETY" } }, REFUSED],
];

for (const [name, create, body, message] of rejected) {
  test(`${name}: throws a ProviderError`, async (t) => {
    mockReply(t, body);
    const provider = create();
    await assert.rejects(
      provider.generate({ model: "m", prompt: "p" }, context),
      (error: unknown) => {
        assert.ok(error instanceof ProviderError);
        assert.equal(error.provider, provider.name);
        assert.match(error.message, message);
        return true;
      },
    );
  });
}

function createGateway() {
  const runtimeContext = new RuntimeContext();
  const token = Symbol("finish-reason");
  const gateway = new ProviderExecutionGateway(
    runtimeContext,
    new ProviderRouter(token),
    undefined,
    undefined,
    token,
  );
  runtimeContext.agentRegistry.register({
    id: "bot",
    name: "Bot",
    status: "idle",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const generate = () =>
    gateway.generate({
      agentId: "bot",
      provider: "openai",
      request: { model: "gpt-4.1-mini", prompt: "hello" },
    });
  return { generate, evidence: () => runtimeContext.evidenceStore.getAll().at(-1)! };
}

test("evidence records that a reply was cut off", async (t) => {
  mockReply(t, chat("length", { content: "Refund the customer only if" }));
  const { generate, evidence } = createGateway();
  await generate();
  const record = JSON.parse(JSON.stringify(evidence()));
  assert.equal(record.executionOutcome, "succeeded");
  assert.equal(record.metadata.executionFinalization.finishReason, "length");
});

test("evidence records an empty reply as failed", async (t) => {
  mockReply(t, chat("length", { content: "" }));
  const { generate, evidence } = createGateway();
  await assert.rejects(generate(), ProviderError);
  assert.equal(evidence().executionOutcome, "failed");
});

test("an agent run fails when the model returns no text", async (t) => {
  mockReply(t, chat("length", { content: "" }));
  const runtime = new AgentRuntime();
  runtime.createAgent("bot");
  await assert.rejects(
    runtime.execute({ agentId: "bot", goal: "Summarize the refund policy" }),
    TOKEN_LIMIT,
  );
});
