import assert from "node:assert/strict";

import { ApprovalEngine } from "../src/approval";
import { RuntimeContext } from "../src/context/runtime-context";
import { EnforcementGate } from "../src/enforcement";
import { PermissionEngine } from "../src/permissions";
import { AnthropicProvider } from "../src/providers/anthropic-provider";
import { GeminiProvider } from "../src/providers/gemini-provider";
import { GroqProvider } from "../src/providers/groq-provider";
import { OpenAIProvider } from "../src/providers/openai-provider";
import type { ProviderRuntimeContext } from "../src/types/context";

const runtimeCtx: ProviderRuntimeContext = {
  agentId: "agent-provider-test",
  traceId: "trace-provider-test",
  decisionId: "dec-provider-test",
  executionId: "exec-provider-test",
};

async function testProviderUrlEncodingAndSystemPrompt(): Promise<void> {
  const prevEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
  };

  process.env.GEMINI_API_KEY = "test-gemini-key";
  process.env.OPENAI_API_KEY = "test-openai-key";
  process.env.GROQ_API_KEY = "test-groq-key";
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";

  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const stubClient = {
    async post<T>(url: string, body: Record<string, unknown>): Promise<T> {
      calls.push({ url, body });
      return {} as T;
    },
  };

  try {
    const gemini = new GeminiProvider();
    (gemini as unknown as { client: typeof stubClient }).client = stubClient;
    await gemini.generate(
      {
        model: "gemini-2.5-flash?evil=1#frag",
        prompt: "hi",
        systemPrompt: "Be concise.",
      },
      runtimeCtx,
    );

    const geminiCall = calls[0]!;
    assert.ok(
      geminiCall.url.includes(
        `/models/${encodeURIComponent("gemini-2.5-flash?evil=1#frag")}:generateContent?key=test-gemini-key`,
      ),
    );
    assert.deepEqual(geminiCall.body.systemInstruction, {
      parts: [{ text: "Be concise." }],
    });

    const openai = new OpenAIProvider();
    (openai as unknown as { client: typeof stubClient }).client = stubClient;
    await openai.generate(
      { model: "gpt-4.1-mini", prompt: "hi", systemPrompt: "System OAI" },
      runtimeCtx,
    );
    assert.deepEqual(calls[1]!.body.messages, [
      { role: "system", content: "System OAI" },
      { role: "user", content: "hi" },
    ]);

    const groq = new GroqProvider();
    (groq as unknown as { client: typeof stubClient }).client = stubClient;
    await groq.generate(
      { model: "llama-3.1-8b-instant", prompt: "hi", systemPrompt: "System Groq" },
      runtimeCtx,
    );
    assert.deepEqual(calls[2]!.body.messages, [
      { role: "system", content: "System Groq" },
      { role: "user", content: "hi" },
    ]);

    const anthropic = new AnthropicProvider();
    (anthropic as unknown as { client: typeof stubClient }).client = stubClient;
    await anthropic.generate(
      { model: "claude-3-5-sonnet", prompt: "hi", systemPrompt: "System Claude" },
      runtimeCtx,
    );
    assert.equal(calls[3]!.body.system, "System Claude");
    assert.deepEqual(calls[3]!.body.messages, [{ role: "user", content: "hi" }]);
  } finally {
    process.env.GEMINI_API_KEY = prevEnv.GEMINI_API_KEY;
    process.env.OPENAI_API_KEY = prevEnv.OPENAI_API_KEY;
    process.env.GROQ_API_KEY = prevEnv.GROQ_API_KEY;
    process.env.ANTHROPIC_API_KEY = prevEnv.ANTHROPIC_API_KEY;
  }
}

async function testAnthropicTemperatureDefaultsToOmitted(): Promise<void> {
  const prevKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";

  const calls: Array<Record<string, unknown>> = [];
  const stubClient = {
    async post<T>(_url: string, body: Record<string, unknown>): Promise<T> {
      calls.push(body);
      return { content: [{ type: "text", text: "ok" }] } as T;
    },
  };

  try {
    const anthropic = new AnthropicProvider();
    (anthropic as unknown as { client: typeof stubClient }).client = stubClient;

    await anthropic.generate(
      { model: "claude-opus-5-6", prompt: "hi" },
      runtimeCtx,
    );
    assert.equal("temperature" in calls[0]!, false);

    await anthropic.generate(
      { model: "claude-opus-5-6", prompt: "hi", temperature: 0.2 },
      runtimeCtx,
    );
    assert.equal(calls[1]!.temperature, 0.2);
  } finally {
    if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevKey;
  }
}

async function testEnforcementGateConcurrentConsumeFailsClosed(): Promise<void> {
  const context = new RuntimeContext();
  context.agentRegistry.register({
    id: "race-agent",
    name: "Race Agent",
    status: "idle",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const approvals = new ApprovalEngine();
  const gate = new EnforcementGate(
    context,
    new PermissionEngine(),
    approvals,
    undefined,
    {
      workspaceId: "ws-race",
      entitlements: {
        workspaceId: "ws-race",
        plan: {
          planId: "enterprise-race",
          name: "Enterprise Race Test",
          active: true,
        },
        limits: {
          executions: 100,
        },
      },
      usageReader: {
        async getSnapshot() {
          await new Promise((resolve) => setTimeout(resolve, 15));
          return {
            workspaceId: "ws-race",
            executions: 0,
            tokens: 0,
            agents: 0,
            tools: 0,
          };
        },
      },
    },
  );

  const req = {
    agentId: "race-agent",
    resourceType: "tool" as const,
    tool: "echo",
    action: "tool.execute",
    input: { text: "hello" },
  };

  const esc = await gate.enforce({
    ...req,
    metadata: { requiresReview: true },
  });
  assert.equal(esc.decision, "ESCALATE");
  const pending = approvals.list()[0];
  assert.ok(pending);
  const approvalId = pending.approvalId;

  approvals.approve({ approvalId, actorId: "human-reviewer" });

  const [r1, r2] = await Promise.all([
    gate.enforce({ ...req, metadata: { approvalId } }),
    gate.enforce({ ...req, metadata: { approvalId } }),
  ]);

  const decisions = [r1.decision, r2.decision].sort();
  assert.deepEqual(decisions, ["ALLOW", "BLOCK"]);
}

async function main(): Promise<void> {
  await testProviderUrlEncodingAndSystemPrompt();
  await testAnthropicTemperatureDefaultsToOmitted();
  await testEnforcementGateConcurrentConsumeFailsClosed();
  console.log("PASSED: provider-and-gate-consume-regressions.test.ts");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
