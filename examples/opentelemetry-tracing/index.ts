import assert from "node:assert/strict";

import { SpanStatusCode, type Attributes, type Tracer } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";

import { AegisoraClient } from "@aegisora/sdk";

const agentId = "otel-demo-agent";
const contractId = "otel-demo-task-v1";

type EvidenceRecord = ReturnType<
  ReturnType<AegisoraClient["runtimeInstance"]>["getEvidenceByAgent"]
>[number];

type GovernedTool = {
  name: string;
  execute(input: unknown): Promise<unknown>;
};

// Only identifiers and decision outcomes become span attributes. Tool inputs,
// tool outputs and the free-text `reason` stay out of the trace because they
// can carry user data or secrets.
function decisionAttributes(record: EvidenceRecord): Attributes {
  const metadata = record.metadata ?? {};
  const attributes: Attributes = {
    "aegisora.agent.id": record.agentId,
    "aegisora.request.id": record.traceId,
    "aegisora.decision.id": record.decisionId,
    "aegisora.evidence.id": record.evidenceId,
    "aegisora.decision": record.finalDecision,
    "aegisora.enforcement.status": record.enforcementStatus,
    "aegisora.risk.score": record.riskScore,
  };

  if (record.tool !== undefined) {
    attributes["aegisora.tool.name"] = record.tool;
  }
  if (typeof metadata.aegisoraTaskContractId === "string") {
    attributes["aegisora.policy.id"] = metadata.aegisoraTaskContractId;
  }
  if (typeof metadata.aegisoraTaskContractVersion === "string") {
    attributes["aegisora.policy.version"] = metadata.aegisoraTaskContractVersion;
  }
  if (typeof metadata.approvalId === "string") {
    attributes["aegisora.approval.id"] = metadata.approvalId;
  }

  return attributes;
}

async function tracedCall(
  tracer: Tracer,
  client: AegisoraClient,
  governedTool: GovernedTool,
  input: unknown,
) {
  const span = tracer.startSpan(`aegisora.tool ${governedTool.name}`);
  const evidenceBefore = client.runtimeInstance().getEvidenceByAgent(agentId).length;

  try {
    const result = await governedTool.execute(input);
    span.setStatus({ code: SpanStatusCode.OK });
    return result;
  } catch (error) {
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  } finally {
    // Each governed call records one evidence record for its decision.
    const [record] = client.runtimeInstance().getEvidenceByAgent(agentId).slice(evidenceBefore);
    if (record !== undefined) {
      span.setAttributes(decisionAttributes(record));
    }
    span.end();
  }
}

async function main() {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  const tracer = provider.getTracer("aegisora-example-opentelemetry-tracing");

  const client = new AegisoraClient();
  client.agent({ name: agentId });

  let lookupCalls = 0;
  let shellCalls = 0;
  let refundCalls = 0;

  const [lookup, shell, refund] = client.protectTools({
    agentId,
    contract: {
      contractId,
      agentId,
      allowedTools: ["crm.lookup", "shell.exec", "billing.refund"],
      approvalRequiredTools: ["billing.refund"],
      maxExecutions: 5,
    },
    tools: [
      {
        name: "crm.lookup",
        description: "Read one customer record by id.",
        async execute(input) {
          lookupCalls += 1;
          return { customerId: (input as { customerId: string }).customerId, status: "active" };
        },
      },
      {
        name: "shell.exec",
        description: "Run a shell command on the host.",
        preflight(input) {
          if (String((input as { command?: unknown }).command).includes("rm -rf")) {
            throw new Error("destructive shell commands are blocked");
          }
        },
        async execute() {
          shellCalls += 1;
          return { stdout: "" };
        },
      },
      {
        name: "billing.refund",
        description: "Issue a refund to a customer.",
        async execute() {
          refundCalls += 1;
          return { status: "processed" };
        },
      },
    ],
  });

  // ALLOW: the lookup is authorized and its handler runs.
  await tracedCall(tracer, client, lookup, { customerId: "customer-42" });
  // BLOCK: preflight rejects the destructive command before the handler runs.
  await tracedCall(tracer, client, shell, { command: "rm -rf /" });
  // ESCALATE: the refund needs human approval, so the handler does not run yet.
  await tracedCall(tracer, client, refund, { customerId: "customer-42", amount: 120 });

  await provider.forceFlush();
  const spans = exporter.getFinishedSpans();

  assert.equal(lookupCalls, 1);
  assert.equal(shellCalls, 0);
  assert.equal(refundCalls, 0);

  assert.deepEqual(
    spans.map((span) => span.attributes["aegisora.decision"]),
    ["ALLOW", "BLOCK", "ESCALATE"],
  );
  assert.deepEqual(
    spans.map((span) => span.status.code),
    [SpanStatusCode.OK, SpanStatusCode.ERROR, SpanStatusCode.ERROR],
  );

  const evidence = client.runtimeInstance().getEvidenceByAgent(agentId);
  spans.forEach((span, index) => {
    assert.equal(span.attributes["aegisora.decision.id"], evidence[index].decisionId);
    assert.equal(span.attributes["aegisora.request.id"], evidence[index].traceId);
    assert.equal(span.attributes["aegisora.agent.id"], agentId);
    assert.equal(span.attributes["aegisora.policy.id"], contractId);
  });
  assert.equal(spans[1].attributes["aegisora.enforcement.status"], "prevented");
  assert.equal(spans[2].attributes["aegisora.enforcement.status"], "escalated");
  assert.equal(typeof spans[2].attributes["aegisora.approval.id"], "string");

  // Tool inputs must not leak into the exported trace.
  const exported = JSON.stringify(spans.map((span) => span.attributes));
  assert.ok(!exported.includes("customer-42"));
  assert.ok(!exported.includes("rm -rf"));

  for (const span of spans) {
    const attributes = span.attributes;
    console.log(
      `SPAN ${span.name} decision=${attributes["aegisora.decision"]} ` +
        `enforcement=${attributes["aegisora.enforcement.status"]} ` +
        `policy=${attributes["aegisora.policy.id"]}@${attributes["aegisora.policy.version"]}`,
    );
  }
  console.log("EXAMPLE_RESULT=PASS");

  await provider.shutdown();
}

main().catch((error) => {
  console.error("EXAMPLE_RESULT=FAIL");
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
