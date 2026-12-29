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
  match: EnterpriseAlertMatch,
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
  readonly blocked: Map<string, "in-flight" | "failed">;
  readonly webhookRequests: Map<string, { comparable: boolean; value: unknown }>;
};

// The incident ledger outlives individual orchestrators and owns their state.
const processingStates = new WeakMap<EnterpriseIncidentLedger, ProcessingState>();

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
      blocked: new Map<string, "in-flight" | "failed">(),
      webhookRequests: new Map<string, { comparable: boolean; value: unknown }>(),
    };
    processingStates.set(incidents, state);
    this.processing = state;
  }

  async process(
    input: EnterpriseGovernanceOrchestratorInput,
  ): Promise<EnterpriseGovernanceOrchestratorResult> {
    assertCorrelation(input.event);

    const event = input.event;
    // The alert engine treats source and audit identity as distinct inputs.
    const key = JSON.stringify([
      event.workspaceId, event.traceId, event.decisionId, event.executionId,
      event.evidenceId, event.agentId, event.source, event.auditId ?? "",
    ]);
    const status = this.processing.blocked.get(key);
    if (status) {
      throw new Error(`[ENFORCEMENT:BLOCK] Governance processing is ${status} for this correlation.`);
    }

    const webhookRequest = [
      input.webhookId, input.deliveryId, input.idempotencyKey,
      input.webhookEventType, input.webhookMetadata,
    ];
    const previous = this.processing.webhookRequests.get(key);
    if (previous && (!previous.comparable || !isDeepStrictEqual(previous.value, webhookRequest))) {
      throw new Error("[ENFORCEMENT:BLOCK] Governance replay has different or unverifiable webhook work.");
    }

    let snapshot: { comparable: boolean; value: unknown };
    try {
      // V8 serialization copies typed-array contents even when their source
      // uses shared memory. Direct shared buffers that cannot be serialized
      // are treated as unverifiable by the catch below.
      snapshot = { comparable: true, value: deserialize(serialize(webhookRequest)) };
    } catch {
      // Non-cloneable metadata may still be processed, but its replay cannot
      // be safely compared and must not be silently accepted.
      snapshot = { comparable: false, value: undefined };
    }

    this.processing.blocked.set(key, "in-flight");
    try {
      const result = await this.processValidated(input, key);
      if (result.incidents.length > 0 && !previous) {
        this.processing.webhookRequests.set(key, snapshot);
      }
      this.processing.blocked.delete(key);
      return result;
    } catch (error) {
      // Alert evaluation and downstream operations can have partial effects.
      // Keep retries fail-closed for the lifetime of this incident ledger;
      // this orchestrator has no safe automatic reconciliation mechanism.
      this.processing.blocked.set(key, "failed");
      throw error;
    }
  }

  private async processValidated(
    input: EnterpriseGovernanceOrchestratorInput,
    eventKey: string,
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
            "prevented",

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
