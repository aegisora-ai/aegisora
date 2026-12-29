import assert from "node:assert/strict";
import { test } from "node:test";

import { AgentRuntime } from "../src/agent/runtime/agent-runtime";
import {
  BaseProvider,
  type ProviderRequest,
  type ProviderResponse,
} from "../src/providers/base-provider";
import type { ProviderName } from "../src/providers/provider-router";

class RecordingProvider extends BaseProvider {
  readonly requests: ProviderRequest[] = [];

  constructor(readonly name: ProviderName) {
    super();
  }

  async generate(request: ProviderRequest): Promise<ProviderResponse> {
    this.requests.push(request);
    return {
      provider: this.name,
      model: request.model,
      output: "stub-output",
    };
  }
}

function setup(agentConfig?: Record<string, unknown>) {
  const runtime = new AgentRuntime();
  const openai = new RecordingProvider("openai");
  const groq = new RecordingProvider("groq");
  const gateway = runtime.getProviderGateway();
  gateway.registerProvider("openai", openai);
  gateway.registerProvider("groq", groq);
  runtime.create("agent-389", agentConfig);
  return { runtime, openai, groq };
}

test("agent run uses the configured provider and model", async () => {
  const { runtime, openai, groq } = setup({
    provider: "groq",
    model: "llama-3.3-70b-versatile",
  });

  const result = await runtime.runAgent("agent-389", "hello");

  assert.equal(result.status, "completed");
  assert.equal(result.steps, 6);
  assert.equal(openai.requests.length, 0);
  assert.equal(groq.requests.length, 6);
  assert.ok(
    groq.requests.every(
      (request) => request.model === "llama-3.3-70b-versatile",
    ),
  );

  const agent = runtime.getContext().agentRegistry.getAgent("agent-389");
  const entry = agent?.recall("step_1") as { content?: string } | undefined;
  const step = JSON.parse(entry?.content ?? "{}") as {
    provider?: string;
    model?: string;
  };
  assert.equal(step.provider, "groq");
  assert.equal(step.model, "llama-3.3-70b-versatile");
});

test("configured provider without a model uses its default model", async () => {
  const { runtime, openai, groq } = setup({ provider: "groq" });

  await runtime.runAgent("agent-389", "hello");

  assert.equal(openai.requests.length, 0);
  assert.equal(groq.requests.length, 6);
  assert.ok(
    groq.requests.every((request) => request.model === "openai/gpt-oss-20b"),
  );
});

test("agent without provider config still uses openai by default", async () => {
  const { runtime, openai, groq } = setup();

  await runtime.runAgent("agent-389", "hello");

  assert.equal(groq.requests.length, 0);
  assert.equal(openai.requests.length, 6);
  assert.ok(openai.requests.every((request) => request.model === "gpt-4.1-mini"));
});

test("agent creation rejects invalid provider and model config", () => {
  const runtime = new AgentRuntime();
  const invalidConfigs: Array<[Record<string, unknown>, RegExp]> = [
    [{ provider: "" }, /Agent provider must be a non-empty string\./],
    [{ provider: "   " }, /Agent provider must be a non-empty string\./],
    [{ provider: 42 }, /Agent provider must be a non-empty string\./],
    [{ model: "" }, /Agent model must be a non-empty string\./],
    [{ model: "   " }, /Agent model must be a non-empty string\./],
    [{ model: 42 }, /Agent model must be a non-empty string\./],
  ];

  for (const [config, pattern] of invalidConfigs) {
    assert.throws(() => runtime.create("agent-389", config), pattern);
  }

  assert.equal(
    runtime.getContext().agentRegistry.getAgent("agent-389"),
    undefined,
  );
});
