import { createHash } from "node:crypto";

import type {
  CreateEnterpriseUsageEventInput,
  EnterpriseUsageEvent,
} from "@aegisora/core";

export interface EnterpriseUsageWriter {
  /** Return the original event on an identical replay and reject conflicting data. */
  create(
    input: CreateEnterpriseUsageEventInput,
  ): Promise<EnterpriseUsageEvent>;
}

export interface EnterpriseUsageRuntimeConfig {
  readonly workspaceId: string;
  readonly writer: EnterpriseUsageWriter;
}

export interface EnterpriseUsageRuntimeInput {
  readonly traceId: string;
  readonly decisionId: string;
  readonly executionId: string;
  readonly evidenceId: string;

  readonly agentId: string;

  readonly providerId: string;
  readonly modelId: string;

  readonly outcome: "executed" | "failed";

  readonly usage: {
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
  };

  readonly metadata?: Record<string, unknown>;
}

function requireNonEmpty(
  name: string,
  value: string,
): void {
  if (
    typeof value !== "string" ||
    value.trim().length === 0
  ) {
    throw new Error(
      `Enterprise usage ${name} is required.`,
    );
  }
}

function requireSafeNonNegativeInt(
  name: string,
  value: unknown,
): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `Enterprise usage ${name} must be a non-negative safe integer.`,
    );
  }
  return value;
}

function validateRuntimeUsage(
  usage: EnterpriseUsageRuntimeInput["usage"],
): EnterpriseUsageRuntimeInput["usage"] {
  if (!usage || typeof usage !== "object") {
    throw new Error(
      "Enterprise usage token counts are required.",
    );
  }
  const promptTokens = requireSafeNonNegativeInt(
    "promptTokens",
    usage.promptTokens,
  );
  const completionTokens = requireSafeNonNegativeInt(
    "completionTokens",
    usage.completionTokens,
  );
  const totalTokens = requireSafeNonNegativeInt(
    "totalTokens",
    usage.totalTokens,
  );

  if (totalTokens !== promptTokens + completionTokens) {
    throw new Error(
      "Enterprise usage totalTokens must equal promptTokens + completionTokens.",
    );
  }

  return {
    promptTokens,
    completionTokens,
    totalTokens,
  };
}

function sanitizeMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const source = metadata ?? {};

  return Object.fromEntries(
    Object.entries(source).filter(
      ([key]) =>
        key !== "provider" &&
        key !== "model" &&
        key !== "providerId" &&
        key !== "modelId" &&
        key !== "workspaceId" &&
        key !== "traceId" &&
        key !== "decisionId" &&
        key !== "executionId" &&
        key !== "evidenceId" &&
        key !== "agentId",
    ),
  );
}

export class EnterpriseUsageRuntimeBridge {
  private readonly workspaceId: string;
  private readonly writer: EnterpriseUsageWriter;

  constructor(
    config: EnterpriseUsageRuntimeConfig,
  ) {
    requireNonEmpty(
      "workspaceId",
      config.workspaceId,
    );

    this.workspaceId = config.workspaceId;
    this.writer = config.writer;
  }

  async record(
    input: EnterpriseUsageRuntimeInput,
  ): Promise<EnterpriseUsageEvent> {
    requireNonEmpty("traceId", input.traceId);
    requireNonEmpty("decisionId", input.decisionId);
    requireNonEmpty("executionId", input.executionId);
    requireNonEmpty("evidenceId", input.evidenceId);
    requireNonEmpty("agentId", input.agentId);
    requireNonEmpty("providerId", input.providerId);
    requireNonEmpty("modelId", input.modelId);

    if (input.outcome !== "executed" && input.outcome !== "failed") {
      throw new Error(
        "Enterprise usage outcome must be \"executed\" or \"failed\".",
      );
    }

    const usage = validateRuntimeUsage(input.usage);

    // The gateway reports one provider.execution per workspace and execution.
    // Retries must reach the ledger with the same key, even across restarts.
    // Leave amounts and outcome out so conflicting reports are rejected.
    const eventId = createHash("sha256")
      .update(JSON.stringify(["provider.execution", this.workspaceId, input.executionId]))
      .digest("hex");

    return await this.writer.create({
      eventId,

      workspaceId:
        this.workspaceId,

      traceId:
        input.traceId,

      decisionId:
        input.decisionId,

      executionId:
        input.executionId,

      evidenceId:
        input.evidenceId,

      agentId:
        input.agentId,

      providerId:
        input.providerId,

      modelId:
        input.modelId,

      eventType:
        "provider.execution",

      outcome:
        input.outcome,

      usage,

      createdAt:
        new Date().toISOString(),

      metadata: {
        ...sanitizeMetadata(input.metadata),
        enterpriseWorkspaceId:
          this.workspaceId,
      },
    });
  }
}
