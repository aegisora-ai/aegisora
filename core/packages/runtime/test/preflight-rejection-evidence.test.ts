import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EnterpriseAuditLedger,
  EnterpriseEvidenceLedger,
  workspaceId,
} from "@aegisora/core";
import {
  Agent,
  AgentRuntime,
  EnforcementGate,
  PermissionEngine,
  ToolRegistry,
} from "../src/index";
import { RuntimeContext } from "../src/context/runtime-context";
import type { RuntimeTool } from "../src/tools";

test("preflight rejection records BLOCK evidence and decision trace without consuming maxExecutions", async () => {
  const runtime = new AgentRuntime();
  const agentId = "runtime-preflight-evidence-agent";
  runtime.create(agentId);

  let executions = 0;
  let preflights = 0;

  const registered = runtime.registerProtectedTools(
    [
      {
        name: "billing.charge",
        description: "Charge a validated amount.",
        preflight(input) {
          preflights += 1;
          const amount = (input as { amount?: unknown })?.amount;
          if (typeof amount !== "number" || amount <= 0) {
            throw new Error("amount must be a positive number");
          }
        },
        async execute(input) {
          executions += 1;
          return { charged: (input as { amount: number }).amount };
        },
      },
    ],
    {
      contractId: "contract-preflight-1",
      agentId,
      allowedTools: ["billing.charge"],
      maxExecutions: 1,
    },
  );

  assert.equal((registered[0] as RuntimeTool).preflight, undefined);

  await assert.rejects(
    () =>
      runtime.executeRegisteredTool(agentId, "billing.charge", {
        amount: -5,
      }),
    /amount must be a positive number/,
  );

  await assert.rejects(
    () =>
      runtime.executeRegisteredTool(agentId, "billing.charge", {
        amount: 0,
      }),
    /amount must be a positive number/,
  );

  assert.equal(preflights, 2);
  assert.equal(executions, 0);

  const evidenceAfterRejections = runtime.getEvidenceByAgent(agentId);
  const tracesAfterRejections = runtime.getDecisionTraces();
  assert.equal(evidenceAfterRejections.length, 2);
  assert.equal(tracesAfterRejections.length, 2);

  for (let i = 0; i < 2; i += 1) {
    const ev = evidenceAfterRejections[i]!;
    const tr = tracesAfterRejections[i]!;
    assert.equal(ev.finalDecision, "BLOCK");
    assert.equal(ev.enforcementStatus, "prevented");
    assert.equal(ev.executionOutcome, "not_attempted");
    assert.equal(ev.tool, "billing.charge");
    assert.equal(ev.reason, "amount must be a positive number");
    assert.equal(ev.metadata?.preflightRejected, true);
    assert.equal(ev.metadata?.aegisoraTaskContractId, "contract-preflight-1");

    assert.equal(tr.decision, "block");
    assert.equal(tr.enforcementStatus, "prevented");
    assert.equal(tr.executionOutcome, "not_attempted");
    assert.equal(tr.decisionId, ev.decisionId);
    assert.equal(tr.traceId, ev.traceId);
    assert.equal(tr.evidenceId, ev.evidenceId);
  }

  // Budget was not consumed by preflight rejections, so 1 valid execution succeeds.
  const ok = await runtime.executeRegisteredTool(agentId, "billing.charge", {
    amount: 42,
  });
  assert.deepEqual(ok, { charged: 42 });
  assert.equal(executions, 1);

  // Subsequent attempt hits maxExecutions: 1.
  await assert.rejects(
    () =>
      runtime.executeRegisteredTool(agentId, "billing.charge", {
        amount: 99,
      }),
    /execution limit reached/i,
  );
  assert.equal(executions, 1);
});

test("preflight rejection records enterprise audit and evidence with non-empty fallback reason", async () => {
  const context = new RuntimeContext();
  const agentId = "runtime-preflight-enterprise-agent";
  context.lifecycle.create(new Agent({ id: agentId, name: agentId }));

  const token = Symbol("exec");
  const tools = new ToolRegistry(token);
  const permissions = new PermissionEngine(tools, context.agentRegistry);
  const gate = new EnforcementGate(context, permissions);
  tools.setEnforcementGate(gate);

  const wsId = workspaceId("ws-preflight-audit");
  const auditLedger = new EnterpriseAuditLedger();
  const evidenceLedger = new EnterpriseEvidenceLedger();

  gate.configureEnterpriseAudit({
    workspaceId: wsId,
    writer: auditLedger,
  });
  gate.configureEnterpriseEvidence({
    workspaceId: wsId,
    writer: evidenceLedger,
  });

  tools.registerProtectedTools(
    [
      {
        name: "docs.publish",
        description: "Publish a document.",
        async preflight() {
          // Intentionally empty error message to verify ledger non-empty reason invariant.
          throw new Error("   ");
        },
        async execute() {
          return "published";
        },
      },
    ],
    {
      contractId: "contract-preflight-ent",
      agentId,
      allowedTools: ["docs.publish"],
    },
  );

  await assert.rejects(() =>
    tools.authorize(agentId, "docs.publish", { docId: "d1" }),
  );

  const auditRecords = auditLedger.listForWorkspace(wsId);
  const evidenceRecords = evidenceLedger.listForWorkspace(wsId);

  assert.equal(auditRecords.length, 1);
  assert.equal(evidenceRecords.length, 1);
  assert.equal(auditRecords[0]!.decision, "BLOCK");
  assert.equal(auditRecords[0]!.enforcementStatus, "prevented");
  assert.equal(auditRecords[0]!.reason, "Tool preflight rejected request.");
  assert.equal(evidenceRecords[0]!.finalDecision, "BLOCK");
  assert.equal(evidenceRecords[0]!.enforcementStatus, "prevented");
  assert.equal(evidenceRecords[0]!.reason, "Tool preflight rejected request.");
  assert.equal(auditRecords[0]!.evidenceId, evidenceRecords[0]!.evidenceId);
  assert.equal(auditRecords[0]!.decisionId, evidenceRecords[0]!.decisionId);
});

test("async preflight still enforces maxExecutions atomically under concurrency", async () => {
  const runtime = new AgentRuntime();
  const agentId = "runtime-async-preflight-concurrency";
  runtime.create(agentId);

  let executions = 0;

  runtime.registerProtectedTools(
    [
      {
        name: "kv.write",
        description: "Write a key.",
        async preflight(input) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          if (!(input as { ok?: boolean })?.ok) {
            throw new Error("rejected by async preflight");
          }
        },
        async execute() {
          executions += 1;
          return "written";
        },
      },
    ],
    {
      contractId: "contract-async-preflight",
      agentId,
      allowedTools: ["kv.write"],
      maxExecutions: 1,
    },
  );

  // One bad preflight + two concurrent valid calls with maxExecutions=1.
  const results = await Promise.allSettled([
    runtime.executeRegisteredTool(agentId, "kv.write", { ok: false }),
    runtime.executeRegisteredTool(agentId, "kv.write", { ok: true }),
    runtime.executeRegisteredTool(agentId, "kv.write", { ok: true }),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 2);
  assert.equal(executions, 1);

  const evidence = runtime.getEvidenceByAgent(agentId);
  assert.ok(
    evidence.some(
      (e) =>
        e.finalDecision === "BLOCK" &&
        e.reason === "rejected by async preflight" &&
        e.metadata?.preflightRejected === true,
    ),
  );
});
