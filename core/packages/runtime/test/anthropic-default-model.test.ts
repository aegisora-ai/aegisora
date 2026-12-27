import assert from "node:assert/strict";
import { test } from "node:test";

import { RuntimeContext } from "../src/context/runtime-context";
import { ProviderExecutionGateway } from "../src/providers/provider-execution-gateway";
import { ProviderRouter } from "../src/providers/provider-router";

test("an Anthropic call without a model sends the configured default to the API", async (t) => {
  const savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  t.after(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
  });

  const calls: Array<{ url: string; model: unknown }> = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, model: JSON.parse(String(init.body)).model });
    return Response.json({ content: [{ type: "text", text: "ok" }] });
  });

  const context = new RuntimeContext();
  const token = Symbol("anthropic-default-model-test");
  const gateway = new ProviderExecutionGateway(
    context,
    new ProviderRouter(token),
    undefined,
    undefined,
    token,
  );
  const agentId = "anthropic-default-model-agent";
  context.agentRegistry.register({
    id: agentId,
    name: "Anthropic Default Model Agent",
    status: "idle",
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const url = "https://api.anthropic.com/v1/messages";

  const byDefault = await gateway.generate({
    agentId,
    provider: "anthropic",
    request: { prompt: "hi" },
  });
  assert.equal(byDefault.model, "claude-sonnet-4-6");
  assert.equal(byDefault.output, "ok");

  await gateway.generate({
    agentId,
    provider: "anthropic",
    request: { model: "caller-model", prompt: "hi" },
  });

  assert.deepEqual(calls, [
    { url, model: "claude-sonnet-4-6" },
    { url, model: "caller-model" },
  ]);
});
