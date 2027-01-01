import { isDeepStrictEqual } from "node:util";
import { deserialize, serialize } from "node:v8";

import {
  EnterpriseAlertEngine,
  type EnterpriseAlertEvent,
  type EnterpriseAlertMatch,
} from "../alerts";

import {
  EnterpriseIncidentLedger,
  type EnterpriseIncident,
} from "../incidents";

import {
  EnterpriseWebhookGovernance,
  type EnterpriseWebhookEventType,
} from "../webhooks";

import {
  EnterpriseRealtimeBus,
  type EnterpriseRealtimeEvent,
} from "../realtime";

import {
  EnterpriseAuditLedger,
  type CreateEnterpriseAuditInput,
} from "../audit";

export type EnterpriseGovernanceOrchestratorInput =
  Readonly<{
    event: EnterpriseAlertEvent;

    incidentTitle?: string;
    incidentReason?: string;

    webhookId?: string;
    deliveryId?: string;
    idempotencyKey?: string;
    webhookEventType?: EnterpriseWebhookEventType;
    webhookMetadata?: Readonly<Record<string, unknown>>;
  }>;

export type EnterpriseGovernanceOrchestratorResult =
  Readonly<{
    matches: readonly EnterpriseAlertMatch[];
    incidents: readonly EnterpriseIncident[];
    webhookDeliveryId?: string;
    auditIds: readonly string[];
    realtimeEventTypes: readonly string[];
  }>;

function assertCorrelation(
  event: EnterpriseAlertEvent,
): void {
  if (
    event.occurredAt !== undefined &&
    (!(event.occurredAt instanceof Date) || Number.isNaN(event.occurredAt.getTime()))
  ) {
    throw new Error("Enterprise alert occurredAt must be a valid Date.");
  }

  if (!event.workspaceId.trim()) {
    throw new Error(
      "[ENFORCEMENT:BLOCK] Governance event requires workspace identity.",
    );
  }

  if (!event.traceId?.trim()) {
    throw new Error(
      "[ENFORCEMENT:BLOCK] Governance event requires traceId.",
    );
  }

  if (!event.decisionId?.trim()) {
    throw new Error(
      "[ENFORCEMENT:BLOCK] Governance event requires decisionId.",
    );
  }

  if (!event.executionId?.trim()) {
    throw new Error(
      "[ENFORCEMENT:BLOCK] Governance event requires executionId.",
    );
  }

  if (!event.evidenceId?.trim()) {
    throw new Error(
      "[ENFORCEMENT:BLOCK] Governance event requires evidenceId.",
    );
  }

  if (!event.agentId?.trim()) {
    throw new Error(
      "[ENFORCEMENT:BLOCK] Governance event requires agentId.",
    );
  }

  if (
    event.riskScore !== undefined &&
    (
      !Number.isInteger(event.riskScore) ||
      event.riskScore < 0 ||
      event.riskScore > 100
    )
  ) {
    throw new Error(
      "[ENFORCEMENT:BLOCK] Governance event riskScore is invalid.",
    );
  }
}

function buildIncidentId(
  match: Pick<EnterpriseAlertMatch, "ruleId" | "workspaceId" | "traceId" | "decisionId" | "executionId">,
): string {
  return [
    "incident",
    match.ruleId,
    match.workspaceId,
    match.traceId,
    match.decisionId,
    match.executionId,
  ].join(":");
}

function buildAuditId(
  traceId: string,
  incidentId: string,
): string {
  return [
    "incident-audit",
    traceId,
    incidentId,
  ].join(":");
}

function freezeMetadata(
  metadata: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    ...metadata,
  });
}

type ProcessingState = {
  readonly completed: Map<string, string>;
  readonly inFlight: Set<string>;
  readonly failed: Set<string>;
  readonly webhookRequests: Map<string, { comparable: boolean; value: unknown }>;
};

type WebhookRequest = readonly [
  string | undefined, string | undefined, string | undefined,
  EnterpriseWebhookEventType | undefined, Readonly<Record<string, unknown>> | undefined,
];

// The incident ledger outlives individual orchestrators and owns their state.
const processingStates = new WeakMap<EnterpriseIncidentLedger, ProcessingState>();

/**
 * The alert event does not say whether an allowed action ran, so ALLOW maps to
 * "not_executed", the status the runtime also records at decision time.
 */
const ENFORCEMENT_STATUS_BY_DECISION = {
  ALLOW: "not_executed",
  BLOCK: "prevented",
  ESCALATE: "escalated",
} as const;

export class EnterpriseGovernanceOrchestrator {
  private readonly processing: ProcessingState;

  constructor(
    private readonly alerts: EnterpriseAlertEngine,
    private readonly incidents: EnterpriseIncidentLedger,
    private readonly webhooks: EnterpriseWebhookGovernance,
    private readonly realtime: EnterpriseRealtimeBus,
    private readonly audit: EnterpriseAuditLedger,
  ) {
    const state = processingStates.get(incidents) ?? {
      completed: new Map<string, string>(),
      inFlight: new Set<string>(),
      failed: new Set<string>(),
      webhookRequests: new Map<string, { comparable: boolean; value: unknown }>(),
    };
    processingStates.set(incidents, state);
    this.processing = state;
  }

  async process(
    input: EnterpriseGovernanceOrchestratorInput,
  ): Promise<EnterpriseGovernanceOrchestratorResult> {
    assertCorrelation(input.event);

    const event = {
      ...input.event,
      ...(input.event.occurredAt !== undefined
        ? { occurredAt: new Date(input.event.occurredAt.getTime()) }
        : {}),
    };
    // The alert engine treats source and audit identity as distinct inputs.
    const key = JSON.stringify([
      event.workspaceId, event.traceId, event.decisionId, event.executionId,
      event.evidenceId, event.agentId, event.source, event.auditId ?? "",
    ]);
    if (this.processing.inFlight.has(key)) {
      throw new Error("[ENFORCEMENT:BLOCK] Governance processing is in-flight for this correlation.");
    }

    const webhookRequest: WebhookRequest = [
      input.webhookId, input.deliveryId, input.idempotencyKey,
      input.webhookEventType, input.webhookMetadata,
    ];
    let hasNewRule = false;
    const newIncidentIds: string[] = [];
    let hasDifferentWork = false;
    let hasMatchingWork = false;
    let hasChangedDecision = false;
    for (const rule of this.alerts.matchingRules(event)) {
      const incidentId = buildIncidentId({ ...event, ruleId: rule.ruleId });
      const existing = this.incidents.get(incidentId);
      if (!existing) {
        hasNewRule = true;
        newIncidentIds.push(incidentId);
        continue;
      }
      if (this.processing.failed.has(incidentId)) {
        throw new Error("[ENFORCEMENT:BLOCK] Governance processing is failed for this incident.");
      }
      if (
        rule.dedupeWindowMs <= 0 ||
        this.processing.completed.get(incidentId) !== key ||
        existing.workspaceId !== event.workspaceId
      ) {
        throw new Error(`Enterprise incident already exists: ${incidentId}`);
      }
      const previous = this.processing.webhookRequests.get(incidentId);
      // The decision is not part of the correlation identity, so compare it
      // with the one recorded on the incident.
      if (existing.metadata.decision !== (event.decision ?? "ESCALATE")) {
        hasChangedDecision = true;
      } else if (previous?.comparable && isDeepStrictEqual(previous.value, webhookRequest)) {
        hasMatchingWork = true;
      } else {
        hasDifferentWork = true;
      }
    }
    if (hasChangedDecision && !hasNewRule && !hasMatchingWork) {
      throw new Error("[ENFORCEMENT:BLOCK] Governance replay has a different decision.");
    }
    if (hasDifferentWork && !hasNewRule && !hasMatchingWork) {
      throw new Error("[ENFORCEMENT:BLOCK] Governance replay has different or unverifiable webhook work.");
    }

    let snapshot: { comparable: boolean; value: unknown };
    let work: WebhookRequest;
    try {
      // V8 serialization copies typed-array contents even when their source
      // uses shared memory. Direct shared buffers that cannot be serialized
      // are treated as unverifiable by the catch below.
      const serialized = serialize(webhookRequest);
      snapshot = { comparable: true, value: deserialize(serialized) };
      // Keep the execution copy separate from the private comparison copy.
      work = deserialize(serialized) as WebhookRequest;
      if (!isDeepStrictEqual(snapshot.value, webhookRequest)) {
        throw new Error("Webhook work cannot be copied without changing it.");
      }
    } catch {
      // Reject before alert evaluation or side effects if the request cannot
      // be copied faithfully for both execution and replay comparison.
      throw new Error("[ENFORCEMENT:BLOCK] Governance webhook work is unverifiable.");
    }

    this.processing.inFlight.add(key);
    try {
      const stableInput: EnterpriseGovernanceOrchestratorInput = {
        ...input,
        event,
        webhookId: work[0], deliveryId: work[1], idempotencyKey: work[2],
        webhookEventType: work[3], webhookMetadata: work[4],
      };
      const result = await this.processValidated(stableInput, key, snapshot);
      if (newIncidentIds.some((incidentId) => this.processing.completed.get(incidentId) !== key)) {
        throw new Error("[ENFORCEMENT:BLOCK] New governance work was not processed.");
      }
      return result;
    } finally {
      this.processing.inFlight.delete(key);
    }
  }

  private async processValidated(
    input: EnterpriseGovernanceOrchestratorInput,
    eventKey: string,
    webhookSnapshot: { comparable: boolean; value: unknown },
  ): Promise<EnterpriseGovernanceOrchestratorResult> {
    const matches =
      this.alerts.evaluate(input.event);

    const createdIncidents: EnterpriseIncident[] = [];
    const auditIds: string[] = [];
    const realtimeEventTypes: string[] = [];

    let webhookDeliveryId: string | undefined;

    for (const match of matches) {
      const traceId = match.traceId;
      const decisionId = match.decisionId;
      const executionId = match.executionId;
      const evidenceId = match.evidenceId;
      const agentId = match.agentId;

      if (
        !traceId ||
        !decisionId ||
        !executionId ||
        !evidenceId ||
        !agentId
      ) {
        throw new Error(
          "[ENFORCEMENT:BLOCK] Alert match is missing canonical correlation identity.",
        );
      }

      const incidentId =
        buildIncidentId(match);

      // A dedupe entry can expire while its incident remains in the ledger.
      // Treat the same correlation as an already processed match, while
      // leaving conflicting identities to the ledger's duplicate-ID check.
      const existing = this.incidents.getForWorkspace(
        match.workspaceId,
        incidentId,
      );
      if (
        existing &&
        this.processing.completed.get(incidentId) === eventKey &&
        (this.alerts.get(match.ruleId)?.dedupeWindowMs ?? 0) > 0 &&
        existing.traceId === traceId &&
        existing.decisionId === decisionId &&
        existing.executionId === executionId &&
        existing.evidenceId === evidenceId &&
        existing.agentId === agentId
      ) {
        continue;
      }

      const incidentAuditId =
        buildAuditId(
          traceId,
          incidentId,
        );

      const decision =
        input.event.decision ??
        "ESCALATE";

      const riskScore =
        input.event.riskScore ??
        0;

      const incident =
        this.incidents.create({
          incidentId,
          workspaceId:
            match.workspaceId,

          severity:
            match.severity,


          source:
            "decision",

          title:
            input.incidentTitle ??
            `Governance alert: ${match.ruleId}`,

          reason:
            input.incidentReason ??
            match.reason,

          traceId,
          decisionId,
          executionId,
          evidenceId,

          auditId:
            incidentAuditId,

          agentId,

          metadata:
            freezeMetadata({
              alertRuleId:
                match.ruleId,

              decision,
              riskScore,
            }),
        });

      // A created incident is durable in this ledger even if a later step
      // fails. Retain its failure marker until every downstream step succeeds.
      this.processing.failed.add(incidentId);

      createdIncidents.push(
        incident,
      );

      const auditInput:
        CreateEnterpriseAuditInput = {
          auditId:
            incidentAuditId,

          workspaceId:
            match.workspaceId,

          traceId,
          decisionId,
          executionId,
          evidenceId,

          agentId,

          action:
            "incident.create",

          resourceType:
            "incident",

          resource:
            incident.incidentId,

          decision,

          riskScore,

          enforcementStatus:
            ENFORCEMENT_STATUS_BY_DECISION[decision],

          eventType:
            "incident",

          reason:
            match.reason,

          createdAt:
            new Date().toISOString(),

          metadata:
            freezeMetadata({
              incidentId:
                incident.incidentId,

              alertRuleId:
                match.ruleId,
            }),
        };

      const auditRecord =
        this.audit.create(
          auditInput,
        );

      auditIds.push(
        auditRecord.auditId,
      );

      const realtimeEvent:
        EnterpriseRealtimeEvent = {
          id:
            [
              "realtime",
              incident.incidentId,
            ].join(":"),

          workspaceId:
            incident.workspaceId,

          type:
            "incident.created",

          traceId,
          decisionId,
          executionId,
          evidenceId,

          agentId,

          action:
            "incident.create",

          decision,
          riskScore,

          timestamp:
            new Date(),

          metadata:
            freezeMetadata({
              incidentId:
                incident.incidentId,

              alertRuleId:
                match.ruleId,

              auditId:
                auditRecord.auditId,
            }),
        };

      await this.realtime.publish(
        realtimeEvent,
      );

      realtimeEventTypes.push(
        realtimeEvent.type,
      );

      if (
        input.webhookId &&
        input.deliveryId &&
        input.idempotencyKey &&
        input.webhookEventType
      ) {
        const delivery =
          this.webhooks.createDelivery({
            deliveryId:
              input.deliveryId,

            webhookId:
              input.webhookId,

            workspaceId:
              match.workspaceId,

            eventType:
              input.webhookEventType,

            idempotencyKey:
              input.idempotencyKey,

            metadata:
              input.webhookMetadata,
          });

        webhookDeliveryId =
          delivery.deliveryId;
      }

      this.processing.completed.set(incidentId, eventKey);
      this.processing.webhookRequests.set(incidentId, webhookSnapshot);
      this.processing.failed.delete(incidentId);
    }

    return Object.freeze({
      matches:
        Object.freeze([
          ...matches,
        ]),

      incidents:
        Object.freeze([
          ...createdIncidents,
        ]),

      ...(webhookDeliveryId !== undefined
        ? {
            webhookDeliveryId,
          }
        : {}),

      auditIds:
        Object.freeze([
          ...auditIds,
        ]),

      realtimeEventTypes:
        Object.freeze([
          ...realtimeEventTypes,
        ]),
    });
  }
}
