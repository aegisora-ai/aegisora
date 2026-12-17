import type {
  CreateEnterpriseEvidenceInput,
  EnterpriseEvidenceRecord,
} from "./types";

import {
  EnterpriseEvidenceAccessDeniedError,
  EnterpriseEvidenceAlreadyExistsError,
  EnterpriseEvidenceInvalidError,
  EnterpriseEvidenceNotFoundError,
} from "./types";

function cloneMetadata(
  metadata: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    ...metadata,
  });
}

function validateInput(
  input: CreateEnterpriseEvidenceInput,
): void {

  if (!input.evidenceId.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "evidenceId is required.",
    );
  }

  if (!input.workspaceId.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "workspaceId is required.",
    );
  }

  if (!input.traceId.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "traceId is required.",
    );
  }

  if (!input.decisionId.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "decisionId is required.",
    );
  }

  if (!input.executionId.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "executionId is required.",
    );
  }

  if (!input.agentId.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "agentId is required.",
    );
  }

  if (
    !Number.isInteger(input.riskScore) ||
    input.riskScore < 0 ||
    input.riskScore > 100
  ) {
    throw new EnterpriseEvidenceInvalidError(
      "riskScore must be an integer between 0 and 100.",
    );
  }

  if (
    input.policyVersion !== undefined &&
    (
      !Number.isInteger(input.policyVersion) ||
      input.policyVersion < 1
    )
  ) {
    throw new EnterpriseEvidenceInvalidError(
      "policyVersion must be a positive integer.",
    );
  }

  if (!input.resourceType.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "resourceType is required.",
    );
  }

  if (!input.action.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "action is required.",
    );
  }

  if (!input.reason.trim()) {
    throw new EnterpriseEvidenceInvalidError(
      "reason is required.",
    );
  }

  const createdAt =
    new Date(input.createdAt ?? new Date().toISOString());

  if (Number.isNaN(createdAt.getTime())) {
    throw new EnterpriseEvidenceInvalidError(
      "createdAt must be a valid timestamp.",
    );
  }
}

export class EnterpriseEvidenceLedger {

  private readonly records =
    new Map<string, EnterpriseEvidenceRecord>();

  private readonly history =
    new Map<string, EnterpriseEvidenceRecord[]>();

  create(
    input: CreateEnterpriseEvidenceInput,
  ): EnterpriseEvidenceRecord {

    validateInput(input);

    if (this.records.has(input.evidenceId)) {
      throw new EnterpriseEvidenceAlreadyExistsError(
        input.evidenceId,
      );
    }

    const record: EnterpriseEvidenceRecord = {
      evidenceId:
        input.evidenceId,

      workspaceId:
        input.workspaceId,

      traceId:
        input.traceId,

      decisionId:
        input.decisionId,

      executionId:
        input.executionId,

      agentId:
        input.agentId,

      ...(input.approvalId !== undefined
        ? { approvalId: input.approvalId }
        : {}),

      ...(input.policyVersion !== undefined
        ? { policyVersion: input.policyVersion }
        : {}),

      riskScore:
        input.riskScore,

      finalDecision:
        input.finalDecision,

      enforcementStatus:
        input.enforcementStatus,

      executionOutcome:
        input.executionOutcome ?? "not_attempted",

      revision: 1,

      resourceType:
        input.resourceType,

      action:
        input.action,

      ...(input.tool !== undefined
        ? { tool: input.tool }
        : {}),

      reason:
        input.reason,

      createdAt:
        input.createdAt ??
        new Date().toISOString(),

      metadata:
        cloneMetadata(
          input.metadata ?? {},
        ),
    };

    const frozen =
      Object.freeze(record);

    this.records.set(
      frozen.evidenceId,
      frozen,
    );

    this.history.set(
      frozen.evidenceId,
      [frozen],
    );

    return frozen;
  }

  finalize(input: {
    evidenceId: string;
    workspaceId: string;
    traceId: string;
    decisionId: string;
    executionId: string;
    agentId: string;
    enforcementStatus: "executed" | "prevented";
    executionOutcome: "succeeded" | "failed" | "not_attempted";
    metadata?: Record<string, unknown>;
    finalizedAt?: string;
  }): EnterpriseEvidenceRecord {

    const current =
      this.records.get(input.evidenceId);

    if (!current) {
      throw new EnterpriseEvidenceNotFoundError(
        input.evidenceId,
      );
    }

    if (!input.workspaceId.trim()) {
      throw new EnterpriseEvidenceAccessDeniedError(
        "workspaceId is required.",
      );
    }

    if (current.workspaceId !== input.workspaceId) {
      throw new EnterpriseEvidenceAccessDeniedError(
        "Evidence does not belong to requested workspace.",
      );
    }

    if (
      current.traceId !== input.traceId ||
      current.decisionId !== input.decisionId ||
      current.executionId !== input.executionId ||
      current.agentId !== input.agentId
    ) {
      throw new EnterpriseEvidenceInvalidError(
        "Evidence finalization canonical identity mismatch.",
      );
    }

    if (
      current.finalDecision !== "ALLOW" ||
      current.enforcementStatus !== "not_executed" ||
      current.executionOutcome !== "not_attempted"
    ) {
      throw new EnterpriseEvidenceInvalidError(
        "Evidence has already been finalized or is not eligible for execution finalization.",
      );
    }

    if (
      input.enforcementStatus === "executed" &&
      input.executionOutcome === "not_attempted"
    ) {
      throw new EnterpriseEvidenceInvalidError(
        "Executed evidence requires succeeded or failed outcome.",
      );
    }

    if (
      input.enforcementStatus === "prevented" &&
      input.executionOutcome !== "not_attempted"
    ) {
      throw new EnterpriseEvidenceInvalidError(
        "Prevented evidence requires not_attempted outcome.",
      );
    }

    const finalizedAt =
      new Date(input.finalizedAt ?? new Date().toISOString());

    if (Number.isNaN(finalizedAt.getTime())) {
      throw new EnterpriseEvidenceInvalidError(
        "finalizedAt must be a valid timestamp.",
      );
    }

    const versions =
      this.history.get(input.evidenceId);

    if (!versions) {
      throw new EnterpriseEvidenceNotFoundError(
        input.evidenceId,
      );
    }

    const frozen: EnterpriseEvidenceRecord =
      Object.freeze({
        ...current,

        enforcementStatus:
          input.enforcementStatus,

        executionOutcome:
          input.executionOutcome,

        revision:
          (current.revision ?? 1) + 1,

        finalizedAt:
          finalizedAt.toISOString(),

        metadata:
          cloneMetadata({
            ...current.metadata,
            ...(input.metadata ?? {}),
          }),
      });

    this.records.set(
      frozen.evidenceId,
      frozen,
    );

    this.history.set(
      frozen.evidenceId,
      [...versions, frozen],
    );

    return frozen;
  }

  get(
    evidenceId: string,
  ): EnterpriseEvidenceRecord {

    const record =
      this.records.get(evidenceId);

    if (!record) {
      throw new EnterpriseEvidenceNotFoundError(
        evidenceId,
      );
    }

    return record;
  }

  getForWorkspace(
    workspaceId: string,
    evidenceId: string,
  ): EnterpriseEvidenceRecord {

    if (!workspaceId.trim()) {
      throw new EnterpriseEvidenceAccessDeniedError(
        "workspaceId is required.",
      );
    }

    const record =
      this.get(evidenceId);

    if (
      record.workspaceId !== workspaceId
    ) {
      throw new EnterpriseEvidenceAccessDeniedError(
        "Evidence does not belong to requested workspace.",
      );
    }

    return record;
  }

  listForWorkspace(
    workspaceId: string,
  ): EnterpriseEvidenceRecord[] {

    if (!workspaceId.trim()) {
      throw new EnterpriseEvidenceAccessDeniedError(
        "workspaceId is required.",
      );
    }

    return Array.from(
      this.records.values(),
    ).filter(
      (record) =>
        record.workspaceId === workspaceId,
    );
  }

  listHistoryForWorkspace(
    workspaceId: string,
  ): EnterpriseEvidenceRecord[] {

    if (!workspaceId.trim()) {
      throw new EnterpriseEvidenceAccessDeniedError(
        "workspaceId is required.",
      );
    }

    const result: EnterpriseEvidenceRecord[] = [];

    for (const versions of this.history.values()) {
      for (const record of versions) {
        if (record.workspaceId === workspaceId) {
          result.push(record);
        }
      }
    }

    return result;
  }

  list(): EnterpriseEvidenceRecord[] {
    return Array.from(
      this.records.values(),
    );
  }
}
