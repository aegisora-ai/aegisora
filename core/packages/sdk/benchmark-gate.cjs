const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { AegisoraClient } = require("./dist/index.js");

const warmup = 10;
const batchSize = 50;
const scenarios = [
  { label: "Allowed read", name: "mail.read", input: { id: "42" } },
  { label: "Escalated send", name: "mail.send", input: { to: "team@example.org" },
    rejection: /ENFORCEMENT:ESCALATE/ },
  { label: "Preflight rejection", name: "mail.send", input: {},
    rejection: /Recipient required/ },
];

async function measure({ label, name, input, rejection }) {
  const samples = [];
  // Fresh runtimes keep each batch below the default 100 calls per minute.
  for (let batch = 0; batch < 4; batch++) {
    const client = new AegisoraClient();
    const agentId = "benchmark";
    client.agent({ name: agentId });
    let calls = 0;
    const [tool] = client.protectTools({
      agentId,
      contract: {
        contractId: "mail-task",
        agentId,
        allowedTools: [name],
        approvalRequiredTools: name === "mail.send" ? [name] : [],
      },
      tools: [{
        name,
        description: "Local mail benchmark",
        preflight(args) {
          if (name === "mail.send" && !args.to) throw new Error("Recipient required");
        },
        execute() {
          calls++;
          return "ok";
        },
      }],
    });

    // Exclude setup, ten warm-up calls per batch and outcome assertions.
    for (let i = -warmup; i < batchSize; i++) {
      let result, error;
      const start = performance.now();
      try {
        result = await tool.execute(input);
      } catch (cause) {
        error = cause;
      }
      const elapsed = performance.now() - start;
      if (rejection) assert.match(error?.message, rejection);
      else {
        assert.ifError(error);
        assert.equal(result, "ok");
      }
      if (i >= 0) samples.push(elapsed);
    }
    assert.equal(calls, rejection ? 0 : warmup + batchSize);
  }

  samples.sort((a, b) => a - b);
  const percentile = p => samples[Math.ceil(samples.length * p / 100) - 1].toFixed(3);
  console.log(`${label} (n=${samples.length}) p50=${percentile(50)} ms p95=${percentile(95)} ms p99=${percentile(99)} ms`);
}

async function main() {
  for (const scenario of scenarios) await measure(scenario);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
