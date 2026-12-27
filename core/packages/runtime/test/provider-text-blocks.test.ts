import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { AnthropicProvider } from "../src/providers/anthropic-provider";
import { GeminiProvider } from "../src/providers/gemini-provider";
import type { ProviderRuntimeContext } from "../src/types/context";

const request = { model: "test-model", prompt: "hi" };
const context: ProviderRuntimeContext = {
  requestId: "test-request",
  prompt: request.prompt,
  startedAt: new Date(),
};

function mockResponse(t: TestContext, key: string, body: unknown): void {
  const original = process.env[key];
  process.env[key] = "test-key";
  t.after(() => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });
  t.mock.method(globalThis, "fetch", async () => Response.json(body));
}

test("Anthropic joins text blocks in order without adding whitespace", async (t) => {
  mockResponse(t, "ANTHROPIC_API_KEY", {
    content: [
      { type: "text", text: "Hello " },
      { type: "text", text: "world" },
      { type: "text", text: "!\n" },
    ],
  });

  const result = await new AnthropicProvider().generate(request, context);
  assert.equal(result.output, "Hello world!\n");
});

test("Anthropic skips thinking and other non-text blocks", async (t) => {
  mockResponse(t, "ANTHROPIC_API_KEY", {
    content: [
      { type: "thinking", thinking: "internal" },
      { type: "text", text: "answer" },
      { type: "tool_use", name: "lookup", input: {} },
      { type: "text", text: "." },
    ],
  });

  const result = await new AnthropicProvider().generate(request, context);
  assert.equal(result.output, "answer.");
});

test("Gemini joins visible text only from the first candidate", async (t) => {
  mockResponse(t, "GEMINI_API_KEY", {
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: "internal" },
            { text: "Hello " },
            { functionCall: { name: "lookup", args: {} } },
            { thought: false, text: "world" },
          ],
        },
      },
      { content: { parts: [{ text: "alternative" }] } },
    ],
  });

  const result = await new GeminiProvider().generate(request, context);
  assert.equal(result.output, "Hello world");
});
