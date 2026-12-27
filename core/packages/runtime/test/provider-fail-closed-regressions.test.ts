import assert from "node:assert/strict";

import { RuntimeContext } from "../src/context/runtime-context";
import { ProviderError } from "../src/errors/provider-error";
import { AnthropicProvider } from "../src/providers/anthropic-provider";
import { GeminiProvider } from "../src/providers/gemini-provider";
import { GroqProvider } from "../src/providers/groq-provider";
import { OpenAIProvider } from "../src/providers/openai-provider";
import { ProviderClient } from "../src/providers/provider-client";
import { ProviderExecutionGateway } from "../src/providers/provider-execution-gateway";
import { ProviderRouter } from "../src/providers/provider-router";
import type { ProviderRuntimeContext } from "../src/types/context";

const KEY_VARS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "AEGISORA_PROVIDER_TIMEOUT_MS",
] as const;

const runtimeCtx: ProviderRuntimeContext = {
  agentId: "agent-fail-closed",
  traceId: "trace-fail-closed",
  decisionId: "dec-fail-closed",
  executionId: "exec-fail-closed",
};

const realFetch = globalThis.fetch;
let fetchCalls = 0;

function stubFetch(impl: (url: string, init: RequestInit) => Promise<Response>): void {
  globalThis.fetch = ((url: string, init: RequestInit) => {
    fetchCalls++;
    return impl(url, init);
  }) as typeof fetch;
}

function hangingFetch(_url: string, init: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    // AbortSignal.timeout() is unref'd; a real socket would keep the process alive.
    const keepAlive = setTimeout(() => reject(new Error("timeout never fired")), 10_000);
    init.signal?.addEventListener("abort", () => {
      clearTimeout(keepAlive);
      reject(init.signal?.reason);
    });
  });
}

async function testMissingKeyThrowsWithoutRequest(): Promise<void> {
  stubFetch(async () => new Response("{}"));
  fetchCalls = 0;

  const providers = [
    new OpenAIProvider(),
    new AnthropicProvider(),
    new GeminiProvider(),
    new GroqProvider(),
  ];

  for (const provider of providers) {
    await assert.rejects(
      provider.generate({ model: "m", prompt: "hi" }, runtimeCtx),
      (error: unknown) => {
        assert.ok(error instanceof ProviderError, `${provider.name} must throw ProviderError`);
        assert.equal(error.provider, provider.name);
        assert.match(error.message, /API key missing/);
        return true;
      },
    );
  }

  assert.equal(fetchCalls, 0, "a missing key must not send a request");
}

async function testGatewayRecordsMissingKeyAsFailed(): Promise<void> {
  stubFetch(async () => new Response("{}"));
  fetchCalls = 0;

  const context = new RuntimeContext();
  const token = Symbol("fail-closed");
  const gateway = new ProviderExecutionGateway(
    context,
    new ProviderRouter(token),
    undefined,
    undefined,
    token,
  );

  const agentId = "fail-closed-agent";
  context.agentRegistry.register({
    id: agentId,
    name: "Fail Closed Agent",
    status: "idle",
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  await assert.rejects(
    gateway.generate({
      agentId,
      provider: "openai",
      request: { model: "gpt-4.1-mini", prompt: "hello" },
    }),
    ProviderError,
  );

  assert.equal(fetchCalls, 0);

  const evidence = context.evidenceStore.getAll();
  const latest = evidence[evidence.length - 1] as unknown as Record<string, unknown>;

  assert.ok(latest, "the attempt must leave evidence");
  assert.equal(latest.enforcementStatus, "executed");
  assert.equal(latest.executionOutcome, "failed");
}

async function testClientTimeoutThrowsProviderError(): Promise<void> {
  stubFetch(hangingFetch);

  const client = new ProviderClient("openai");
  const started = Date.now();

  await assert.rejects(
    client.post("https://provider.invalid/v1", {}, {}, 20),
    (error: unknown) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.provider, "openai");
      assert.equal(error.message, "Provider request timed out after 20ms");
      return true;
    },
  );

  assert.ok(Date.now() - started < 5_000, "timeout must cut the request off");
}

async function testClientTimeoutReadsEnv(): Promise<void> {
  stubFetch(hangingFetch);
  process.env.AEGISORA_PROVIDER_TIMEOUT_MS = "25";

  await assert.rejects(
    new ProviderClient("groq").post("https://provider.invalid/v1", {}, {}),
    /Provider request timed out after 25ms/,
  );

  delete process.env.AEGISORA_PROVIDER_TIMEOUT_MS;
}

async function testClientTimeoutAbove32BitLimitDoesNotAbortImmediately(): Promise<void> {
  // Node timers fire after 1ms when the delay does not fit in a signed 32-bit
  // integer, so an oversized timeout used to abort every request at once.
  stubFetch((_url, init) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => resolve(new Response(JSON.stringify({ ok: true }))),
        50,
      );
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(init.signal?.reason);
      });
    }),
  );

  process.env.AEGISORA_PROVIDER_TIMEOUT_MS = "3000000000";
  try {
    assert.deepEqual(
      await new ProviderClient("openai").post("https://provider.invalid/v1", {}, {}),
      { ok: true },
    );
  } finally {
    delete process.env.AEGISORA_PROVIDER_TIMEOUT_MS;
  }

  assert.deepEqual(
    await new ProviderClient("openai").post(
      "https://provider.invalid/v1",
      {},
      {},
      3_000_000_000,
    ),
    { ok: true },
  );
}

async function testClientInvalidExplicitTimeoutUsesDefault(): Promise<void> {
  // 0, negative and NaN fall back to the default timeout, the same as the env
  // value; Infinity is capped. Before, 0 aborted at once and the others threw
  // outside the try. The response is delayed so a 0ms timeout would abort it.
  stubFetch((_url, init) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => resolve(new Response(JSON.stringify({ ok: true }))),
        20,
      );
      init.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(init.signal?.reason);
      });
    }),
  );

  for (const timeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(
      await new ProviderClient("openai").post(
        "https://provider.invalid/v1",
        {},
        {},
        timeoutMs,
      ),
      { ok: true },
      `timeoutMs=${timeoutMs}`,
    );
  }
}

async function testClientErrorsDoNotEchoUrlOrKey(): Promise<void> {
  stubFetch(async (url) => {
    throw new TypeError(`fetch failed: ${url}`);
  });

  await assert.rejects(
    new ProviderClient("gemini").post(
      "https://provider.invalid/v1?key=secret-key-value",
      {},
      {},
      1_000,
    ),
    (error: unknown) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.message, "Provider request failed");
      assert.ok(!error.message.includes("secret-key-value"));
      return true;
    },
  );

  stubFetch(async () => new Response("nope", { status: 500 }));

  await assert.rejects(
    new ProviderClient("anthropic").post("https://provider.invalid/v1", {}, {}, 1_000),
    (error: unknown) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.message, "Provider request failed: 500");
      return true;
    },
  );
}

async function main(): Promise<void> {
  const saved = Object.fromEntries(KEY_VARS.map((name) => [name, process.env[name]]));
  for (const name of KEY_VARS) delete process.env[name];

  try {
    await testMissingKeyThrowsWithoutRequest();
    await testGatewayRecordsMissingKeyAsFailed();
    await testClientTimeoutThrowsProviderError();
    await testClientTimeoutReadsEnv();
    await testClientTimeoutAbove32BitLimitDoesNotAbortImmediately();
    await testClientInvalidExplicitTimeoutUsesDefault();
    await testClientErrorsDoNotEchoUrlOrKey();
  } finally {
    globalThis.fetch = realFetch;
    for (const name of KEY_VARS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }

  console.log("provider fail-closed regressions: PASS");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
