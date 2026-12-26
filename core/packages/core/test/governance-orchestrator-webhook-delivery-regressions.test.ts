import assert from "node:assert/strict";
import test from "node:test";

import {
  EnterpriseAlertEngine,
  EnterpriseAuditLedger,
  EnterpriseGovernanceOrchestrator,
  EnterpriseIncidentLedger,
  EnterpriseRealtimeBus,
  EnterpriseWebhookGovernance,
  type EnterpriseGovernanceOrchestratorInput,
  type EnterpriseRealtimeEvent,
} from "../src";

function setup({ dedupeWindowMs = 300_000, realtimeFailures = 0 } = {}) {
  const alerts = new EnterpriseAlertEngine();
  alerts.createRule({
    ruleId: "rule-1",
    workspaceId: "ws-1",
    name: "Blocked decision",
    description: "Alerts on blocked decisions",
    source: "decision",
    severity: "HIGH",
    dedupeWindowMs,
  });

  const webhooks = new EnterpriseWebhookGovernance();
  webhooks.register({
    webhookId: "wh-1",
    workspaceId: "ws-1",
    name: "WH1",
    url: "https://example.invalid/wh1",
    secretFingerprint: "sha256:wh1",
    eventTypes: ["incident.created"],
  });

  const incidents = new EnterpriseIncidentLedger();
  const audit = new EnterpriseAuditLedger();
  const published: EnterpriseRealtimeEvent[] = [];
  let failuresLeft = realtimeFailures;

  const orchestrator = new EnterpriseGovernanceOrchestrator(
    alerts,
    incidents,
    webhooks,
    new EnterpriseRealtimeBus({
      async publish(event) {
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error("realtime down");
        }
        published.push(event);
      },
    }),
    audit,
  );

  return { orchestrator, webhooks, incidents, audit, published };
}

const input: EnterpriseGovernanceOrchestratorInput = {
  event: {
    workspaceId: "ws-1",
    source: "decision",
    traceId: "tr-1",
    decisionId: "dec-1",
    executionId: "ex-1",
    evidenceId: "ev-1",
    agentId: "agent-1",
    decision: "BLOCK",
    riskScore: 90,
  },
  webhookId: "wh-1",
  deliveryId: "del-1",
  idempotencyKey: "key-1",
  webhookEventType: "incident.created",
  webhookMetadata: { origin: "test" },
};

test("a realtime failure is raised without losing the webhook delivery", async () => {
  const { orchestrator, webhooks, incidents, audit } = setup({ realtimeFailures: 1 });

  await assert.rejects(orchestrator.process(input), /realtime down/);

  const delivery = webhooks.getDelivery("del-1");
  assert.ok(delivery, "the delivery must exist after a realtime failure");
  assert.equal(delivery.webhookId, "wh-1");
  assert.equal(delivery.workspaceId, "ws-1");
  assert.equal(delivery.eventType, "incident.created");
  assert.equal(delivery.idempotencyKey, "key-1");
  assert.equal(delivery.status, "PENDING");
  assert.equal(delivery.attemptCount, 0);
  assert.deepEqual(delivery.metadata, { origin: "test" });
  assert.equal(incidents.list().length, 1);
  assert.equal(audit.list().length, 1);
});

test("a deduplicated retry after a realtime failure keeps the one delivery", async () => {
  const { orchestrator, webhooks } = setup({ realtimeFailures: 1 });

  await assert.rejects(orchestrator.process(input), /realtime down/);
  const delivery = webhooks.getDelivery("del-1");
  assert.ok(delivery, "the delivery must exist before the retry");

  const retry = await orchestrator.process({ ...input, deliveryId: "del-2" });

  assert.equal(retry.matches.length, 0);
  assert.equal(webhooks.getDelivery("del-1"), delivery);
  assert.equal(webhooks.getDelivery("del-2"), undefined);
});

test("a retry rejected as a duplicate incident keeps the one delivery", async () => {
  const { orchestrator, webhooks } = setup({ dedupeWindowMs: 0, realtimeFailures: 1 });

  await assert.rejects(orchestrator.process(input), /realtime down/);
  const delivery = webhooks.getDelivery("del-1");
  assert.ok(delivery, "the delivery must exist before the retry");

  await assert.rejects(
    orchestrator.process({ ...input, deliveryId: "del-2" }),
    /incident already exists/,
  );

  assert.equal(webhooks.getDelivery("del-1"), delivery);
  assert.equal(webhooks.getDelivery("del-2"), undefined);
});

test("a rejected webhook delivery is raised without losing the realtime event", async () => {
  const { orchestrator, webhooks, published } = setup();

  await assert.rejects(
    orchestrator.process({ ...input, webhookId: "wh-unknown" }),
    /Webhook not found or workspace mismatch/,
  );

  assert.equal(webhooks.getDelivery("del-1"), undefined);
  assert.equal(published.length, 1);
  assert.equal(published[0].type, "incident.created");
});

test("the realtime error is raised when the webhook delivery is rejected too", async () => {
  const { orchestrator } = setup({ realtimeFailures: 1 });

  await assert.rejects(
    orchestrator.process({ ...input, webhookId: "wh-unknown" }),
    /realtime down/,
  );
});

test("the delivery and the realtime event are both created when nothing fails", async () => {
  const { orchestrator, webhooks, published } = setup();

  const result = await orchestrator.process(input);

  assert.equal(result.matches.length, 1);
  assert.equal(result.incidents.length, 1);
  assert.equal(result.auditIds.length, 1);
  assert.deepEqual(result.realtimeEventTypes, ["incident.created"]);
  assert.equal(result.webhookDeliveryId, "del-1");
  assert.equal(webhooks.getDelivery("del-1")?.status, "PENDING");
  assert.equal(published.length, 1);
});
