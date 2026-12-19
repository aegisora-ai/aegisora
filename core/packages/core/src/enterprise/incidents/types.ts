export type EnterpriseIncidentSeverity =
  | "LOW"
  | "MEDIUM"
  | "HIGH"
  | "CRITICAL";

export type EnterpriseIncidentStatus =
  | "OPEN"
  | "ACKNOWLEDGED"
  | "INVESTIGATING"
  | "RESOLVED"
  | "CLOSED";

export type EnterpriseIncidentSource =
  | "policy"
  | "risk"
  | "decision"
  | "execution"
  | "approval"
  | "evidence"
  | "audit"
  | "runtime"
  | "webhook"
  | "manual";

export type EnterpriseIncidentTransition =
  | "ACKNOWLEDGE"
  | "START_INVESTIGATION"
  | "RESOLVE"
  | "CLOSE"
  | "REOPEN";

export type EnterpriseIncident = Readonly<{
  incidentId: string;
  workspaceId: string;

  severity: EnterpriseIncidentSeverity;
  status: EnterpriseIncidentStatus;
  source: EnterpriseIncidentSource;

  title: string;
  reason: string;

  traceId?: string;
  decisionId?: string;
  executionId?: string;
  evidenceId?: string;
  auditId?: string;
  agentId?: string;
  actorId?: string;

  createdAt: Date;
  updatedAt: Date;

  acknowledgedAt?: Date;
  resolvedAt?: Date;
  closedAt?: Date;

  metadata: Readonly<Record<string, unknown>>;
}>;

export type CreateEnterpriseIncidentInput = Readonly<{
  incidentId: string;
  workspaceId: string;

  severity: EnterpriseIncidentSeverity;
  source: EnterpriseIncidentSource;

  title: string;
  reason: string;

  traceId?: string;
  decisionId?: string;
  executionId?: string;
  evidenceId?: string;
  auditId?: string;
  agentId?: string;
  actorId?: string;

  createdAt?: Date;
  metadata?: Readonly<Record<string, unknown>>;
}>;

function assertNonEmpty(
  value: string,
  field: string,
): void {
  if (!value.trim()) {
    throw new Error(
      `Enterprise incident requires ${field}.`,
    );
  }
}

function assertValidDate(
  value: unknown,
  field: string,
): void {
  if (
    !(value instanceof Date) ||
    Number.isNaN(value.getTime())
  ) {
    throw new Error(
      `Enterprise incident ${field} must be a valid Date.`,
    );
  }
}

export function assertEnterpriseIncident(
  incident: EnterpriseIncident,
): void {
  assertNonEmpty(
    incident.incidentId,
    "incidentId",
  );

  assertNonEmpty(
    incident.workspaceId,
    "workspaceId",
  );

  assertNonEmpty(
    incident.title,
    "title",
  );

  assertNonEmpty(
    incident.reason,
    "reason",
  );

  assertNonEmpty(
    incident.source,
    "source",
  );

  assertValidDate(
    incident.createdAt,
    "createdAt",
  );

  assertValidDate(
    incident.updatedAt,
    "updatedAt",
  );

  if (
    incident.acknowledgedAt !==
    undefined
  ) {
    assertValidDate(
      incident.acknowledgedAt,
      "acknowledgedAt",
    );
  }

  if (
    incident.resolvedAt !==
    undefined
  ) {
    assertValidDate(
      incident.resolvedAt,
      "resolvedAt",
    );
  }

  if (
    incident.closedAt !==
    undefined
  ) {
    assertValidDate(
      incident.closedAt,
      "closedAt",
    );
  }
}

export function cloneIncidentMetadata(
  metadata?: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    ...(metadata ?? {}),
  });
}
