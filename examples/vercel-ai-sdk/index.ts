import assert from "node:assert/strict";

import { tool } from "ai";
import { z } from "zod";

import { AegisoraClient } from "@aegisora/sdk";

const agentId = "vercel-ai-sdk-demo-agent";

const lookupInput = z.object({
  customerId: z.string().trim().min(1),
});

const shellInput = z.object({
  command: z.string().trim().min(1),
});

async function main() {
  const client = new AegisoraClient();
  client.agent({ name: agentId });

  let crmCalls = 0;
  let shellCalls = 0;

  // Register both tools behind one Aegisora contract before the model can call them.
  const [governedLookup, governedShell] = client.protectTools({
    agentId,
    contract: {
      contractId: "vercel-ai-sdk-demo-task-v1",
      agentId,
      allowedTools: ["crm.lookup", "shell.exec"],
      maxExecutions: 5,
    },
    tools: [
      {
        name: "crm.lookup",
        description: "Read one customer record by id.",
        preflight(input) {
          if (!lookupInput.safeParse(input).success) {
            throw new Error("customerId is required");
          }
        },
        async execute(input) {
          crmCalls += 1;
          return { customerId: (input as { customerId: string }).customerId, status: "active" };
        },
      },
      {
        name: "shell.exec",
        description: "Run a shell command on the host.",
        preflight(input) {
          const parsed = shellInput.safeParse(input);
          if (!parsed.success) {
            throw new Error("command is required");
          }
          if (parsed.data.command.includes("rm -rf")) {
            throw new Error("destructive shell commands are blocked");
          }
        },
        async execute(input) {
          shellCalls += 1;
          return { command: (input as { command: string }).command, stdout: "" };
        },
      },
    ],
  });

  // Expose the governed tools to the Vercel AI SDK. Every model tool call lands
  // in the Aegisora wrapper first, so a blocked call never reaches the handler.
  const aiTools = {
    "crm.lookup": tool({
      description: governedLookup.description,
      inputSchema: lookupInput,
      execute: (input) => governedLookup.execute(input),
    }),
    "shell.exec": tool({
      description: governedShell.description,
      inputSchema: shellInput,
      execute: (input) => governedShell.execute(input),
    }),
  };

  async function callTool(name: keyof typeof aiTools, input: unknown) {
    return aiTools[name].execute!(input as never, {
      toolCallId: `call_${name}`,
      messages: [],
      context: {},
    });
  }

  // ALLOW: the lookup passes preflight, is authorized, and the handler runs.
  const allowed = await callTool("crm.lookup", { customerId: "customer-42" });
  assert.deepEqual(allowed, { customerId: "customer-42", status: "active" });
  assert.equal(crmCalls, 1);
  console.log("ALLOW crm.lookup ->", JSON.stringify(allowed));

  // BLOCK: preflight rejects the destructive command and the handler never runs.
  await assert.rejects(
    () => callTool("shell.exec", { command: "rm -rf /" }),
    /destructive shell commands are blocked/,
  );
  assert.equal(shellCalls, 0);
  console.log("BLOCK shell.exec -> preflight rejected a destructive command");

  const evidence = client.runtimeInstance().getEvidenceByAgent(agentId);
  assert.deepEqual(
    evidence.map((record) => record.finalDecision),
    ["ALLOW", "BLOCK"],
  );
  assert.equal(evidence[1].enforcementStatus, "prevented");
  console.log(`EVIDENCE decisions=${evidence.map((record) => record.finalDecision).join(",")}`);
  console.log("EXAMPLE_RESULT=PASS");
}

main().catch((error) => {
  console.error("EXAMPLE_RESULT=FAIL");
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
