import type {
  CreateEnterpriseUsageEventInput,
  EnterpriseUsageEvent,
} from "@aegisora/core";

export interface SupabaseUsageLedgerInsertClient {
  from(
    table: string,
  ): {
    insert(
      row: Record<string, unknown>,
    ): PromiseLike<{
      error: unknown;
    }>;
  };
}

export interface SupabaseUsageLedgerWriterConfig {
  readonly client: SupabaseUsageLedgerInsertClient;
  readonly tableName?: string;
}

function requireSafeNonNegativeInt(
  name: string,
  value: unknown,
): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `[USAGE_LEDGER:INVALID] ${name} must be a non-negative safe integer`,
    );
  }
  return value;
}

function validateCanonicalInput(
  input: CreateEnterpriseUsageEventInput,
): void {
  const requiredFields: Array<
    keyof CreateEnterpriseUsageEventInput
  > = [
    "eventId",
    "workspaceId",
    "traceId",
    "decisionId",
    "executionId",
    "evidenceId",
    "agentId",
    "providerId",
    "modelId",
  ];

  for (const field of requiredFields) {
    const value = input[field];

    if (
      typeof value !== "string" ||
      value.trim().length === 0
    ) {
      throw new Error(
        `[USAGE_LEDGER:INVALID] ${String(field)} is required`,
      );
    }
  }

  if (input.outcome !== "executed" && input.outcome !== "failed") {
    throw new Error(
      "[USAGE_LEDGER:INVALID] outcome must be \"executed\" or \"failed\"",
    );
  }

  if (
    input.eventType !== undefined &&
    input.eventType !== "provider.execution"
  ) {
    throw new Error(
      "[USAGE_LEDGER:INVALID] eventType must be \"provider.execution\"",
    );
  }

  if (!input.usage || typeof input.usage !== "object") {
    throw new Error(
      "[USAGE_LEDGER:INVALID] usage is required",
    );
  }

  const promptTokens = requireSafeNonNegativeInt(
    "usage.promptTokens",
    input.usage.promptTokens,
  );
  const completionTokens = requireSafeNonNegativeInt(
    "usage.completionTokens",
    input.usage.completionTokens,
  );
  const totalTokens = requireSafeNonNegativeInt(
    "usage.totalTokens",
    input.usage.totalTokens,
  );

  if (totalTokens !== promptTokens + completionTokens) {
    throw new Error(
      "[USAGE_LEDGER:INVALID] usage.totalTokens must equal promptTokens + completionTokens",
    );
  }

  if (
    input.createdAt !== undefined &&
    (typeof input.createdAt !== "string" ||
      input.createdAt.trim().length === 0 ||
      Number.isNaN(Date.parse(input.createdAt)))
  ) {
    throw new Error(
      "[USAGE_LEDGER:INVALID] createdAt must be a valid ISO timestamp",
    );
  }
}

function serializeUsageEvent(
  event: EnterpriseUsageEvent,
): Record<string, unknown> {
  return {
    event_id: event.eventId,
    workspace_id: event.workspaceId,

    trace_id: event.traceId,
    decision_id: event.decisionId,
    execution_id: event.executionId,
    evidence_id: event.evidenceId,

    agent_id: event.agentId,
    provider_id: event.providerId,
    model_id: event.modelId,

    event_type: event.eventType,
    outcome: event.outcome,

    prompt_tokens: event.usage.promptTokens,
    completion_tokens: event.usage.completionTokens,
    total_tokens: event.usage.totalTokens,

    created_at: event.createdAt,
    metadata: event.metadata,
  };
}

export class SupabaseEnterpriseUsageLedgerWriter {
  private readonly tableName: string;

  constructor(
    private readonly config: SupabaseUsageLedgerWriterConfig,
  ) {
    this.tableName =
      config.tableName ??
      "enterprise_usage_ledger";
  }

  async create(
    input: CreateEnterpriseUsageEventInput,
  ): Promise<EnterpriseUsageEvent> {
    validateCanonicalInput(input);

    const event: EnterpriseUsageEvent =
      Object.freeze({
        ...input,

        eventType:
          input.eventType ??
          "provider.execution",

        createdAt:
          input.createdAt ??
          new Date().toISOString(),

        usage: Object.freeze({
          ...input.usage,
        }),

        metadata: Object.freeze({
          ...(input.metadata ?? {}),
        }),
      });

    const result =
      await this.config.client
        .from(this.tableName)
        .insert(
          serializeUsageEvent(event),
        );

    if (result.error) {
      throw new Error(
        `[USAGE_LEDGER:PERSISTENCE] failed to persist usage event ${event.eventId}`,
        {
          cause: result.error,
        },
      );
    }

    return event;
  }
}

export function toSupabaseUsageLedgerRow(
  event: EnterpriseUsageEvent,
): Record<string, unknown> {
  return serializeUsageEvent(event);
}