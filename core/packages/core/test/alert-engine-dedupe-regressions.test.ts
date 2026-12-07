import assert from "node:assert/strict";
import test from "node:test";

import {
  assertEnterpriseAlertRule,
  EnterpriseAlertEngine,
  type CreateEnterpriseAlertRuleInput,
  type EnterpriseAlertEvent,
  type EnterpriseAlertRule,
} from "../src/enterprise/alerts";

function makeRuleInput(
  overrides: Partial<CreateEnterpriseAlertRuleInput> = {},
): CreateEnterpriseAlertRuleInput {
  return {
    ruleId: "rule-dedupe-reg",
    workspaceId: "workspace-a",
    name: "Dedupe Regression Rule",
    description: "Regression coverage for dedupe keys, ordering, and Date validation",
    source: "audit",
    severity: "HIGH",
    dedupeWindowMs: 300_000,
    ...overrides,
  };
}

function makeEvent(
  overrides: Partial<EnterpriseAlertEvent> = {},
): EnterpriseAlertEvent {
  return {
    workspaceId: "workspace-a",
    source: "audit",
    occurredAt: new Date("2026-06-01T12:00:00.000Z"),
    ...overrides,
  };
}

test(
  "distinct auditId, evidenceId, and agentId alerts without trace/decision/execution IDs do not collide",
  () => {
    const engine = new EnterpriseAlertEngine();
    engine.createRule(makeRuleInput());

    const auditFirst = engine.evaluate(
      makeEvent({ auditId: "audit-1" }),
    );
    const auditSecond = engine.evaluate(
      makeEvent({ auditId: "audit-2" }),
    );
    const auditFirstDuplicate = engine.evaluate(
      makeEvent({
        auditId: "audit-1",
        occurredAt: new Date("2026-06-01T12:01:00.000Z"),
      }),
    );

    assert.equal(auditFirst.length, 1);
    assert.equal(auditSecond.length, 1);
    assert.equal(auditFirstDuplicate.length, 0);

    const agentFirst = engine.evaluate(
      makeEvent({ agentId: "agent-1" }),
    );
    const agentSecond = engine.evaluate(
      makeEvent({ agentId: "agent-2" }),
    );

    assert.equal(agentFirst.length, 1);
    assert.equal(agentSecond.length, 1);

    const evidenceFirst = engine.evaluate(
      makeEvent({ evidenceId: "evidence-1" }),
    );
    const evidenceSecond = engine.evaluate(
      makeEvent({ evidenceId: "evidence-2" }),
    );

    assert.equal(evidenceFirst.length, 1);
    assert.equal(evidenceSecond.length, 1);
  },
);

test(
  "colon separator characters in rule, workspace, or correlation IDs cannot cause dedupe collisions",
  () => {
    const engine = new EnterpriseAlertEngine();
    engine.createRule(
      makeRuleInput({
        ruleId: "rule:a",
        workspaceId: "ws",
      }),
    );
    engine.createRule(
      makeRuleInput({
        ruleId: "rule",
        workspaceId: "a:ws",
      }),
    );

    const traceFirst = engine.evaluate(
      makeEvent({
        workspaceId: "ws",
        traceId: "a:b",
        decisionId: "c",
      }),
    );
    const traceShifted = engine.evaluate(
      makeEvent({
        workspaceId: "ws",
        traceId: "a",
        decisionId: "b:c",
      }),
    );

    assert.equal(traceFirst.length, 1);
    assert.equal(traceShifted.length, 1);

    const evidenceFirst = engine.evaluate(
      makeEvent({
        workspaceId: "ws",
        evidenceId: "ev:1",
        auditId: "2",
      }),
    );
    const evidenceShifted = engine.evaluate(
      makeEvent({
        workspaceId: "ws",
        evidenceId: "ev",
        auditId: "1:2",
      }),
    );

    assert.equal(evidenceFirst.length, 1);
    assert.equal(evidenceShifted.length, 1);

    const workspaceShifted = engine.evaluate(
      makeEvent({
        workspaceId: "a:ws",
        traceId: "a:b",
        decisionId: "c",
      }),
    );
    assert.equal(workspaceShifted.length, 1);
  },
);

test(
  "dedupeWindowMs === 0 never suppresses identical or out-of-order earlier alerts",
  () => {
    const engine = new EnterpriseAlertEngine();
    engine.createRule(
      makeRuleInput({
        dedupeWindowMs: 0,
      }),
    );

    const baseTime = new Date("2026-06-01T12:00:00.000Z");
    const earlierTime = new Date("2026-06-01T08:00:00.000Z");

    const first = engine.evaluate(
      makeEvent({
        traceId: "trace-zero",
        occurredAt: baseTime,
      }),
    );
    const identicalTimestamp = engine.evaluate(
      makeEvent({
        traceId: "trace-zero",
        occurredAt: baseTime,
      }),
    );
    const outOfOrderEarlier = engine.evaluate(
      makeEvent({
        traceId: "trace-zero",
        occurredAt: earlierTime,
      }),
    );

    assert.equal(first.length, 1);
    assert.equal(identicalTimestamp.length, 1);
    assert.equal(outOfOrderEarlier.length, 1);
  },
);

test(
  "out-of-order timestamps outside dedupeWindowMs are not suppressed and preserve latest seen timestamp",
  () => {
    const engine = new EnterpriseAlertEngine();
    engine.createRule(
      makeRuleInput({
        dedupeWindowMs: 300_000,
      }),
    );

    const recent = engine.evaluate(
      makeEvent({
        traceId: "trace-order",
        occurredAt: new Date("2026-06-01T12:00:00.000Z"),
      }),
    );
    assert.equal(recent.length, 1);

    const slightlyEarlierDuplicate = engine.evaluate(
      makeEvent({
        traceId: "trace-order",
        occurredAt: new Date("2026-06-01T11:58:00.000Z"),
      }),
    );
    assert.equal(slightlyEarlierDuplicate.length, 0);

    const historicalOutsideWindow = engine.evaluate(
      makeEvent({
        traceId: "trace-order",
        occurredAt: new Date("2026-06-01T10:00:00.000Z"),
      }),
    );
    assert.equal(historicalOutsideWindow.length, 1);

    const nearRecentDuplicate = engine.evaluate(
      makeEvent({
        traceId: "trace-order",
        occurredAt: new Date("2026-06-01T12:02:00.000Z"),
      }),
    );
    assert.equal(nearRecentDuplicate.length, 0);

    const exactWindowBoundary = engine.evaluate(
      makeEvent({
        traceId: "trace-order",
        occurredAt: new Date("2026-06-01T12:05:00.000Z"),
      }),
    );
    assert.equal(exactWindowBoundary.length, 1);
  },
);

test(
  "Invalid Date on rule createdAt or updatedAt is rejected",
  () => {
    const engine = new EnterpriseAlertEngine();

    assert.throws(
      () =>
        engine.createRule(
          makeRuleInput({
            ruleId: "rule-invalid-created-at",
            createdAt: new Date("invalid"),
          }),
        ),
      /createdAt/i,
    );
    assert.equal(engine.get("rule-invalid-created-at"), undefined);

    const validRule: EnterpriseAlertRule = {
      ruleId: "rule-direct",
      workspaceId: "workspace-a",
      name: "Direct Validation Rule",
      description: "Direct assertion test",
      enabled: true,
      source: "audit",
      severity: "HIGH",
      dedupeWindowMs: 300_000,
      createdAt: new Date("2026-06-01T12:00:00.000Z"),
      updatedAt: new Date("2026-06-01T12:00:00.000Z"),
      metadata: Object.freeze({}),
    };

    assert.throws(
      () =>
        assertEnterpriseAlertRule({
          ...validRule,
          createdAt: new Date("invalid"),
        }),
      /createdAt/i,
    );

    assert.throws(
      () =>
        assertEnterpriseAlertRule({
          ...validRule,
          updatedAt: new Date("invalid"),
        }),
      /updatedAt/i,
    );
  },
);

test(
  "Invalid Date on event occurredAt is rejected by evaluate without poisoning dedupe state",
  () => {
    const engine = new EnterpriseAlertEngine();
    engine.createRule(makeRuleInput());

    assert.throws(
      () =>
        engine.evaluate(
          makeEvent({
            traceId: "trace-invalid-date",
            occurredAt: new Date("invalid"),
          }),
        ),
      /occurredAt/i,
    );

    const validFirst = engine.evaluate(
      makeEvent({
        traceId: "trace-invalid-date",
        occurredAt: new Date("2026-06-01T12:00:00.000Z"),
      }),
    );
    const validDuplicate = engine.evaluate(
      makeEvent({
        traceId: "trace-invalid-date",
        occurredAt: new Date("2026-06-01T12:01:00.000Z"),
      }),
    );

    assert.equal(validFirst.length, 1);
    assert.equal(validDuplicate.length, 0);
  },
);
