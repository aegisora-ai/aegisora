import type { RuntimeContext } from "../context/runtime-context";
import type { EnforcementRequest, EnforcementResult } from "../enforcement/types";
import type { ProviderResponse } from "../providers/base-provider";

export interface AgentBudget {
  readonly maxToolCalls?: number;
  readonly maxTokens?: number;
  /** Fixed window starting at the first reservation. Defaults to runtime lifetime. */
  readonly windowMs?: number;
}

interface Counters {
  startedAt: number;
  tools: number;
  tokens: number;
}

interface Account {
  limits: AgentBudget;
  current?: Counters;
}

const accounts = new WeakMap<RuntimeContext, Map<string, Account>>();

export function configureBudgets(
  context: RuntimeContext,
  budgets: Readonly<Record<string, AgentBudget>>,
): void {
  if (!budgets || typeof budgets !== "object" || Array.isArray(budgets)) {
    throw new TypeError("agentBudgets must be an object keyed by agent ID");
  }
  const entries = new Map<string, Account>();
  for (const [id, budget] of Object.entries(budgets)) {
    const { maxToolCalls, maxTokens, windowMs } = budget ?? {};
    if (!id.trim() || (maxToolCalls === undefined && maxTokens === undefined)) {
      throw new TypeError("An agent budget requires an agent ID and at least one limit");
    }
    for (const [key, value] of Object.entries({ maxToolCalls, maxTokens, windowMs })) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < (key === "windowMs" ? 1 : 0))) {
        throw new RangeError(`Invalid agent budget ${key}`);
      }
    }
    entries.set(id, { limits: { maxToolCalls, maxTokens, windowMs } });
  }
  accounts.set(context, entries);
}

type Reservation = {
  release(): void;
  settle?(usage: ProviderResponse["usage"]): void;
};

export function reserveBudget(
  context: RuntimeContext,
  request: EnforcementRequest,
): Reservation | string | undefined {
  const account = accounts.get(context)?.get(request.agentId);
  if (!account) return;
  const { maxToolCalls, maxTokens, windowMs } = account.limits;
  const now = performance.now();
  const current = account.current;
  const counters = !current || (windowMs !== undefined && now - current.startedAt >= windowMs)
    ? { startedAt: now, tools: 0, tokens: 0 }
    : current;

  if (request.resourceType === "tool" && maxToolCalls !== undefined) {
    if (counters.tools >= maxToolCalls) return "Agent tool-call budget exhausted";
    account.current = counters;
    counters.tools++;
    return { release() { counters.tools--; } };
  }
  if (request.resourceType !== "provider" || maxTokens === undefined) return;

  // Match the built-in providers' default output allowance. UTF-8 bytes
  // approximate input tokens without a provider-specific tokenizer.
  const input = request.input as { prompt?: unknown; systemPrompt?: unknown; maxTokens?: number };
  const output = input?.maxTokens ?? 1000;
  if (typeof input?.prompt !== "string" ||
      (input.systemPrompt !== undefined && typeof input.systemPrompt !== "string") ||
      !Number.isSafeInteger(output) || output <= 0) {
    return "Invalid provider request for agent token budget";
  }
  const reserved = Buffer.byteLength(input.prompt) + Buffer.byteLength(input.systemPrompt ?? "") + output;
  if (reserved > maxTokens - counters.tokens) return "Agent token budget exceeded";
  account.current = counters;
  counters.tokens += reserved;
  return {
    release() { counters.tokens -= reserved; },
    settle(usage) {
      if (!usage) return;
      const { promptTokens, completionTokens, totalTokens } = usage;
      if (![promptTokens, completionTokens, totalTokens].every(n => Number.isSafeInteger(n) && n >= 0) ||
          totalTokens !== promptTokens + completionTokens) return;
      // Capture the original window so a late response cannot credit a new one.
      counters.tokens += totalTokens - reserved;
    },
  };
}

// Only the original ALLOW result can settle its own reservation, once.
const pending = new WeakMap<EnforcementResult, NonNullable<Reservation["settle"]>>();

export function bindBudget(result: EnforcementResult, reservation?: Reservation): void {
  if (reservation?.settle) pending.set(result, reservation.settle);
}

export function settleBudget(result: EnforcementResult, response: ProviderResponse): void {
  const settle = pending.get(result);
  if (!settle) return;
  pending.delete(result);
  settle(response.usage);
}
