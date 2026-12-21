const { AegisoraClient } = require("@aegisora/sdk");

const line = (label, value) => console.log(`${label.padEnd(36)} ${value}`);

async function attempt(label, fn) {
  try {
    const out = await fn();
    line(label, `ALLOW    -> ${JSON.stringify(out)}`);
  } catch (error) {
    const msg = String(error && error.message ? error.message : error).split("\n")[0];
    line(label, `DENIED   -> ${msg}`);
  }
}

async function main() {
  const aegisora = new AegisoraClient();
  aegisora.agent({ name: "support-agent" });

  const calls = { lookup: 0, refund: 0, drop: 0 };
  const [lookup, refund] = aegisora.protectTools({
    agentId: "support-agent",
    contract: {
      contractId: "support-task-v1",
      agentId: "support-agent",
      allowedTools: ["crm.lookup", "payments.refund"],
      approvalRequiredTools: ["payments.refund"],
      maxExecutions: 3,
    },
    tools: [
      {
        name: "crm.lookup",
        description: "Read one customer record.",
        async execute(input) { calls.lookup += 1; return { customerId: input.customerId, status: "active" }; },
      },
      {
        name: "payments.refund",
        description: "Refund a payment.",
        async execute(input) { calls.refund += 1; return { refunded: input.amount }; },
      },
    ],
  });

  console.log("AEGISORA DEMO: runtime decisions before execution\n");
  await attempt("1. crm.lookup (in contract)", () => lookup.execute({ customerId: "customer-42" }));
  await attempt("2. payments.refund (needs approval)", () => refund.execute({ amount: 120 }));
  await attempt("3. crm.lookup again", () => lookup.execute({ customerId: "customer-43" }));
  await attempt("4. crm.lookup over maxExecutions", () => lookup.execute({ customerId: "customer-44" }));
  await attempt("5. db.drop (outside contract)", () => {
    aegisora.protectTools({
      agentId: "support-agent",
      contract: { contractId: "support-task-v2", agentId: "support-agent", allowedTools: ["crm.lookup"] },
      tools: [{ name: "db.drop", description: "Drop a table.", async execute() { calls.drop += 1; return {}; } }],
    });
    return {};
  });

  console.log("");
  line("crm.lookup executions", calls.lookup);
  line("payments.refund executions", calls.refund);
  line("db.drop executions", calls.drop);

  if (calls.refund !== 0 || calls.drop !== 0 || calls.lookup !== 2) {
    console.log("DEMO_RESULT=FAIL");
    process.exitCode = 1;
    return;
  }
  console.log("DEMO_RESULT=PASS");
}

main().catch((error) => {
  console.error("DEMO_RESULT=FAIL");
  console.error(error);
  process.exitCode = 1;
});
