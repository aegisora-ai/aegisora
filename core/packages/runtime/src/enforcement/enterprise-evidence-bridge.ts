import type {
  CreateEnterpriseEvidenceInput,
  EnterpriseEvidenceRecord,
} from "@aegisora/core";

export interface EnterpriseEvidenceRuntimeFinalizationInput {
  readonly evidenceId: string;
  readonly traceId: string;
  readonly decisionId: string;
  readonly executionId: string;
  readonly agentId: string;
  readonly enforcementStatus: "executed" | "prevented";
  readonly executionOutcome: "succeeded" | "failed" | "not_attempted";
  readonly metadata?: Record<string, unknown>;
}

type EnterpriseEvidenceWriterFinalizationInput =
  EnterpriseEvidenceRuntimeFinalizationInput & {
    readonly workspaceId: string;
    readonly finalizedAt: string;
  };

export interface EnterpriseEvidenceWriter {
  create(
    input: CreateEnterpriseEvidenceInput,
  ): EnterpriseEvidenceRecord;

  finalize?(
    input: EnterpriseEvidenceWriterFinalizationInput,
  ): EnterpriseEvidenceRecord;
}

export interface EnterpriseEvidenceRuntimeConfig {
  readonly workspaceId: string;
  readonly writer: EnterpriseEvidenceWriter;
}

export interface EnterpriseEvidenceRuntimeInput {
  readonly evidenceId: string;
  readonly traceId: string;
  readonly decisionId: string;
  readonly executionId: string;
  readonly agentId: string;
  readonly approvalId?: string;
  readonly policyVersion?: number;
  readonly riskScore: number;
  readonly finalDecision:
    | "ALLOW"
    | "BLOCK"
    | "ESCALATE";
  readonly enforcementStatus:
    | "not_executed"
    | "executed"
    | "prevented"
    | "escalated";
  readonly executionOutcome?:
    | "not_attempted"
    | "succeeded"
    | "failed";
  readonly resourceType: string;
  readonly action: string;
  readonly tool?: string;
  readonly reason: string;
  readonly metadata?: Record<string, unknown>;
}

export class EnterpriseEvidenceRuntimeBridge {

  private readonly workspaceId: string;
  private readonly writer: EnterpriseEvidenceWriter;

  constructor(
    config: EnterpriseEvidenceRuntimeConfig,
  ) {
    if (!config.workspaceId.trim()) {
      throw new Error(
        "Enterprise evidence workspaceId is required.",
      );
    }

    this.workspaceId =
      config.workspaceId;

    this.writer =
      config.writer;

    if (typeof this.writer.finalize !== "function") {
      throw new Error(
        "Enterprise evidence writer must support immutable execution finalization.",
      );
    }
  }

  record(
    input: EnterpriseEvidenceRuntimeInput,
  ): EnterpriseEvidenceRecord {

    const metadata =
      input.metadata ?? {};

    const policyVersion =
      input.policyVersion !== undefined
        ? input.policyVersion
        : typeof metadata.policyVersion === "number"
          ? metadata.policyVersion
          : undefined;

    const approvalId =
      input.approvalId !== undefined
        ? input.approvalId
        : typeof metadata.approvalId === "string"
          ? metadata.approvalId
          : undefined;

    return this.writer.create({
      evidenceId:
        input.evidenceId,

      workspaceId:
        this.workspaceId,

      traceId:
        input.traceId,

      decisionId:
        input.decisionId,

      executionId:
        input.executionId,

      agentId:
        input.agentId,

      ...(approvalId !== undefined
        ? { approvalId }
        : {}),

      ...(policyVersion !== undefined
        ? { policyVersion }
        : {}),

      riskScore:
        input.riskScore,

      finalDecision:
        input.finalDecision,

      enforcementStatus:
        input.enforcementStatus,

      executionOutcome:
        input.executionOutcome ?? "not_attempted",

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
        new Date().toISOString(),

      metadata: {
        ...metadata,
        enterpriseWorkspaceId:
          this.workspaceId,
      },
    });
  }

  finalize(
    input: EnterpriseEvidenceRuntimeFinalizationInput,
  ): EnterpriseEvidenceRecord {

    const finalize =
      this.writer.finalize;

    if (typeof finalize !== "function") {
      throw new Error(
        "Enterprise evidence writer does not support finalization.",
      );
    }

    return finalize.call(
      this.writer,
      {
        ...input,

        workspaceId:
          this.workspaceId,

        finalizedAt:
          new Date().toISOString(),
      },
    );
  }
}
