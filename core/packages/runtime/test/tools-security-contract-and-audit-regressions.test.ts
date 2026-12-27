import assert from "node:assert/strict";
import { evaluateToolSecurity } from "../src/tools/security/types";
import { ToolRegistry } from "../src/tools/tool-registry";
import { RuntimeContext } from "../src/context/runtime-context";
import { Agent } from "../src/agent/core/agent";
import { EnforcementGate } from "../src/enforcement/enforcement-gate";
import { EnterpriseAuditRuntimeBridge } from "../src/enforcement/enterprise-audit-bridge";
import { EnterpriseEvidenceRuntimeBridge } from "../src/enforcement/enterprise-evidence-bridge";

function runToolSecurityTests() {
  const baseContext = {
    toolId: "echo",
    action: "tool.execute",
    workspaceId: "ws-1",
    agentId: "agent-1",
    traceId: "trace-1",
    decisionId: "dec-1",
    executionId: "exec-1",
    evidenceId: "ev-1",
    riskScore: 80,
  };

  // 1. Non-finite maxRiskScore must fail closed (BLOCK), not allow.
  const nanPolicy = evaluateToolSecurity(baseContext, {
    workspaceId: "ws-1",
    allowedToolIds: ["echo"],
    maxRiskScore: Number.NaN,
  });
  assert.equal(nanPolicy.decision, "BLOCK");
  assert.equal(nanPolicy.allowed, false);

  // 2. Unallowlisted tool with riskScore > maxRiskScore must BLOCK, not ESCALATE.
  const unallowlistedHighRisk = evaluateToolSecurity(
    { ...baseContext, toolId: "forbidden" },
    {
      workspaceId: "ws-1",
      allowedToolIds: ["echo"],
      maxRiskScore: 50,
    },
  );
  assert.equal(unallowlistedHighRisk.decision, "BLOCK");

  // 3. Unallowlisted tool listed in escalationToolIds must BLOCK, not ESCALATE.
  const unallowlistedEscalated = evaluateToolSecurity(
    { ...baseContext, toolId: "forbidden", riskScore: 10 },
    {
      workspaceId: "ws-1",
      allowedToolIds: ["echo"],
      escalationToolIds: ["forbidden"],
      maxRiskScore: 50,
    },
  );
  assert.equal(unallowlistedEscalated.decision, "BLOCK");
}

async function runContractExpiryExecutionTest() {
  const context = new RuntimeContext();
  context.agentRegistry.register(new Agent({ id: "agent-1", name: "agent-1" }));
  const gate = new EnforcementGate(context);
  const executionToken = Symbol("test-exec");
  const registry = new ToolRegistry(executionToken);
  registry.setEnforcementGate(gate);

  let executed = false;
  const expiresAt = new Date(Date.now() + 250).toISOString();

  registry.registerProtectedTools(
    [
      {
        name: "echo",
        description: "echo tool",
        execute: async (input) => {
          executed = true;
          return input;
        },
      },
    ],
    {
      contractId: "contract-1",
      agentId: "agent-1",
      allowedTools: ["echo"],
      expiresAt,
    },
  );

  const receipt = await registry.authorize(
    "agent-1",
    "echo",
    { message: "hello" },
  );

  await new Promise((resolve) => setTimeout(resolve, 280));

  await assert.rejects(
    () =>
      registry.execute(
        "echo",
        { message: "hello" },
        { agentId: "agent-1" },
        executionToken,
        receipt,
      ),
    /Task contract expired: contract-1/,
  );
  assert.equal(executed, false);
}

async function runContractExpiryTimezoneTest() {
  const originalTimezone = process.env.TZ;
  const originalNow = Date.now;
  const noonUtc = Date.UTC(2027, 0, 1, 12);
  const cases: ReadonlyArray<readonly [string, number]> = [
    // No offset: read as UTC.
    ["2027-01-01T12:00", noonUtc],
    ["2027-01-01T12:00:00", noonUtc],
    ["2027-01-01T12:00:00.5", noonUtc + 500],
    ["2027-01-01T12:00:00.123456", noonUtc + 123],
    ["2027-01-01 12:00:00", noonUtc],
    ["2027-01-01t12:00:00", noonUtc],
    // 02:30 does not exist in New York on this day.
    ["2027-03-14T02:30:00", Date.UTC(2027, 2, 14, 2, 30)],
    // Explicit offsets and date-only values keep their meaning.
    ["2027-01-01T12:00:00Z", noonUtc],
    ["2027-01-01t12:00:00z", noonUtc],
    ["2027-01-01T12:00:00+05:00", Date.UTC(2027, 0, 1, 7)],
    ["2027-01-01 12:00:00+05:00", Date.UTC(2027, 0, 1, 7)],
    ["2027-01-01T12:00:00-0500", Date.UTC(2027, 0, 1, 17)],
    ["2027-01-01", Date.UTC(2027, 0, 1)],
    // Surrounding whitespace does not change the meaning.
    [" 2027-01-01 12:00:00 ", noonUtc],
    ["2027-01-01 12:00:00\n", noonUtc],
    [" 2027-01-01T12:00:00 ", noonUtc],
    [" 2027-01-01T12:00:00+05:00 ", Date.UTC(2027, 0, 1, 7)],
    [" 2027-01-01 ", Date.UTC(2027, 0, 1)],
  ];

  const register = (expiresAt: string) => {
    const context = new RuntimeContext();
    context.agentRegistry.register(new Agent({ id: "agent-1", name: "agent-1" }));
    const registry = new ToolRegistry(Symbol("test-exec"));
    registry.setEnforcementGate(new EnforcementGate(context));
    registry.registerProtectedTools(
      [{ name: "echo", description: "echo tool", execute: async (input) => input }],
      {
        contractId: "contract-tz",
        agentId: "agent-1",
        allowedTools: ["echo"],
        expiresAt,
      },
    );
    return registry;
  };

  try {
    for (const [timezone, offsetMinutes] of [
      ["UTC", 0],
      ["America/New_York", 300],
      ["Asia/Karachi", -300],
    ] as const) {
      process.env.TZ = timezone;
      assert.equal(new Date(noonUtc).getTimezoneOffset(), offsetMinutes);

      for (const [expiresAt, expiresAtMs] of cases) {
        const label = `${expiresAt} in ${timezone}`;
        const registry = register(expiresAt);

        Date.now = () => expiresAtMs - 1;
        await assert.doesNotReject(
          () => registry.authorize("agent-1", "echo", {}),
          `${label} expired early`,
        );

        Date.now = () => expiresAtMs;
        await assert.rejects(
          () => registry.authorize("agent-1", "echo", {}),
          /Task contract expired: contract-tz/,
          `${label} expired late`,
        );
      }

      for (const expiresAt of ["", " ", "not-a-date", "2027-13-01T12:00:00", "2027-01-01T25:00:00"]) {
        assert.throws(() => register(expiresAt), /Invalid contract expiration/);
      }
    }
  } finally {
    Date.now = originalNow;
    if (originalTimezone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTimezone;
    }
  }
}

function runBridgeIntegrityTests() {
  let capturedAudit: Record<string, unknown> | undefined;
  const auditBridge = new EnterpriseAuditRuntimeBridge({
    workspaceId: "ws-1",
    writer: {
      create: (input) => {
        capturedAudit = input as unknown as Record<string, unknown>;
        return input as never;
      },
    },
  });

  auditBridge.record({
    auditId: "aud-1",
    traceId: "tr-1",
    decisionId: "dec-1",
    executionId: "ex-1",
    evidenceId: "ev-1",
    agentId: "agent-1",
    actorId: "trusted-actor",
    action: "tool.execute",
    resourceType: "tool",
    resource: "echo",
    decision: "ALLOW",
    riskScore: 10,
    enforcementStatus: "executed",
    eventType: "execution",
    metadata: { actorId: "spoofed-actor" },
  });
  assert.equal(capturedAudit?.actorId, "trusted-actor");

  let capturedEvidence: Record<string, unknown> | undefined;
  const evidenceBridge = new EnterpriseEvidenceRuntimeBridge({
    workspaceId: "ws-1",
    writer: {
      create: (input) => {
        capturedEvidence = input as unknown as Record<string, unknown>;
        return input as never;
      }, finalize: () => { throw new Error("finalize is not used by this test"); },
    },
  });

  evidenceBridge.record({
    evidenceId: "ev-1",
    traceId: "tr-1",
    decisionId: "dec-1",
    executionId: "ex-1",
    agentId: "agent-1",
    action: "tool.execute",
    resourceType: "tool",
    resource: "echo",
    decision: "ALLOW",
    policyVersion: 3,
    approvalId: "trusted-approval",
    riskScore: 10,
    reason: "ok",
    metadata: { policyVersion: 999, approvalId: "spoofed-approval" },
  });
  assert.equal(capturedEvidence?.policyVersion, 3);
  assert.equal(capturedEvidence?.approvalId, "trusted-approval");
}

async function main() {
  runToolSecurityTests();
  await runContractExpiryExecutionTest();
  await runContractExpiryTimezoneTest();
  runBridgeIntegrityTests();
  console.log("tools-security-contract-and-audit-regressions.test.ts passed");
}

main();
