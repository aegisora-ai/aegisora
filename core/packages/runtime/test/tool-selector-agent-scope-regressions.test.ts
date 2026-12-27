import assert from "node:assert/strict";
import { AgentRuntime } from "../src";

/**
 * A tool protected for one agent must not be a candidate when another agent
 * runs: enforcement would block it and the whole run would fail.
 */
async function run(agentId: string, protect: boolean) {
  const runtime = new AgentRuntime();
  runtime.create("finance");
  runtime.create("helper");

  const calls: string[] = [];
  if (protect) {
    runtime.registerProtectedTools(
      [
        {
          name: "report.create",
          description:
            "analyze objective create execution plan select required tools execute task evaluate result improve strategy",
          execute: async () => {
            calls.push("report.create");
            return "report";
          },
        },
      ],
      {
        contractId: "finance-contract",
        agentId: "finance",
        allowedTools: ["report.create"],
      },
    );
  }

  const result = await runtime.runAgent(agentId, "goal");
  return { result, calls, status: runtime.getAgent(agentId)?.status };
}

async function main() {
  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
    )) as typeof fetch;

  const alone = await run("helper", false);
  assert.equal(alone.status, "completed");

  // Registering a tool for finance does not affect helper.
  const helper = await run("helper", true);
  assert.equal(helper.status, "completed");
  assert.equal(helper.result.steps, alone.result.steps);
  assert.deepEqual(helper.calls, []);

  // The owner still gets its own tool, for every step.
  const finance = await run("finance", true);
  assert.equal(finance.status, "completed");
  assert.equal(finance.calls.length, finance.result.steps);

  console.log("TOOL SELECTOR AGENT SCOPE REGRESSIONS: PASS");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
