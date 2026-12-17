"use strict";

const readline = require("node:readline");

let AegisoraClient;
try {
  ({ AegisoraClient } = require("../../core/packages/sdk/dist/index.js"));
} catch (error) {
  if (error && error.code === "MODULE_NOT_FOUND") {
    console.error(
      "Could not load @aegisora/sdk build output (core/packages/sdk/dist/index.js). Run `pnpm build` from the repository root first.",
    );
    process.exit(1);
  }
  throw error;
}

const AGENT_ID = "support-refund-agent";
const ACTOR_ID = "terminal-operator";

function promptApproval(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    let settled = false;

    rl.question(promptText, (answer) => {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(answer);
    });

    rl.once("close", () => {
      if (settled) return;
      settled = true;
      resolve("");
    });
  });
}

function printPendingApproval(pending, fallbackInput) {
  const preview = pending.preview || {};
  const previewInput = preview.input !== undefined ? preview.input : fallbackInput;

  console.log("\nPending approval:");
  console.log(`  Approval ID : ${pending.approvalId}`);
  console.log(`  Agent       : ${pending.agentId}`);
  console.log(`  Action      : ${preview.tool || pending.action}`);
  console.log(`  Status      : ${pending.status}`);
  console.log(`  Expires At  : ${pending.expiresAt}`);
  if (preview.truncated) {
    console.log("  Warning     : Preview content was truncated.");
  }
  console.log("  Input       :");
  for (const line of JSON.stringify(previewInput, null, 2).split("\n")) {
    console.log(`    ${line}`);
  }
  console.log("");
}

async function main() {
  const client = new AegisoraClient();
  client.agent({ name: AGENT_ID });

  let refundCalls = 0;
  const [issueRefund] = client.protectTools({
    agentId: AGENT_ID,
    contract: {
      contractId: "task-terminal-approval-v1",
      agentId: AGENT_ID,
      allowedTools: ["billing.issue_refund"],
      approvalRequiredTools: ["billing.issue_refund"],
      maxExecutions: 5,
    },
    tools: [
      {
        name: "billing.issue_refund",
        description: "Issue a customer refund to the original payment method.",
        async execute(payload) {
          refundCalls += 1;
          return {
            refundId: `rfnd_${refundCalls}`,
            customerId: payload.customerId,
            amountEur: payload.amountEur,
            reason: payload.reason,
            status: "processed",
          };
        },
      },
    ],
  });

  const input = {
    customerId: "customer-42",
    amountEur: 49.9,
    reason: "Duplicate monthly charge",
  };

  const beforeIds = new Set(
    client.approvals.listPending().map((item) => item.approvalId),
  );

  try {
    await issueRefund.execute(input);
    throw new Error("Expected billing.issue_refund to escalate for human approval.");
  } catch (error) {
    const message = String((error && error.message) || error);
    if (!/ENFORCEMENT:ESCALATE/i.test(message)) {
      throw error;
    }
    console.log(`Initial attempt escalated: ${message}`);
  }

  const pending = client.approvals
    .listPending()
    .find((item) => !beforeIds.has(item.approvalId));
  if (!pending) {
    throw new Error("No pending approval was recorded after ESCALATE.");
  }

  printPendingApproval(pending, input);

  const answer = await promptApproval("Approve execution? (y/n): ");
  if (!process.stdin.isTTY) {
    process.stdout.write("\n");
  }

  const approved = /^(y|yes)$/i.test(String(answer).trim());
  const approvalId = pending.approvalId;

  if (approved) {
    const resolution = client.approvals.approve({
      approvalId,
      actorId: ACTOR_ID,
    });
    console.log(
      `Approval decision: ${resolution.status} by ${resolution.approvedBy} (${approvalId})`,
    );

    const result = await issueRefund.execute(input, { approvalId });
    console.log("\nExecution result:");
    console.log(JSON.stringify(result, null, 2));
  } else {
    const resolution = client.approvals.reject({
      approvalId,
      actorId: ACTOR_ID,
      reason: "Rejected in terminal",
    });
    console.log(
      `Approval decision: ${resolution.status} by ${resolution.rejectedBy} (${resolution.rejectionReason})`,
    );

    try {
      await issueRefund.execute(input, { approvalId });
      throw new Error("Expected resume with a rejected approval to be blocked.");
    } catch (error) {
      const message = String((error && error.message) || error);
      if (!/ENFORCEMENT:BLOCK/i.test(message)) {
        throw error;
      }
      console.log(`Resume blocked: ${message}`);
    }
    console.log(`Tool executions: ${refundCalls}`);
  }

  const evidence = client.runtimeInstance().getEvidence();
  console.log(`\nEvidence records (${evidence.length}):`);
  console.log(JSON.stringify(evidence, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
