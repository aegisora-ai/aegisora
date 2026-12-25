import assert from "node:assert/strict";
import { OpenAIProvider } from "../src/providers/openai-provider";
import { AnthropicProvider } from "../src/providers/anthropic-provider";
import { GeminiProvider } from "../src/providers/gemini-provider";
import { GroqProvider } from "../src/providers/groq-provider";

const runtimeCtx = {
  agentId: "agent-1",
  requestId: "req-1",
  startedAt: new Date(),
};

async function runTests() {
  const prevEnv = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
  };

  process.env.OPENAI_API_KEY = "test-openai";
  process.env.ANTHROPIC_API_KEY = "test-anthropic";
  process.env.GEMINI_API_KEY = "test-gemini";
  process.env.GROQ_API_KEY = "test-groq";

  try {
    const openai = new OpenAIProvider();
    (openai as unknown as { client: { post: () => Promise<unknown> } }).client = {
      post: async () => ({
        choices: [{ message: { content: "oai-ok" } }],
        usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
      }),
    };
    const oaiRes = await openai.generate(
      { model: "gpt-4.1-mini", prompt: "hi" },
      runtimeCtx,
    );
    assert.deepEqual(oaiRes.usage, {
      promptTokens: 12,
      completionTokens: 8,
      totalTokens: 20,
    });

    const anthropic = new AnthropicProvider();
    (anthropic as unknown as { client: { post: () => Promise<unknown> } }).client = {
      post: async () => ({
        content: [{ text: "claude-ok" }],
        usage: { input_tokens: 15, output_tokens: 5 },
      }),
    };
    const antRes = await anthropic.generate(
      { model: "claude-3-5-sonnet", prompt: "hi" },
      runtimeCtx,
    );
    assert.deepEqual(antRes.usage, {
      promptTokens: 15,
      completionTokens: 5,
      totalTokens: 20,
    });

    const gemini = new GeminiProvider();
    (gemini as unknown as { client: { post: () => Promise<unknown> } }).client = {
      post: async () => ({
        candidates: [{ content: { parts: [{ text: "gem-ok" }] } }],
        usageMetadata: {
          promptTokenCount: 10,
          candidatesTokenCount: 14,
          totalTokenCount: 24,
        },
      }),
    };
    const gemRes = await gemini.generate(
      { model: "gemini-2.5-flash", prompt: "hi" },
      runtimeCtx,
    );
    assert.deepEqual(gemRes.usage, {
      promptTokens: 10,
      completionTokens: 14,
      totalTokens: 24,
    });

    const groq = new GroqProvider();
    (groq as unknown as { client: { post: () => Promise<unknown> } }).client = {
      post: async () => ({
        choices: [{ message: { content: "groq-ok" } }],
        usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
      }),
    };
    const groqRes = await groq.generate(
      { model: "llama-3.1-8b-instant", prompt: "hi" },
      runtimeCtx,
    );
    assert.deepEqual(groqRes.usage, {
      promptTokens: 7,
      completionTokens: 3,
      totalTokens: 10,
    });

    // When API response omits usage, usage remains undefined.
    (openai as unknown as { client: { post: () => Promise<unknown> } }).client = {
      post: async () => ({ choices: [{ message: { content: "no-usage" } }] }),
    };
    const noUsageRes = await openai.generate(
      { model: "gpt-4.1-mini", prompt: "hi" },
      runtimeCtx,
    );
    assert.equal(noUsageRes.usage, undefined);

    console.log("provider-usage-metering-regressions.test.ts passed");
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

runTests();
