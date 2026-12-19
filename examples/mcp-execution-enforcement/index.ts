import assert from "node:assert/strict";

import { AegisoraClient } from "@aegisora/sdk";
import type { ProtectedAegisoraTool } from "@aegisora/sdk";

type McpToolCall = {
  jsonrpc: "2.0";
  id: string;
  method: "tools/call";
  params: {
    name: string;
    arguments?: unknown;
  };
};

const agentId = "mcp-execution-demo-agent";

async function main() {
  const client = new AegisoraClient();
  client.agent({ name: agentId });

  let lookupCalls = 0;
  let shellCalls = 0;

  // Both tools are inside the task contract. The runtime still denies
  // restricted tools such as `shell` before their handler can run.
  const protectedTools = client.protectTools({
    agentId,
    contract: {
      contractId: "mcp-execution-demo-task-v1",
      agentId,
      allowedTools: ["crm.lookup", "shell"],
      maxExecutions: 5,
    },
    tools: [
      {
        name: "crm.lookup",
        description: "Read one customer record by id.",
        preflight(input) {
          if (
            !input ||
            typeof input !== "object" ||
            typeof (input as { customerId?: unknown }).customerId !== "string" ||
            !(input as { customerId: string }).customerId.trim()
          ) {
            throw new Error("customerId is required");
          }
        },
        async execute(input) {
          lookupCalls += 1;
          const { customerId } = input as { customerId: string };
          return { customerId, status: "active" };
        },
      },
      {
        name: "shell",
        description: "Run a local shell command.",
        async execute(input) {
          shellCalls += 1;
          return { executed: input };
        },
      },
    ],
  });

  const toolsByName = new Map<string, ProtectedAegisoraTool>(
    protectedTools.map((tool) => [tool.name, tool]),
  );

  // MCP boundary: every tools/call request is routed through the protected
  // tool wrapper, so Aegisora decides before the handler can execute.
  async function interceptMcpToolCall(
    request: McpToolCall,
  ): Promise<unknown> {
    if (request.jsonrpc !== "2.0" || request.method !== "tools/call") {
      throw new Error("Unsupported MCP request.");
    }

    const tool = toolsByName.get(request.params.name);
    if (!tool) {
      throw new Error(
        `Tool is not available in this task contract: ${request.params.name}`,
      );
    }

    return tool.execute(request.params.arguments ?? {});
  }

  // ALLOW: the runtime authorizes the lookup and the handler runs.
  const allowed = await interceptMcpToolCall({
    jsonrpc: "2.0",
    id: "allow-1",
    method: "tools/call",
    params: {
      name: "crm.lookup",
      arguments: { customerId: "customer-42" },
    },
  });
  assert.deepEqual(allowed, { customerId: "customer-42", status: "active" });
  assert.equal(lookupCalls, 1);
  console.log("ALLOW crm.lookup ->", JSON.stringify(allowed));

  // BLOCK: the runtime rejects the restricted tool and its handler never runs.
  await assert.rejects(
    () =>
      interceptMcpToolCall({
        jsonrpc: "2.0",
        id: "block-1",
        method: "tools/call",
        params: {
          name: "shell",
          arguments: { command: "echo SHOULD_NOT_EXECUTE" },
        },
      }),
    /\[ENFORCEMENT:BLOCK\].*restricted tool: shell/i,
  );
  assert.equal(lookupCalls, 1);
  assert.equal(shellCalls, 0);
  console.log("BLOCK shell -> restricted tool denied before execution");

  const evidence = client.runtimeInstance().getEvidenceByAgent(agentId);
  assert.equal(evidence.length, 2);
  assert.deepEqual(
    evidence.map((record) => record.finalDecision),
    ["ALLOW", "BLOCK"],
  );
  assert.deepEqual(
    evidence.map((record) => record.tool),
    ["crm.lookup", "shell"],
  );
  assert.ok(evidence[0].evidenceId);
  assert.ok(evidence[1].evidenceId);
  assert.equal(evidence[1].enforcementStatus, "prevented");
  console.log(
    `EVIDENCE decisions=${evidence.map((record) => record.finalDecision).join(",")}` +
      ` tools=${evidence.map((record) => record.tool).join(",")}` +
      ` blockStatus=${evidence[1].enforcementStatus}`,
  );
  console.log("MCP_EXECUTION_ENFORCEMENT=PASS");
}

main().catch((error) => {
  console.error("MCP_EXECUTION_ENFORCEMENT=FAIL");
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
