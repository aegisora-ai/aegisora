import assert from "node:assert/strict";

import { AgentRuntime } from "../src/agent/runtime/agent-runtime";

async function runConcurrentRunTests() {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
    )) as typeof fetch;

  try {
    const runtime = new AgentRuntime();
    runtime.createAgent("agent-a");
    runtime.createAgent("agent-b");

    // Different agents on one runtime can run at the same time.
    const [a, b] = await Promise.all([
      runtime.runAgent("agent-a", "goal one"),
      runtime.runAgent("agent-b", "goal two"),
    ]);
    assert.equal(a.success, true);
    assert.equal(b.success, true);
    assert.equal(runtime.getAgent("agent-a")?.status, "completed");
    assert.equal(runtime.getAgent("agent-b")?.status, "completed");
    assert.equal(runtime.getState().loop.status, "completed");

    // The same agent still cannot be run twice at once.
    runtime.createAgent("agent-c");
    const [first, second] = await Promise.allSettled([
      runtime.runAgent("agent-c", "goal one"),
      runtime.runAgent("agent-c", "goal two"),
    ]);
    assert.equal(first.status, "fulfilled");
    assert.equal(second.status, "rejected");
    assert.equal(runtime.getAgent("agent-c")?.status, "completed");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalKey;
    }
  }

  console.log("PASS: concurrent agent runs");
}

runConcurrentRunTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
