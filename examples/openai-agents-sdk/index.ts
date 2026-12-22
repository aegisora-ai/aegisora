import assert from "node:assert/strict";

import { RunContext, tool } from "@openai/agents";
import { z } from "zod";

import { AegisoraClient } from "@aegisora/sdk";

const agentId = "openai-agents-sdk-demo-agent";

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
      contractId: "openai-agents-sdk-demo-task-v1",
      agentId,
      allowedTools: ["crm.lookup", "shell"],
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
        name: "shell",
        description: "Run a shell command on the host.",
        preflight(input) {
          if (!shellInput.safeParse(input).success) {
            throw new Error("command is required");
          }
        },
        async execute(input) {
          shellCalls += 1;
          return { command: (input as { command: string }).command, stdout: "" };
        },
      },
    ],
  });

  // Expose the governed tools through the OpenAI Agents SDK. Every model tool
  // call lands in the Aegisora wrapper first, so a blocked call never reaches
  // the handler. Enforcement errors are rethrown instead of being returned to
  // the model as text, so a BLOCK fails closed for the caller.
  const rethrowEnforcementError = (_context: unknown, error: unknown): never => {
    throw error;
  };

  const crmLookupTool = tool({
    name: governedLookup.name,
    description: governedLookup.description,
    parameters: lookupInput,
    errorFunction: rethrowEnforcementError,
    execute: (input) => governedLookup.execute(input),
  });

  const shellTool = tool({
    name: governedShell.name,
    description: governedShell.description,
    parameters: shellInput,
    errorFunction: rethrowEnforcementError,
    execute: (input) => governedShell.execute(input),
  });

  const runContext = new RunContext();

  // ALLOW: the lookup passes preflight, is authorized, and the handler runs.
  const allowed = await crmLookupTool.invoke(
    runContext,
    JSON.stringify({ customerId: "customer-42" }),
  );
  assert.deepEqual(allowed, { customerId: "customer-42", status: "active" });
  assert.equal(crmCalls, 1);
  console.log("ALLOW crm.lookup ->", JSON.stringify(allowed));

  // BLOCK: the runtime denies the restricted shell tool before its handler runs.
  await assert.rejects(
    () => shellTool.invoke(runContext, JSON.stringify({ command: "echo SHOULD_NOT_EXECUTE" })),
    /\[ENFORCEMENT:BLOCK\].*restricted tool: shell/i,
  );
  assert.equal(shellCalls, 0);
  console.log("BLOCK shell -> restricted tool denied before execution");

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
