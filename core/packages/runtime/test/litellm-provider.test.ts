import assert from "node:assert/strict";

import { RuntimeContext } from "../src/context/runtime-context";
import { ProviderError } from "../src/errors/provider-error";
import { PermissionEngine } from "../src/permissions";
import { LiteLLMProvider } from "../src/providers/litellm-provider";
import { ProviderExecutionGateway } from "../src/providers/provider-execution-gateway";
import { ProviderRouter } from "../src/providers/provider-router";
import type { ProviderRuntimeContext } from "../src/types/context";

const ENV_VARS = [
  "AEGISORA_LITELLM_BASE_URL",
  "LITELLM_API_KEY",
  "AEGISORA_LITELLM_DEFAULT_MODEL",
  "AEGISORA_PROVIDER_TIMEOUT_MS",
] as const;

const VIRTUAL_KEY = "sk-litellm-virtual-test-key";

const runtimeCtx: ProviderRuntimeContext = {
  agentId: "agent-litellm-test",
  traceId: "trace-litellm-test",
  decisionId: "dec-litellm-test",
  executionId: "exec-litellm-test",
};

interface CapturedCall {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

const realFetch = globalThis.fetch;
let calls: CapturedCall[] = [];

function stubFetch(respond: () => Promise<Response> | Response): void {
  calls = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({
      url: String(url),
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    return respond();
  }) as typeof fetch;
}

function okResponse(content: unknown): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function resetEnv(): void {
  for (const name of ENV_VARS) delete process.env[name];
}

async function expectProviderError(
  promise: Promise<unknown>,
  message: string | RegExp,
): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ProviderError, `expected ProviderError, got ${String(error)}`);
    assert.equal(error.provider, "litellm");
    if (typeof message === "string") assert.equal(error.message, message);
    else assert.match(error.message, message);
    assert.ok(!error.message.includes(VIRTUAL_KEY), "the key must never be in an error");
    return true;
  });
}

function createGateway(): { gateway: ProviderExecutionGateway; context: RuntimeContext; agentId: string } {
  const context = new RuntimeContext();
  const token = Symbol("litellm-test");
  const gateway = new ProviderExecutionGateway(
    context,
    new ProviderRouter(token),
    undefined,
    undefined,
    token,
  );

  const agentId = "litellm-agent";
  context.agentRegistry.register({
    id: agentId,
    name: "LiteLLM Agent",
    status: "idle",
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  return { gateway, context, agentId };
}

function latestEvidence(context: RuntimeContext): Record<string, unknown> {
  const records = context.evidenceStore.getAll();
  return records[records.length - 1] as unknown as Record<string, unknown>;
}

async function testRequestShape(): Promise<void> {
  resetEnv();
  process.env.AEGISORA_LITELLM_BASE_URL = "http://proxy.local:4000/";
  process.env.LITELLM_API_KEY = VIRTUAL_KEY;
  stubFetch(() => okResponse("routed"));

  const response = await new LiteLLMProvider().generate(
    { model: "fast-alias", prompt: "hi", systemPrompt: "Be brief.", maxTokens: 64 },
    runtimeCtx,
  );

  assert.equal(response.provider, "litellm");
  assert.equal(response.model, "fast-alias");
  assert.equal(response.output, "routed");

  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "http://proxy.local:4000/v1/chat/completions");
  assert.equal(calls[0]!.headers.Authorization, `Bearer ${VIRTUAL_KEY}`);
  assert.equal(calls[0]!.body.model, "fast-alias");
  assert.equal(calls[0]!.body.max_tokens, 64);
  assert.deepEqual(calls[0]!.body.messages, [
    { role: "system", content: "Be brief." },
    { role: "user", content: "hi" },
  ]);
}

async function testBasePathAndNoKey(): Promise<void> {
  resetEnv();
  process.env.AEGISORA_LITELLM_BASE_URL = "https://gateway.example/litellm?x=1#frag";
  stubFetch(() => okResponse("ok"));

  await new LiteLLMProvider().generate({ model: "m", prompt: "hi" }, runtimeCtx);

  assert.equal(calls[0]!.url, "https://gateway.example/litellm/v1/chat/completions");
  assert.equal(calls[0]!.headers.Authorization, undefined, "no key, no Authorization header");
}

async function testConfigErrorsFailClosedWithoutRequest(): Promise<void> {
  const cases: Array<[string | undefined, string]> = [
    [undefined, "LiteLLM base URL missing"],
    ["   ", "LiteLLM base URL missing"],
    ["not a url", "LiteLLM base URL is invalid"],
    ["ftp://proxy.local", "LiteLLM base URL must be http or https"],
    ["http://user:pass@proxy.local", "LiteLLM base URL must not contain credentials"],
  ];

  for (const [baseUrl, message] of cases) {
    resetEnv();
    if (baseUrl !== undefined) process.env.AEGISORA_LITELLM_BASE_URL = baseUrl;
    stubFetch(() => okResponse("never"));

    await expectProviderError(
      new LiteLLMProvider().generate({ model: "m", prompt: "hi" }, runtimeCtx),
      message,
    );
    assert.equal(calls.length, 0, `${message}: no request may be sent`);
  }

  resetEnv();
  process.env.AEGISORA_LITELLM_BASE_URL = "http://proxy.local:4000";
  stubFetch(() => okResponse("never"));
  await expectProviderError(
    new LiteLLMProvider().generate({ model: " ", prompt: "hi" }, runtimeCtx),
    "LiteLLM model alias missing",
  );
  assert.equal(calls.length, 0);
}

async function testResponseErrorsFailClosed(): Promise<void> {
  resetEnv();
  process.env.AEGISORA_LITELLM_BASE_URL = "http://proxy.local:4000";
  process.env.LITELLM_API_KEY = VIRTUAL_KEY;

  stubFetch(() => new Response(`bad key ${VIRTUAL_KEY}`, { status: 401 }));
  await expectProviderError(
    new LiteLLMProvider().generate({ model: "m", prompt: "hi" }, runtimeCtx),
    "Provider request failed: 401",
  );

  for (const body of [{}, { choices: [] }, { choices: [{ message: { content: null } }] }]) {
    stubFetch(() => new Response(JSON.stringify(body), { status: 200 }));
    await expectProviderError(
      new LiteLLMProvider().generate({ model: "m", prompt: "hi" }, runtimeCtx),
      "LiteLLM response has no message content",
    );
  }

  process.env.AEGISORA_PROVIDER_TIMEOUT_MS = "20";
  calls = [];
  globalThis.fetch = ((_url: string, init: RequestInit) =>
    new Promise((_resolve, reject) => {
      // AbortSignal.timeout() is unref'd; a real socket would keep the process alive.
      const keepAlive = setTimeout(() => reject(new Error("timeout never fired")), 10_000);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(keepAlive);
        reject(init.signal?.reason);
      });
    })) as typeof fetch;

  await expectProviderError(
    new LiteLLMProvider().generate({ model: "m", prompt: "hi" }, runtimeCtx),
    "Provider request timed out after 20ms",
  );
}

async function testRouterAndPermissionKnowLiteLLM(): Promise<void> {
  const token = Symbol("litellm-router");
  const router = new ProviderRouter(token);

  assert.ok(router.list().includes("litellm"));
  assert.throws(() => router.resolve("litellm"), /\[ENFORCEMENT:BLOCK\]/);
  assert.ok(router.resolve("litellm", token) instanceof LiteLLMProvider);

  const decision = new PermissionEngine().check({
    agentId: "agent-litellm-test",
    resourceType: "provider",
    tool: "provider:litellm",
    action: "provider.generate",
  });
  assert.equal(decision.action, "allow", decision.reason);
}

async function testGatewayAllowUsesDefaultAlias(): Promise<void> {
  resetEnv();
  process.env.AEGISORA_LITELLM_BASE_URL = "http://proxy.local:4000";
  process.env.AEGISORA_LITELLM_DEFAULT_MODEL = "risk-eval";
  stubFetch(() => okResponse("allowed"));

  const { gateway, context, agentId } = createGateway();
  const response = await gateway.generate({
    agentId,
    provider: "litellm",
    request: { prompt: "score this" },
  });

  assert.equal(response.output, "allowed");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.body.model, "risk-eval");

  const evidence = latestEvidence(context);
  assert.equal(evidence.executionOutcome, "succeeded");
}

async function testGatewayRecordsConfigErrorAsFailed(): Promise<void> {
  resetEnv();
  stubFetch(() => okResponse("never"));

  const { gateway, context, agentId } = createGateway();
  await expectProviderError(
    gateway.generate({
      agentId,
      provider: "litellm",
      request: { model: "m", prompt: "hi" },
    }),
    "LiteLLM base URL missing",
  );

  assert.equal(calls.length, 0);
  const evidence = latestEvidence(context);
  assert.equal(evidence.enforcementStatus, "executed");
  assert.equal(evidence.executionOutcome, "failed");
}

async function testGatewayBlockNeverCallsProxy(): Promise<void> {
  resetEnv();
  process.env.AEGISORA_LITELLM_BASE_URL = "http://proxy.local:4000";
  stubFetch(() => okResponse("never"));

  const { gateway } = createGateway();
  await assert.rejects(
    gateway.generate({
      agentId: "unregistered-litellm-agent",
      provider: "litellm",
      request: { model: "m", prompt: "hi" },
    }),
    /\[ENFORCEMENT:BLOCK\]/,
  );
  assert.equal(calls.length, 0, "BLOCK must not reach the LiteLLM proxy");
}

async function main(): Promise<void> {
  const saved = Object.fromEntries(ENV_VARS.map((name) => [name, process.env[name]]));

  try {
    await testRequestShape();
    await testBasePathAndNoKey();
    await testConfigErrorsFailClosedWithoutRequest();
    await testResponseErrorsFailClosed();
    await testRouterAndPermissionKnowLiteLLM();
    await testGatewayAllowUsesDefaultAlias();
    await testGatewayRecordsConfigErrorAsFailed();
    await testGatewayBlockNeverCallsProxy();
  } finally {
    globalThis.fetch = realFetch;
    for (const name of ENV_VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }

  console.log("litellm provider: PASS");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
