import assert from "node:assert/strict";
import { AgentRegistry } from "../src/agents";
import { Agent } from "../src/agent/core/agent";
import { CollaborationManager } from "../src/collaboration/collaboration-manager";
import { ProviderManager } from "../src/providers/provider-manager";
import { ProviderRouter } from "../src/providers/provider-router";
import { GeminiProvider } from "../src/providers/gemini-provider";

async function runCollaborationManagerTests() {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "a1", name: "agent-1" }));
  registry.register(new Agent({ id: "a2", name: "agent-2" }));

  let releaseSecondComplete!: () => void;
  let completeCalls = 0;

  const stubEnforcement = {
    enforce: async (req: { metadata?: { operation?: string } }) => {
      if (req.metadata?.operation === "completeTask") {
        completeCalls++;
        if (completeCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseSecondComplete = resolve;
          });
        }
      }
      return { decision: "ALLOW", reason: "ok" };
    },
  };

  const manager = new CollaborationManager(
    registry,
    stubEnforcement as never,
  );

  // 1. Defensive copies prevent external mutation of internal team/task state.
  const team = await manager.createTeam("a1", "core-team", ["a1", "a2"]);
  team.members.push("rogue-agent");
  assert.deepEqual(manager.getTeam(team.id)?.members, ["a1", "a2"]);

  const task = await manager.assignTask("a1", team.id, "a2", "analyze logs");
  task.status = "completed";
  assert.equal(manager.getTask(task.id)?.status, "idle");
  assert.equal(manager.tasksList()[0]?.status, "idle");

  // 2. Concurrent completeTask calls must not both succeed / overwrite result.
  const p1 = manager.completeTask("a2", task.id, "first-result");
  const p2 = manager.completeTask("a2", task.id, "second-result");
  const completedSecond = await p2;
  assert.equal(completedSecond.result, "second-result");

  releaseSecondComplete();
  await assert.rejects(() => p1, /already completed/);
  assert.equal(manager.getTask(task.id)?.result, "second-result");
}

function runProviderManagerTests() {
  const prev = process.env.OPENAI_API_KEY;
  try {
    delete process.env.OPENAI_API_KEY;
    const manager = new ProviderManager(new ProviderRouter());
    assert.equal(manager.available().includes("openai"), false);

    process.env.OPENAI_API_KEY = "sk-test-dynamic";
    assert.equal(manager.available().includes("openai"), true);
  } finally {
    if (prev === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = prev;
    }
  }
}

async function runGeminiProviderTests() {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  try {
    process.env.GEMINI_API_KEY = "gem-test-key";
    let capturedBody: Record<string, unknown> | undefined;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "ok" }] } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const provider = new GeminiProvider();

    const res = await provider.generate({
      model: "gemini-2.5-flash",
      prompt: "hello",
      temperature: 0.2,
      maxTokens: 256,
    });

    assert.equal(res.output, "ok");
    assert.deepEqual(capturedBody?.generationConfig, {
      temperature: 0.2,
      maxOutputTokens: 256,
    });
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
}

async function main() {
  await runCollaborationManagerTests();
  runProviderManagerTests();
  await runGeminiProviderTests();
  console.log("collaboration-providers-regressions.test.ts passed");
}

main();
