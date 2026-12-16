import assert from "node:assert/strict";

import { tool } from "@langchain/core/tools";
import { z } from "zod";

import { AegisoraClient } from "@aegisora/sdk";

const agentId = "langchainjs-demo-agent";

async function main() {
  const client = new AegisoraClient();
  client.agent({ name: agentId });

  let handlerCalls = 0;

  const lookupInput = z.object({
    customerId: z.string().trim().min(1),
  });

  // A regular LangChain.js tool owns the CRM lookup.
  const lookupCustomer = tool(
    async ({ customerId }) => {
      handlerCalls += 1;
      return { customerId, status: "active" };
    },
    {
      name: "crm.lookup",
      description: "Read one customer record by id.",
      schema: lookupInput,
    },
  );

  // Register the LangChain.js tool behind the Aegisora execution boundary.
  const [governedLookup] = client.protectTools({
    agentId,
    contract: {
      contractId: "langchainjs-demo-task-v1",
      agentId,
      allowedTools: [lookupCustomer.name],
      maxExecutions: 5,
    },
    tools: [
      {
        name: lookupCustomer.name,
        description: lookupCustomer.description,
        preflight(input) {
          if (!lookupInput.safeParse(input).success) {
            throw new Error("customerId is required");
          }
        },
        async execute(input) {
          return lookupCustomer.invoke(input as { customerId: string });
        },
      },
    ],
  });

  // ALLOW: preflight passes, the runtime authorizes the call and the handler runs.
  const allowed = await governedLookup.execute({ customerId: "customer-42" });
  assert.deepEqual(allowed, { customerId: "customer-42", status: "active" });
  assert.equal(handlerCalls, 1);
  console.log("ALLOW crm.lookup ->", JSON.stringify(allowed));

  // BLOCK: preflight rejects the input and the LangChain.js handler never runs.
  await assert.rejects(
    () => governedLookup.execute({ customerId: "  " }),
    /customerId is required/,
  );
  assert.equal(handlerCalls, 1);
  console.log("BLOCK crm.lookup -> preflight rejected an empty customerId");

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
