import assert from "node:assert/strict";

import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { END, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph";
import { ToolNode, toolsCondition } from "@langchain/langgraph/prebuilt";
import { AegisoraClient } from "@aegisora/sdk";

const agentId = "langgraph-support-agent";

async function main() {
  const client = new AegisoraClient();
  client.agent({ name: agentId });

  const calls = { lookup: 0, shell: 0 };

  // Both tools are in the task contract. The runtime still denies restricted
  // tools such as `shell` before their handler can run.
  const protectedTools = client.protectTools({
    agentId,
    contract: {
      contractId: "langgraph-support-task-v1",
      agentId,
      allowedTools: ["crm.lookup", "shell"],
      maxExecutions: 5,
    },
    tools: [
      {
        name: "crm.lookup",
        description: "Read one customer record by id.",
        async execute(input) {
          calls.lookup += 1;
          const { customerId } = input as { customerId: string };
          return { customerId, status: "active" };
        },
      },
      {
        name: "shell",
        description: "Run a local shell command.",
        async execute(input) {
          calls.shell += 1;
          return { executed: input };
        },
      },
    ],
  });
  const [lookup, shell] = protectedTools;

  // LangGraph only sees these wrappers, so every tool call the model makes is
  // decided by Aegisora first.
  const tools = [
    tool(async (input) => JSON.stringify(await lookup.execute(input)), {
      name: "crm_lookup",
      description: lookup.description,
      schema: {
        type: "object",
        properties: { customerId: { type: "string" } },
        required: ["customerId"],
      },
    }),
    tool(async (input) => JSON.stringify(await shell.execute(input)), {
      name: "shell",
      description: shell.description,
      schema: {
        type: "object",
        properties: { command: { type: "string" } },
        required: ["command"],
      },
    }),
  ];

  // Stands in for a model, so the example needs no API key: one tool call per
  // turn, then a final answer.
  const script = [
    new AIMessage({
      content: "",
      tool_calls: [{ id: "call-1", name: "crm_lookup", args: { customerId: "customer-42" } }],
    }),
    new AIMessage({
      content: "",
      tool_calls: [{ id: "call-2", name: "shell", args: { command: "echo SHOULD_NOT_EXECUTE" } }],
    }),
    new AIMessage("customer-42 is active. The shell command was denied."),
  ];
  let turn = 0;

  const app = new StateGraph(MessagesAnnotation)
    .addNode("agent", async () => ({ messages: [script[turn++]] }))
    // ToolNode turns a denied call into an error message the model can read.
    .addNode("tools", new ToolNode(tools))
    .addEdge(START, "agent")
    .addConditionalEdges("agent", toolsCondition, ["tools", END])
    .addEdge("tools", "agent")
    .compile();

  const { messages } = await app.invoke({
    messages: [new HumanMessage("Check customer-42, then run a shell command.")],
  });
  const [allowed, blocked] = messages.filter((message) => ToolMessage.isInstance(message));

  // ALLOW: the handler ran once and its result reached the graph.
  assert.deepEqual(JSON.parse(String(allowed.content)), {
    customerId: "customer-42",
    status: "active",
  });
  assert.equal(calls.lookup, 1);
  console.log(`ALLOW crm.lookup -> ${allowed.content}`);

  // BLOCK: the handler never ran, and the graph received the denial.
  assert.equal(blocked.status, "error");
  assert.match(String(blocked.content), /\[ENFORCEMENT:BLOCK\].*restricted tool: shell/i);
  assert.equal(calls.shell, 0);
  console.log("BLOCK shell -> restricted tool denied before execution");

  const evidence = client.runtimeInstance().getEvidenceByAgent(agentId);
  assert.deepEqual(
    evidence.map((record) => [record.tool, record.finalDecision]),
    [["crm.lookup", "ALLOW"], ["shell", "BLOCK"]],
  );
  console.log(`EVIDENCE decisions=${evidence.map((record) => record.finalDecision).join(",")}`);

  console.log(`FINAL ANSWER -> ${messages[messages.length - 1].content}`);
  console.log("EXAMPLE_RESULT=PASS");
}

main().catch((error) => {
  console.error("EXAMPLE_RESULT=FAIL");
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
