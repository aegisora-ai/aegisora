import assert from "node:assert/strict";
import {
  agentId,
  ControlPlaneRuntimeDecisionAdapter,
  EnterpriseAlertEngine,
  EnterpriseAuditLedger,
  EnterpriseGovernanceOrchestrator,
  EnterpriseIncidentLedger,
  EnterpriseRealtimeBus,
  EnterpriseWebhookGovernance,
  InMemoryAgentRegistry,
  InMemoryProviderModelRegistry,
} from "../src";

function runAgentRegistryTests() {
  const registry = new InMemoryAgentRegistry();
  registry.register({ workspaceId: "ws", id: agentId("a1"), metadata: {} });
  registry.register({ workspaceId: "ws:prod", id: agentId("a2"), metadata: {} });

  const wsAgents = registry.list("ws");
  assert.equal(wsAgents.length, 1);
  assert.equal(wsAgents[0].id, "a1");

  registry.register({ workspaceId: "a", id: agentId("b:c"), metadata: { owner: "a" } });
  registry.register({ workspaceId: "a:b", id: agentId("c"), metadata: { owner: "a:b" } });
  assert.equal(registry.getById("a", agentId("b:c"))?.metadata.owner, "a");
  assert.equal(registry.getById("a:b", agentId("c"))?.metadata.owner, "a:b");
}

async function runOrchestratorDedupeTest() {
  const alerts = new EnterpriseAlertEngine();
  alerts.createRule({
    ruleId: "rule-high-risk",
    workspaceId: "ws-1",
    name: "High Risk",
    description: "High risk rule",
    source: "decision",
    minRiskScore: 70,
    severity: "HIGH",
    dedupeWindowMs: 60_000,
  });

  const orchestrator = new EnterpriseGovernanceOrchestrator(
    alerts,
    new EnterpriseIncidentLedger(),
    new EnterpriseWebhookGovernance(),
    new EnterpriseRealtimeBus({ async publish() {} }),
    new EnterpriseAuditLedger(),
  );

  await assert.rejects(
    () =>
      orchestrator.process({
        event: {
          workspaceId: "ws-1",
          source: "decision",
          traceId: "tr-1",
          decisionId: "dec-1",
          executionId: "ex-1",
          evidenceId: "ev-1",
          agentId: "   ",
          riskScore: 95,
          decision: "BLOCK",
          message: "blocked",
          timestamp: new Date().toISOString(),
        },
      }),
    /agentId/,
  );

  // Subsequent valid event must NOT be suppressed by dedupe from the rejected call.
  const processed = await orchestrator.process({
    event: {
      workspaceId: "ws-1",
      source: "decision",
      traceId: "tr-1",
      decisionId: "dec-1",
      executionId: "ex-1",
      evidenceId: "ev-1",
      agentId: "agent-1",
      riskScore: 95,
      decision: "BLOCK",
      message: "blocked",
      timestamp: new Date().toISOString(),
    },
  });
  assert.equal(processed.matches.length, 1);
}

function runWebhookGovernanceTests() {
  const webhooks = new EnterpriseWebhookGovernance();
  webhooks.register({
    webhookId: "wh-1",
    workspaceId: "ws-1",
    name: "WH1",
    url: "https://example.invalid/wh1",
    secretFingerprint: "sha256:wh1",
    eventTypes: ["incident.created"],
    maxAttempts: 3,
  });
  webhooks.register({
    webhookId: "wh-2",
    workspaceId: "ws-1",
    name: "WH2",
    url: "https://example.invalid/wh2",
    secretFingerprint: "sha256:wh2",
    eventTypes: ["incident.created"],
    maxAttempts: 3,
  });

  const d1 = webhooks.createDelivery({
    deliveryId: "del-1",
    webhookId: "wh-1",
    workspaceId: "ws-1",
    eventType: "incident.created",
    idempotencyKey: "same-key",
  });
  const d2 = webhooks.createDelivery({
    deliveryId: "del-2",
    webhookId: "wh-2",
    workspaceId: "ws-1",
    eventType: "incident.created",
    idempotencyKey: "same-key",
  });
  assert.notEqual(d1.deliveryId, d2.deliveryId);

  webhooks.markDelivering("ws-1", "del-1");
  assert.throws(
    () => webhooks.markDelivering("ws-1", "del-1"),
    /already in-flight/,
  );

  webhooks.markSucceeded("ws-1", "del-1", 200);
  assert.throws(
    () => webhooks.markFailed("ws-1", "del-1", "late error", 500),
    /Terminal webhook delivery/,
  );
  assert.throws(
    () => webhooks.markRetrying("ws-1", "del-1", "late retry", new Date()),
    /Terminal webhook delivery/,
  );
}

function runProviderRegistryTests() {
  const registry = new InMemoryProviderModelRegistry();
  registry.registerProvider({
    id: "p1",
    kind: "openai",
    name: "OpenAI",
    status: "disabled",
  });

  const updated = registry.registerProvider({
    id: "p1",
    kind: "openai",
    name: "OpenAI Updated",
  });
  assert.equal(updated.status, "disabled");
}

function runAdapterFailClosedTest() {
  const adapter = new ControlPlaneRuntimeDecisionAdapter({
    evaluate: () => ({ decision: "UNEXPECTED" as never }),
  } as never);

  const res = adapter.authorize({} as never);
  assert.equal(res.allowed, false);
  assert.equal(res.decision, "BLOCK");
}

async function main() {
  runAgentRegistryTests();
  await runOrchestratorDedupeTest();
  runWebhookGovernanceTests();
  runProviderRegistryTests();
  runAdapterFailClosedTest();
  console.log("agents-webhooks-providers-adapter-regressions.test.ts passed");
}

main();
