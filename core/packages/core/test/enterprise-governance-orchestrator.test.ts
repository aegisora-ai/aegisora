import assert from "node:assert/strict";
import test from "node:test";

import {
  EnterpriseAlertEngine,
} from "../src/enterprise/alerts";

import {
  EnterpriseIncidentLedger,
  EnterpriseGovernanceOrchestrator,
} from "../src/enterprise/incidents";

import {
  EnterpriseWebhookGovernance,
} from "../src/enterprise/webhooks";

import {
  EnterpriseRealtimeBus,
} from "../src/enterprise/realtime";

import {
  EnterpriseAuditLedger,
} from "../src/enterprise/audit";

function createFixture(dedupeWindowMs = 0, failRealtime = false) {
  const alerts =
    new EnterpriseAlertEngine();

  alerts.createRule({
    ruleId:
      "15d-critical-block",

    workspaceId:
      "workspace-a",

    name:
      "Critical block governance rule",

    description:
      "Create an incident for critical blocked decisions.",

    source:
      "decision",

    severity:
      "CRITICAL",

    minRiskScore:
      80,

    requiredDecision:
      "BLOCK",

    dedupeWindowMs:
      dedupeWindowMs,
  });

  const incidents =
    new EnterpriseIncidentLedger();

  const webhooks =
    new EnterpriseWebhookGovernance();

  webhooks.register({
    webhookId:
      "15d-webhook",

    workspaceId:
      "workspace-a",

    name:
      "15D Incident Webhook",

    url:
      "https://example.invalid/incident",

    secretFingerprint:
      "sha256:15d",

    eventTypes:
      [
        "incident.created",
      ],

    maxAttempts:
      3,
  });

  const realtimeEvents:
    unknown[] = [];

  const realtime =
    new EnterpriseRealtimeBus({
      async publish(event) {
        if (failRealtime) throw new Error("realtime unavailable");
        realtimeEvents.push(
          event,
        );
      },
    });

  const audit =
    new EnterpriseAuditLedger();

  const orchestrator =
    new EnterpriseGovernanceOrchestrator(
      alerts,
      incidents,
      webhooks,
      realtime,
      audit,
    );

  return {
    alerts,
    incidents,
    webhooks,
    realtime,
    realtimeEvents,
    audit,
    orchestrator,
  };
}

function makeEvent(
  overrides:
    Record<string, unknown> = {},
) {
  return {
    workspaceId:
      "workspace-a",

    source:
      "decision" as const,

    riskScore:
      95,

    decision:
      "BLOCK" as const,

    traceId:
      "trace-15d",

    decisionId:
      "decision-15d",

    executionId:
      "execution-15d",

    evidenceId:
      "evidence-15d",

    agentId:
      "agent-15d",

    ...overrides,
  };
}

test(
  "15D - alert -> incident -> audit -> realtime -> webhook",
  async () => {
    const fixture =
      createFixture();

    const result =
      await fixture.orchestrator.process({
        event:
          makeEvent(),

        webhookEventType:
          "incident.created",

        webhookId:
          "15d-webhook",

        deliveryId:
          "15d-delivery",

        idempotencyKey:
          "15d-idempotency",
      });

    assert.equal(
      result.matches.length,
      1,
    );

    assert.equal(
      result.incidents.length,
      1,
    );

    assert.equal(
      result.auditIds.length,
      1,
    );

    assert.deepEqual(
      result.realtimeEventTypes,
      [
        "incident.created",
      ],
    );

    assert.equal(
      result.webhookDeliveryId,
      "15d-delivery",
    );

    assert.equal(
      fixture.incidents
        .listForWorkspace("workspace-a")
        .length,
      1,
    );

    assert.equal(
      fixture.audit
        .listForWorkspace("workspace-a")
        .length,
      1,
    );

    assert.equal(
      fixture.realtimeEvents.length,
      1,
    );

    assert.ok(
      fixture.webhooks
        .getDeliveryForWorkspace(
          "workspace-a",
          "15d-delivery",
        ),
    );
  },
);

test(
  "15D - audit and incident share canonical correlation identity",
  async () => {
    const fixture =
      createFixture();

    await fixture.orchestrator.process({
      event:
        makeEvent(),
    });

    const incident =
      fixture.incidents
        .listForWorkspace(
          "workspace-a",
        )[0];

    const audit =
      fixture.audit
        .listForWorkspace(
          "workspace-a",
        )[0];

    assert.equal(
      incident?.traceId,
      "trace-15d",
    );

    assert.equal(
      incident?.decisionId,
      "decision-15d",
    );

    assert.equal(
      incident?.executionId,
      "execution-15d",
    );

    assert.equal(
      incident?.evidenceId,
      "evidence-15d",
    );

    assert.equal(
      incident?.auditId,
      audit?.auditId,
    );

    assert.equal(
      audit?.traceId,
      "trace-15d",
    );

    assert.equal(
      audit?.decisionId,
      "decision-15d",
    );

    assert.equal(
      audit?.executionId,
      "execution-15d",
    );

    assert.equal(
      audit?.evidenceId,
      "evidence-15d",
    );
  },
);

test(
  "15D - cross-workspace event does not create incident",
  async () => {
    const fixture =
      createFixture();

    const result =
      await fixture.orchestrator.process({
        event:
          makeEvent({
            workspaceId:
              "workspace-b",
          }),
      });

    assert.equal(
      result.matches.length,
      0,
    );

    assert.equal(
      result.incidents.length,
      0,
    );

    assert.equal(
      fixture.audit
        .listForWorkspace(
          "workspace-a",
        ).length,
      0,
    );
  },
);

test(
  "15D - below-threshold risk does not create incident",
  async () => {
    const fixture =
      createFixture();

    const result =
      await fixture.orchestrator.process({
        event:
          makeEvent({
            riskScore:
              79,
          }),
      });

    assert.equal(
      result.matches.length,
      0,
    );

    assert.equal(
      result.incidents.length,
      0,
    );
  },
);

test(
  "15D - missing evidence correlation is blocked",
  async () => {
    const fixture =
      createFixture();

    await assert.rejects(
      fixture.orchestrator.process({
        event:
          makeEvent({
            evidenceId:
              "",
          }),
      }),
      /\[ENFORCEMENT:BLOCK\].*evidenceId/i,
    );
  },
);

test(
  "15D - webhook remains optional",
  async () => {
    const fixture =
      createFixture();

    const result =
      await fixture.orchestrator.process({
        event:
          makeEvent(),
      });

    assert.equal(
      result.incidents.length,
      1,
    );

    assert.equal(
      result.webhookDeliveryId,
      undefined,
    );

    assert.equal(
      fixture.audit
        .listForWorkspace(
          "workspace-a",
        ).length,
      1,
    );

    assert.equal(
      fixture.realtimeEvents.length,
      1,
    );
  },
);

test("failed realtime publication cannot become a successful replay", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  const fixture = createFixture(1_000, true);
  const event = makeEvent({ occurredAt: new Date("2026-01-01T00:00:00Z") });

  await assert.rejects(fixture.orchestrator.process({ event }), /realtime unavailable/);
  assert.equal(fixture.incidents.listForWorkspace("workspace-a").length, 1);
  await assert.rejects(fixture.orchestrator.process({ event }), /processing is failed/);
  uptime = 2_000;
  await assert.rejects(fixture.orchestrator.process({ event }), /processing is failed/);

  const anotherOrchestrator = new EnterpriseGovernanceOrchestrator(
    fixture.alerts, fixture.incidents, fixture.webhooks, fixture.realtime, fixture.audit,
  );
  await assert.rejects(anotherOrchestrator.process({ event }), /processing is failed/);
  assert.equal(fixture.realtimeEvents.length, 0);
});

test("invalid event time does not block a corrected event", async () => {
  const fixture = createFixture(1_000);
  const event = makeEvent({ occurredAt: new Date("invalid") });
  await assert.rejects(fixture.orchestrator.process({ event }), /occurredAt must be a valid Date/);
  const result = await fixture.orchestrator.process({
    event: { ...event, occurredAt: new Date("2026-01-01T00:00:00Z") },
  });
  assert.equal(result.incidents.length, 1);
});

test("a replay cannot silently add or change webhook work", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  const fixture = createFixture(1_000);
  const event = makeEvent({ occurredAt: new Date("2026-01-01T00:00:00Z") });
  await fixture.orchestrator.process({ event });
  const withWebhook = {
    event, webhookId: "15d-webhook", deliveryId: "15d-delivery",
    idempotencyKey: "15d-idempotency", webhookEventType: "incident.created" as const,
  };
  await assert.rejects(fixture.orchestrator.process(withWebhook), /different or unverifiable webhook/);
  uptime = 2_000;
  await assert.rejects(fixture.orchestrator.process(withWebhook), /different or unverifiable webhook/);
  assert.equal(fixture.webhooks.getDeliveryForWorkspace("workspace-a", "15d-delivery"), undefined);
  assert.equal((await fixture.orchestrator.process({ event })).incidents.length, 0);
});

test("a replay with the same webhook work is accepted, but changed metadata is rejected", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  const fixture = createFixture(1_000);
  const input = {
    event: makeEvent({ occurredAt: new Date("2026-01-01T00:00:00Z") }),
    webhookId: "15d-webhook", deliveryId: "15d-delivery",
    idempotencyKey: "15d-idempotency", webhookEventType: "incident.created" as const,
    webhookMetadata: { category: "original" },
  };
  await fixture.orchestrator.process(input);
  uptime = 2_000;
  assert.equal((await fixture.orchestrator.process(input)).incidents.length, 0);
  await assert.rejects(fixture.orchestrator.process({ ...input, webhookMetadata: { category: "changed" } }), /different or unverifiable webhook/);
  input.webhookMetadata.category = "mutated";
  await assert.rejects(fixture.orchestrator.process(input), /different or unverifiable webhook/);
});

test("non-cloneable webhook metadata is rejected before side effects", async () => {
  const fixture = createFixture(1_000);
  const input = {
    event: makeEvent(), webhookId: "15d-webhook", deliveryId: "15d-delivery",
    idempotencyKey: "15d-idempotency", webhookEventType: "incident.created" as const,
    webhookMetadata: { callback: () => {} },
  };
  await assert.rejects(fixture.orchestrator.process(input), /webhook work is unverifiable/);
  assert.equal(fixture.incidents.listForWorkspace("workspace-a").length, 0);
  assert.equal(fixture.realtimeEvents.length, 0);
});

test("distinct alert sources can request different webhook work for the same correlation", async () => {
  const fixture = createFixture(1_000);
  fixture.alerts.createRule({
    ruleId: "risk-rule", workspaceId: "workspace-a", name: "Risk rule",
    description: "Risk event", source: "risk", severity: "HIGH", dedupeWindowMs: 1_000,
  });
  const event = makeEvent();
  await fixture.orchestrator.process({ event });
  const result = await fixture.orchestrator.process({
    event: { ...event, source: "risk" }, webhookId: "15d-webhook",
    deliveryId: "15d-delivery", idempotencyKey: "15d-idempotency",
    webhookEventType: "incident.created",
  });
  assert.equal(result.incidents.length, 1);
  assert.equal(result.incidents[0]?.metadata.alertRuleId, "risk-rule");
  assert.equal(result.webhookDeliveryId, "15d-delivery");
});

test("a higher-risk event can trigger a new rule with different webhook work", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  const fixture = createFixture(1_000);
  fixture.alerts.createRule({
    ruleId: "higher-risk", workspaceId: "workspace-a", name: "Higher risk",
    description: "Escalated risk", source: "decision", severity: "HIGH",
    minRiskScore: 96, dedupeWindowMs: 1_000,
  });
  const event = makeEvent({ riskScore: 85 });
  await fixture.orchestrator.process({ event });
  const input = {
    event: { ...event, riskScore: 99 }, webhookId: "15d-webhook",
    deliveryId: "15d-delivery", idempotencyKey: "15d-idempotency",
    webhookEventType: "incident.created" as const,
  };
  const result = await fixture.orchestrator.process(input);
  assert.equal(result.incidents.length, 1);
  assert.equal(result.incidents[0]?.metadata.alertRuleId, "higher-risk");
  assert.equal(result.webhookDeliveryId, "15d-delivery");
  assert.equal((await fixture.orchestrator.process(input)).incidents.length, 0);
  uptime = 2_000;
  assert.equal((await fixture.orchestrator.process(input)).incidents.length, 0);
});

test("rejected incident collisions do not leave an unbounded failure map", async () => {
  const fixture = createFixture(1_000);
  const event = makeEvent();
  await fixture.orchestrator.process({ event });
  for (let i = 0; i < 500; i++) {
    await assert.rejects(fixture.orchestrator.process({
      event: { ...event, evidenceId: `different-evidence-${i}` },
    }), /incident already exists/i);
  }
  const state = (fixture.orchestrator as unknown as {
    processing: { inFlight: Set<string>; failed: Set<string> };
  }).processing;
  assert.equal(fixture.incidents.listForWorkspace("workspace-a").length, 1);
  assert.equal(state.inFlight.size, 0);
  assert.equal(state.failed.size, 0);
});

test("incident creation failure cannot turn into a successful deduped retry", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  const fixture = createFixture(1_000);
  const create = t.mock.method(fixture.incidents, "create", () => { throw new Error("create unavailable"); });
  const event = makeEvent({ occurredAt: new Date("2026-01-01T00:00:00Z") });
  await assert.rejects(fixture.orchestrator.process({ event }), /create unavailable/);
  create.mock.restore();
  await assert.rejects(fixture.orchestrator.process({ event }), /work was not processed/);
  uptime = 2_000;
  assert.equal((await fixture.orchestrator.process({ event })).incidents.length, 1);
});

test("a deduped missing incident cannot be hidden by another newly created incident", async () => {
  const fixture = createFixture(1_000);
  const event = makeEvent();
  fixture.alerts.evaluate(event);
  fixture.alerts.createRule({
    ruleId: "new-rule", workspaceId: "workspace-a", name: "New rule",
    description: "New match", source: "decision", severity: "HIGH", dedupeWindowMs: 1_000,
  });
  await assert.rejects(fixture.orchestrator.process({ event }), /work was not processed/);
  assert.equal(fixture.incidents.listForWorkspace("workspace-a").length, 1);
});

test("a distinct audit event cannot be silently treated as the completed incident", async () => {
  const fixture = createFixture(1_000);
  const event = makeEvent({ auditId: "first-audit" });
  await fixture.orchestrator.process({ event });
  await assert.rejects(
    fixture.orchestrator.process({ event: { ...event, auditId: "second-audit" } }),
    /incident already exists/i,
  );
});

test("shared-memory webhook metadata cannot change the saved comparison", async () => {
  const fixture = createFixture(1_000);
  const bytes = new Uint8Array(new SharedArrayBuffer(1));
  const input = {
    event: makeEvent(), webhookId: "15d-webhook", deliveryId: "15d-delivery",
    idempotencyKey: "15d-idempotency", webhookEventType: "incident.created" as const,
    webhookMetadata: { nested: new Map([["bytes", bytes]]) },
  };
  await fixture.orchestrator.process(input);
  assert.equal((await fixture.orchestrator.process(input)).incidents.length, 0);
  bytes[0] = 7;
  await assert.rejects(fixture.orchestrator.process(input), /different or unverifiable webhook/);
});

test("a direct shared buffer is rejected before side effects", async () => {
  const fixture = createFixture(1_000);
  const input = {
    event: makeEvent(), webhookId: "15d-webhook", deliveryId: "15d-delivery",
    idempotencyKey: "15d-idempotency", webhookEventType: "incident.created" as const,
    webhookMetadata: { data: new SharedArrayBuffer(1) },
  };
  await assert.rejects(fixture.orchestrator.process(input), /webhook work is unverifiable/);
  assert.equal(fixture.incidents.listForWorkspace("workspace-a").length, 0);
});

test("failure for one alert source does not block another source", async (t) => {
  const fixture = createFixture(1_000);
  fixture.alerts.createRule({
    ruleId: "risk-rule", workspaceId: "workspace-a", name: "Risk rule",
    description: "Risk event", source: "risk", severity: "HIGH", dedupeWindowMs: 1_000,
  });
  let calls = 0;
  t.mock.method(fixture.realtime, "publish", async () => {
    if (++calls === 1) throw new Error("publication unavailable");
  });
  const event = makeEvent();
  await assert.rejects(fixture.orchestrator.process({ event }), /publication unavailable/);
  const result = await fixture.orchestrator.process({ event: { ...event, source: "risk" } });
  assert.equal(result.incidents[0]?.metadata.alertRuleId, "risk-rule");
});

test("failed audit or webhook creation cannot become a successful replay", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  const auditFixture = createFixture(1_000);
  t.mock.method(auditFixture.audit, "create", () => { throw new Error("audit unavailable"); });
  const event = makeEvent({ occurredAt: new Date("2026-01-01T00:00:00Z") });
  await assert.rejects(auditFixture.orchestrator.process({ event }), /audit unavailable/);
  uptime = 2_000;
  await assert.rejects(auditFixture.orchestrator.process({ event }), /processing is failed/);

  const webhookFixture = createFixture(1_000);
  t.mock.method(webhookFixture.webhooks, "createDelivery", () => { throw new Error("webhook unavailable"); });
  const input = {
    event,
    webhookId: "15d-webhook",
    deliveryId: "15d-delivery",
    idempotencyKey: "15d-idempotency",
    webhookEventType: "incident.created" as const,
  };
  await assert.rejects(webhookFixture.orchestrator.process(input), /webhook unavailable/);
  uptime = 4_000;
  await assert.rejects(webhookFixture.orchestrator.process(input), /processing is failed/);
});

test("a concurrent replay cannot report success while publication is pending", async (t) => {
  const fixture = createFixture(1_000);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  t.mock.method(fixture.realtime, "publish", async () => { await pending; });
  const event = makeEvent();
  const first = fixture.orchestrator.process({ event });
  try {
    await assert.rejects(fixture.orchestrator.process({ event }), /processing is in-flight/);
  } finally {
    release();
  }
  assert.equal((await first).incidents.length, 1);
});

test("webhook work uses the request snapshot across an asynchronous publication", async (t) => {
  const fixture = createFixture(1_000);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  t.mock.method(fixture.realtime, "publish", async () => { await pending; });
  const metadata = { nested: { category: "original" } };
  const input = {
    event: makeEvent(), webhookId: "15d-webhook", deliveryId: "15d-delivery",
    idempotencyKey: "15d-idempotency", webhookEventType: "incident.created" as const,
    webhookMetadata: metadata,
  };
  const first = fixture.orchestrator.process(input);
  input.deliveryId = "changed-delivery";
  metadata.nested.category = "changed";
  release();
  const result = await first;
  assert.equal(result.webhookDeliveryId, "15d-delivery");
  const delivery = fixture.webhooks.getDeliveryForWorkspace("workspace-a", "15d-delivery");
  assert.deepEqual(delivery?.metadata, { nested: { category: "original" } });
  assert.equal(fixture.webhooks.getDeliveryForWorkspace("workspace-a", "changed-delivery"), undefined);
});

test("later matches use the original event across asynchronous publication", async (t) => {
  const fixture = createFixture(1_000);
  fixture.alerts.createRule({
    ruleId: "second-rule", workspaceId: "workspace-a", name: "Second rule",
    description: "Second match", source: "decision", severity: "HIGH", dedupeWindowMs: 1_000,
  });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  t.mock.method(fixture.realtime, "publish", async () => { await pending; });
  const event = makeEvent();
  const first = fixture.orchestrator.process({ event });
  event.riskScore = 1;
  release();
  const result = await first;
  assert.equal(result.incidents.length, 2);
  assert.equal(result.incidents[1]?.metadata.riskScore, 95);
});

test("replaying an expired alert skips its existing incident and processes new matches", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  const fixture = createFixture(1_000);
  const event = makeEvent({ occurredAt: new Date("2026-01-01T00:00:00Z") });

  const first = await fixture.orchestrator.process({ event });
  assert.equal(first.incidents.length, 1);

  fixture.alerts.createRule({
    ruleId: "new-rule",
    workspaceId: "workspace-a",
    name: "New rule",
    description: "Matches the replay alongside the existing rule",
    source: "decision",
    severity: "HIGH",
    dedupeWindowMs: 1_000,
  });
  uptime = 2_000;

  const replay = await fixture.orchestrator.process({ event });
  assert.equal(replay.matches.length, 2);
  assert.equal(replay.incidents.length, 1);
  assert.equal(replay.incidents[0]?.metadata.alertRuleId, "new-rule");
  assert.equal(fixture.incidents.listForWorkspace("workspace-a").length, 2);
  assert.equal(fixture.audit.listForWorkspace("workspace-a").length, 2);
  assert.equal(fixture.realtimeEvents.length, 2);
});

test(
  "incident audit enforcement status follows the decision",
  async () => {
    const { alerts, audit, orchestrator } =
      createFixture();

    alerts.createRule({
      ruleId: "risk-only",
      workspaceId: "workspace-risk",
      name: "Risk only",
      description: "Match any decision with a high risk score.",
      source: "decision",
      severity: "HIGH",
      minRiskScore: 80,
    });

    for (const decision of ["ALLOW", "BLOCK", "ESCALATE"]) {
      await orchestrator.process({
        event: makeEvent({
          workspaceId: "workspace-risk",
          decision,
          traceId: `trace-${decision}`,
          decisionId: `decision-${decision}`,
          executionId: `execution-${decision}`,
        }),
      });
    }

    assert.deepEqual(
      audit
        .listForWorkspace("workspace-risk")
        .map((record) => [record.decision, record.enforcementStatus])
        .sort(),
      [
        ["ALLOW", "not_executed"],
        ["BLOCK", "prevented"],
        ["ESCALATE", "escalated"],
      ],
    );
  },
);

test("a replay with a changed decision is rejected", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  for (const [first, changed] of [["ALLOW", "BLOCK"], ["BLOCK", "ALLOW"]] as const) {
    uptime = 0;
    const fixture = createFixture(1_000);
    fixture.alerts.createRule({
      ruleId: "any-decision", workspaceId: "workspace-risk", name: "Any decision",
      description: "High risk", source: "decision", severity: "HIGH", dedupeWindowMs: 1_000,
    });
    const event = makeEvent({ workspaceId: "workspace-risk", decision: first });
    const replay = { event: { ...event, decision: changed } };
    await fixture.orchestrator.process({ event });
    await assert.rejects(fixture.orchestrator.process(replay), /different decision/);
    uptime = 2_000;
    await assert.rejects(fixture.orchestrator.process(replay), /different decision/);
    await assert.rejects(fixture.orchestrator.process(replay), /different decision/);
    assert.equal((await fixture.orchestrator.process({ event })).incidents.length, 0);
    assert.equal(fixture.audit.listForWorkspace("workspace-risk").length, 1);
  }
});

test("a changed decision still triggers a rule that newly matches it", async (t) => {
  let uptime = 0;
  t.mock.method(performance, "now", () => uptime);
  const fixture = createFixture(1_000);
  for (const [ruleId, requiredDecision] of [["any-decision", undefined], ["block-only", "BLOCK"]] as const) {
    fixture.alerts.createRule({
      ruleId, requiredDecision, workspaceId: "workspace-risk", name: ruleId,
      description: ruleId, source: "decision", severity: "HIGH", dedupeWindowMs: 1_000,
    });
  }
  const event = makeEvent({ workspaceId: "workspace-risk", decision: "ALLOW" });
  await fixture.orchestrator.process({ event });
  uptime = 2_000;
  const blocked = { event: { ...event, decision: "BLOCK" } };
  const result = await fixture.orchestrator.process(blocked);
  assert.deepEqual(result.incidents.map((i) => i.metadata.alertRuleId), ["block-only"]);
  assert.equal((await fixture.orchestrator.process(blocked)).incidents.length, 0);
});

console.log(
  "15D governance orchestration tests loaded.",
);
