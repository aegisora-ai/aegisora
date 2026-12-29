const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AegisoraClient, SDKAgent } = require("../dist/index.js");

function stubEnvironment(t, { openaiKey, groqKey }) {
  const originalFetch = globalThis.fetch;
  const originalOpenAIKey = process.env.OPENAI_API_KEY;
  const originalGroqKey = process.env.GROQ_API_KEY;

  if (openaiKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = openaiKey;

  if (groqKey === undefined) delete process.env.GROQ_API_KEY;
  else process.env.GROQ_API_KEY = groqKey;

  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalOpenAIKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenAIKey;
    if (originalGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalGroqKey;
  });
}

function stubProviderFetch(t) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({
      url: String(url),
      body: JSON.parse(init.body),
    });
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
      { status: 200 },
    );
  };
  return calls;
}

test("SDKAgent passes only the configured provider and model keys", () => {
  const calls = [];
  const runtime = {
    createAgent(...args) {
      calls.push(args);
    },
  };

  new SDKAgent(runtime, { name: "plain" });
  new SDKAgent(runtime, { name: "provider-only", provider: "groq" });
  new SDKAgent(runtime, { name: "model-only", model: "gpt-4.1-mini" });
  new SDKAgent(runtime, {
    name: "configured",
    provider: "groq",
    model: "openai/gpt-oss-20b",
  });

  assert.deepEqual(calls, [
    ["plain", undefined],
    ["provider-only", { provider: "groq" }],
    ["model-only", { model: "gpt-4.1-mini" }],
    ["configured", { provider: "groq", model: "openai/gpt-oss-20b" }],
  ]);
});

test("agent.run() uses the configured provider and model", async (t) => {
  stubEnvironment(t, { openaiKey: undefined, groqKey: "groq-dummy" });
  const calls = stubProviderFetch(t);
  const client = new AegisoraClient();
  const agent = client.agent({
    name: "trace-389-groq-agent",
    provider: "groq",
    model: "llama-3.3-70b-versatile",
  });

  const result = await agent.run("hello");

  assert.equal(result.status, "completed");
  assert.equal(calls.length, 6);
  assert.ok(
    calls.every(
      (call) => call.url === "https://api.groq.com/openai/v1/chat/completions",
    ),
  );
  assert.ok(
    calls.every((call) => call.body.model === "llama-3.3-70b-versatile"),
  );
});

test("agent.run() uses the configured provider's default model when model is omitted", async (t) => {
  stubEnvironment(t, { openaiKey: undefined, groqKey: "groq-dummy" });
  const calls = stubProviderFetch(t);
  const client = new AegisoraClient();
  const agent = client.agent({
    name: "trace-389-groq-default-model-agent",
    provider: "groq",
  });

  const result = await agent.run("hello");

  assert.equal(result.status, "completed");
  assert.ok(
    calls.every(
      (call) => call.url === "https://api.groq.com/openai/v1/chat/completions",
    ),
  );
  assert.ok(
    calls.every((call) => call.body.model === "openai/gpt-oss-20b"),
  );
});

test("agent.run() still defaults to openai", async (t) => {
  stubEnvironment(t, { openaiKey: "openai-dummy", groqKey: "groq-dummy" });
  const calls = stubProviderFetch(t);
  const client = new AegisoraClient();
  const agent = client.agent({ name: "trace-389-default-openai-agent" });

  const result = await agent.run("hello");

  assert.equal(result.status, "completed");
  assert.ok(
    calls.every(
      (call) => call.url === "https://api.openai.com/v1/chat/completions",
    ),
  );
  assert.ok(calls.every((call) => call.body.model === "gpt-4.1-mini"));
});

test("agent.run() resume keeps the provider and model saved in pendingAuthorization", async (t) => {
  stubEnvironment(t, { openaiKey: undefined, groqKey: "groq-dummy" });
  const calls = stubProviderFetch(t);
  const client = new AegisoraClient();
  const agentId = "trace-389-resume-agent";
  const agent = client.agent({
    name: agentId,
    provider: "groq",
    model: "llama-3.3-70b-versatile",
  });

  let ran = 0;
  client.protectTools({
    agentId,
    contract: {
      contractId: "trace-389-resume-contract",
      agentId,
      allowedTools: ["refund"],
      approvalRequiredTools: ["refund"],
    },
    tools: [{
      name: "refund",
      description: "Improve strategy by issuing a refund",
      async execute() {
        ran += 1;
        return ran;
      },
    }],
  });

  const runtime = client.runtimeInstance();

  await assert.rejects(
    () => agent.run("x"),
    /\[ENFORCEMENT:ESCALATE\]/,
    "run 1 must escalate for human approval",
  );

  assert.equal(ran, 0);
  assert.equal(calls.length, 6);
  const pendingStep = runtime
    .getState()
    .plannerPlans[0]
    .steps.find((step) => step.pendingAuthorization);
  assert.equal(pendingStep?.pendingAuthorization?.provider, "groq");
  assert.equal(
    pendingStep?.pendingAuthorization?.model,
    "llama-3.3-70b-versatile",
  );

  const [pending] = client.approvals.listPending();
  client.approvals.approve({
    approvalId: pending.approvalId,
    actorId: "reviewer",
  });

  await agent.run("x", pending.approvalId);

  assert.equal(ran, 1, "the approved tool must run exactly once after resuming");
  assert.equal(
    calls.length,
    6,
    "resume must not call the provider again for the pending step",
  );
  const entry = runtime
    .getContext()
    .agentRegistry.getAgent(agentId)
    .recall("step_6");
  const step = JSON.parse(entry.content);
  assert.equal(step.provider, "groq");
  assert.equal(step.model, "llama-3.3-70b-versatile");
});
