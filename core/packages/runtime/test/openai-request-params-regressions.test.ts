import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { BaseProvider, ProviderRequest } from "../src/providers/base-provider";
import { LiteLLMProvider } from "../src/providers/litellm-provider";
import { OpenAIProvider } from "../src/providers/openai-provider";
import type { ProviderRuntimeContext } from "../src/types/context";

const context: ProviderRuntimeContext = {
  agentId: "agent-openai-params",
  traceId: "trace-openai-params",
  decisionId: "dec-openai-params",
  executionId: "exec-openai-params",
};

const messages = [{ role: "user", content: "hi" }];

function setEnv(t: TestContext, name: string, value: string): void {
  const original = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (original === undefined) delete process.env[name];
    else process.env[name] = original;
  });
}

async function sentBody(
  t: TestContext,
  provider: BaseProvider,
  options: Partial<ProviderRequest> = {},
): Promise<Record<string, unknown>> {
  setEnv(t, "OPENAI_API_KEY", "test-openai-key");
  setEnv(t, "AEGISORA_LITELLM_BASE_URL", "http://proxy.local:4000");

  const bodies: Array<Record<string, unknown>> = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return Response.json({ choices: [{ message: { content: "ok" } }] });
  });

  await provider.generate({ model: "m", prompt: "hi", ...options }, context);
  assert.equal(bodies.length, 1);
  return bodies[0]!;
}

test("OpenAI request has no default temperature and uses max_completion_tokens", async (t) => {
  // Reasoning models can reject both a custom temperature and max_tokens.
  assert.deepEqual(await sentBody(t, new OpenAIProvider()), {
    model: "m",
    messages,
    max_completion_tokens: 1000,
  });
});

test("OpenAI maxTokens is sent as max_completion_tokens", async (t) => {
  const body = await sentBody(t, new OpenAIProvider(), { maxTokens: 64 });
  assert.equal(body.max_completion_tokens, 64);
  assert.equal("max_tokens" in body, false);
});

test("LiteLLM request has no default temperature and keeps max_tokens", async (t) => {
  assert.deepEqual(await sentBody(t, new LiteLLMProvider()), {
    model: "m",
    messages,
    max_tokens: 1000,
  });
});

for (const temperature of [0, 0.2, 1]) {
  test(`OpenAI sends a caller-supplied temperature of ${temperature} unchanged`, async (t) => {
    const openai = await sentBody(t, new OpenAIProvider(), { temperature });
    assert.equal(openai.temperature, temperature);
  });

  test(`LiteLLM sends a caller-supplied temperature of ${temperature} unchanged`, async (t) => {
    const litellm = await sentBody(t, new LiteLLMProvider(), { temperature });
    assert.equal(litellm.temperature, temperature);
  });
}
