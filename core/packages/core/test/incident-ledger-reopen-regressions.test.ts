import assert from "node:assert/strict";
import test from "node:test";

import {
  assertEnterpriseIncident,
  EnterpriseIncidentLedger,
} from "../src/enterprise/incidents";

function makeIncidentInput(
  overrides: Record<string, unknown> = {},
) {
  return {
    incidentId: "incident-reopen-1",
    workspaceId: "workspace-a",
    severity: "HIGH" as const,
    source: "policy" as const,
    title: "Policy violation detected",
    reason: "Agent attempted a protected operation.",
    traceId: "trace-reopen-1",
    decisionId: "decision-reopen-1",
    executionId: "execution-reopen-1",
    evidenceId: "evidence-reopen-1",
    auditId: "audit-reopen-1",
    agentId: "agent-a",
    metadata: {
      origin: "runtime",
    },
    ...overrides,
  };
}

test(
  "REOPEN from RESOLVED clears acknowledgedAt, resolvedAt, and closedAt",
  () => {
    const ledger = new EnterpriseIncidentLedger();
    ledger.create(makeIncidentInput());

    ledger.transition("workspace-a", "incident-reopen-1", "ACKNOWLEDGE");
    ledger.transition(
      "workspace-a",
      "incident-reopen-1",
      "START_INVESTIGATION",
    );
    const resolved = ledger.transition(
      "workspace-a",
      "incident-reopen-1",
      "RESOLVE",
    );

    assert.ok(resolved.acknowledgedAt instanceof Date);
    assert.ok(resolved.resolvedAt instanceof Date);

    const reopened = ledger.transition(
      "workspace-a",
      "incident-reopen-1",
      "REOPEN",
    );

    assert.equal(reopened.status, "OPEN");
    assert.equal(reopened.acknowledgedAt, undefined);
    assert.equal(reopened.resolvedAt, undefined);
    assert.equal(reopened.closedAt, undefined);

    const stored = ledger.getForWorkspace("workspace-a", "incident-reopen-1");
    assert.equal(stored?.acknowledgedAt, undefined);
    assert.equal(stored?.resolvedAt, undefined);
    assert.equal(stored?.closedAt, undefined);
  },
);

test(
  "REOPEN from CLOSED clears prior lifecycle timestamps across unacknowledged next cycle",
  () => {
    const ledger = new EnterpriseIncidentLedger();
    ledger.create(makeIncidentInput({ incidentId: "incident-reopen-2" }));

    const acknowledged = ledger.transition(
      "workspace-a",
      "incident-reopen-2",
      "ACKNOWLEDGE",
    );
    const resolved = ledger.transition(
      "workspace-a",
      "incident-reopen-2",
      "RESOLVE",
    );
    const closed = ledger.transition(
      "workspace-a",
      "incident-reopen-2",
      "CLOSE",
    );

    assert.equal(closed.acknowledgedAt, acknowledged.acknowledgedAt);
    assert.equal(closed.resolvedAt, resolved.resolvedAt);
    assert.ok(closed.closedAt instanceof Date);

    const reopened = ledger.transition(
      "workspace-a",
      "incident-reopen-2",
      "REOPEN",
    );

    assert.equal(reopened.status, "OPEN");
    assert.equal(reopened.acknowledgedAt, undefined);
    assert.equal(reopened.resolvedAt, undefined);
    assert.equal(reopened.closedAt, undefined);

    const investigating = ledger.transition(
      "workspace-a",
      "incident-reopen-2",
      "START_INVESTIGATION",
    );

    assert.equal(investigating.status, "INVESTIGATING");
    assert.equal(investigating.acknowledgedAt, undefined);
    assert.equal(investigating.resolvedAt, undefined);
    assert.equal(investigating.closedAt, undefined);
  },
);

test(
  "ACKNOWLEDGE after REOPEN records a fresh acknowledgedAt timestamp",
  async () => {
    const ledger = new EnterpriseIncidentLedger();
    ledger.create(makeIncidentInput({ incidentId: "incident-reopen-3" }));

    const firstAck = ledger.transition(
      "workspace-a",
      "incident-reopen-3",
      "ACKNOWLEDGE",
    );
    assert.ok(firstAck.acknowledgedAt instanceof Date);
    const firstAckMs = firstAck.acknowledgedAt.getTime();

    ledger.transition("workspace-a", "incident-reopen-3", "RESOLVE");
    ledger.transition("workspace-a", "incident-reopen-3", "CLOSE");

    await new Promise((resolve) => setTimeout(resolve, 15));

    const reopened = ledger.transition(
      "workspace-a",
      "incident-reopen-3",
      "REOPEN",
    );

    await new Promise((resolve) => setTimeout(resolve, 15));

    const secondAck = ledger.transition(
      "workspace-a",
      "incident-reopen-3",
      "ACKNOWLEDGE",
    );

    assert.ok(secondAck.acknowledgedAt instanceof Date);
    assert.notEqual(secondAck.acknowledgedAt, firstAck.acknowledgedAt);
    assert.ok(secondAck.acknowledgedAt.getTime() > firstAckMs);
    assert.ok(
      secondAck.acknowledgedAt.getTime() >= reopened.updatedAt.getTime(),
    );
  },
);

test(
  "ledger.create rejects Invalid Date createdAt without storing incident",
  () => {
    const ledger = new EnterpriseIncidentLedger();

    assert.throws(
      () =>
        ledger.create(
          makeIncidentInput({
            incidentId: "incident-invalid-created",
            createdAt: new Date("invalid"),
          }),
        ),
      /createdAt/,
    );

    assert.equal(ledger.get("incident-invalid-created"), undefined);
  },
);

test(
  "assertEnterpriseIncident rejects Invalid Date on createdAt and updatedAt",
  () => {
    const ledger = new EnterpriseIncidentLedger();
    const valid = ledger.create(
      makeIncidentInput({ incidentId: "incident-valid-base" }),
    );

    assert.throws(
      () =>
        assertEnterpriseIncident({
          ...valid,
          createdAt: new Date("invalid"),
        }),
      /createdAt/,
    );

    assert.throws(
      () =>
        assertEnterpriseIncident({
          ...valid,
          updatedAt: new Date(Number.NaN),
        }),
      /updatedAt/,
    );
  },
);

test(
  "assertEnterpriseIncident rejects Invalid Date and non-Date on optional timestamps",
  () => {
    const ledger = new EnterpriseIncidentLedger();
    const valid = ledger.create(
      makeIncidentInput({ incidentId: "incident-optional-dates" }),
    );

    assert.doesNotThrow(() =>
      assertEnterpriseIncident({
        ...valid,
        acknowledgedAt: undefined,
        resolvedAt: undefined,
        closedAt: undefined,
      }),
    );

    assert.throws(
      () =>
        assertEnterpriseIncident({
          ...valid,
          acknowledgedAt: new Date("invalid"),
        }),
      /acknowledgedAt/,
    );

    assert.throws(
      () =>
        assertEnterpriseIncident({
          ...valid,
          resolvedAt: new Date("invalid"),
        }),
      /resolvedAt/,
    );

    assert.throws(
      () =>
        assertEnterpriseIncident({
          ...valid,
          closedAt: new Date("invalid"),
        }),
      /closedAt/,
    );

    assert.throws(
      () =>
        assertEnterpriseIncident({
          ...valid,
          closedAt: "2026-01-01T00:00:00Z" as unknown as Date,
        }),
      /closedAt/,
    );
  },
);

test(
  "ledger.transition rejects Invalid Date timestamps during lifecycle validation",
  () => {
    const ledger = new EnterpriseIncidentLedger();
    ledger.create(
      makeIncidentInput({ incidentId: "incident-corrupted-ack" }),
    );

    const acknowledged = ledger.transition(
      "workspace-a",
      "incident-corrupted-ack",
      "ACKNOWLEDGE",
    );
    assert.ok(acknowledged.acknowledgedAt instanceof Date);

    acknowledged.acknowledgedAt.setTime(Number.NaN);

    assert.throws(
      () =>
        ledger.transition(
          "workspace-a",
          "incident-corrupted-ack",
          "START_INVESTIGATION",
        ),
      /acknowledgedAt/,
    );
  },
);
