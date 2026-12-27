import assert from "node:assert/strict";

import { AgentRuntime } from "../src/agent/runtime/agent-runtime";

async function main() {
  console.log("");
  console.log("==================================================");
  console.log(" TRACE 332 - TOOL SELECTOR AGENT SCOPING");
  console.log("==================================================");

  const runtime = new AgentRuntime();

  runtime.createAgent("finance");
  runtime.createAgent("helper");

  const internal = runtime as any;
  const selector = internal.selector;

  console.log("");
  console.log("=== 332A - UNSCOPED SELECTION SEES EVERY TOOL ===");

  runtime.registerProtectedTools(
    [
      {
        name: "report.create",
        description: "Create a report",
        execute: async () => 1,
      },
    ],
    {
      contractId: "k",
      agentId: "finance",
      allowedTools: ["report.create"],
    },
  );

  const unscoped = selector.select("create report");

  console.log("Unscoped selection:", unscoped.tool.name);

  assert.equal(
    unscoped.tool.name,
    "report.create",
    "Sanity check: report.create is the highest-scoring tool for this goal",
  );

  console.log("");
  console.log("=== 332B - HELPER-SCOPED SELECTION MUST NOT SEE FINANCE'S TOOL ===");

  const scopedToHelper = selector.select("create report", "helper");

  console.log("Helper-scoped selection:", scopedToHelper.tool.name);

  assert.equal(
    scopedToHelper.tool.name,
    "echo",
    "helper must not be able to select finance's protected tool",
  );

  console.log("");
  console.log("=== 332C - FINANCE-SCOPED SELECTION STILL SEES ITS OWN TOOL ===");

  const scopedToFinance = selector.select("create report", "finance");

  console.log("Finance-scoped selection:", scopedToFinance.tool.name);

  assert.equal(
    scopedToFinance.tool.name,
    "report.create",
    "finance must still be able to select its own protected tool",
  );

  console.log("");
  console.log("=== 332D - END-TO-END: helper.run() NEVER AUTHORIZES FINANCE'S TOOL ===");

  process.env.OPENAI_API_KEY = "dummy";
  (globalThis as any).fetch = async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));

  try {
    await runtime.runAgent("helper", "create report");
    console.log("helper.run() outcome: succeeded");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log("helper.run() outcome:", message);
    assert.ok(
      !message.includes("Protected tool contract agent mismatch"),
      "helper's run must not even attempt finance's protected tool",
    );
  }

  console.log("");
  console.log("==================================================");
  console.log(" TRACE 332 COMPLETE - ALL ASSERTIONS PASSED");
  console.log("==================================================");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
