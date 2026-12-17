/**
 * Decision Repository
 *
 * Handles persistence operations
 * for runtime decisions and evaluations.
 */

import type { DecisionStorageRecord, StorageAdapter } from "../types/storage";

const VALID_DECISIONS = new Set<string>(["ALLOW", "BLOCK", "ESCALATE"]);
const REPOSITORY_QUEUE_SYMBOL = Symbol.for(
  "aegisora.storage.repositoryMutationQueue",
);
const FALLBACK_QUEUES = new WeakMap<StorageAdapter, Promise<void>>();

type QueuedStorageAdapter = StorageAdapter & {
  [REPOSITORY_QUEUE_SYMBOL]?: Promise<void>;
};

function enqueueRepositoryMutation<R>(
  storage: StorageAdapter,
  fn: () => Promise<R>,
): Promise<R> {
  const target = storage as QueuedStorageAdapter;
  const current =
    target[REPOSITORY_QUEUE_SYMBOL] ??
    FALLBACK_QUEUES.get(storage) ??
    Promise.resolve();
  const next = current.then(fn, fn);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );

  if (Object.isExtensible(target)) {
    Object.defineProperty(target, REPOSITORY_QUEUE_SYMBOL, {
      value: settled,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  } else {
    FALLBACK_QUEUES.set(storage, settled);
  }

  return next;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isValidDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

export function isDecisionStorageRecord(
  record: unknown,
): record is DecisionStorageRecord {
  if (typeof record !== "object" || record === null || Array.isArray(record)) {
    return false;
  }

  const candidate = record as Record<string, unknown>;

  if (typeof candidate.id !== "string" || candidate.id.trim().length === 0) {
    return false;
  }

  if (
    typeof candidate.requestId !== "string" ||
    candidate.requestId.trim().length === 0
  ) {
    return false;
  }

  if (
    typeof candidate.agentId !== "string" ||
    candidate.agentId.trim().length === 0
  ) {
    return false;
  }

  if (
    typeof candidate.decision !== "string" ||
    !VALID_DECISIONS.has(candidate.decision)
  ) {
    return false;
  }

  if (typeof candidate.reason !== "string") {
    return false;
  }

  if (!isValidDate(candidate.createdAt) || !isValidDate(candidate.updatedAt)) {
    return false;
  }

  if (
    candidate.riskScore !== undefined &&
    (typeof candidate.riskScore !== "number" ||
      !Number.isFinite(candidate.riskScore))
  ) {
    return false;
  }

  if (candidate.metadata !== undefined && !isPlainObject(candidate.metadata)) {
    return false;
  }

  if (
    ("name" in candidate && candidate.name !== undefined) ||
    ("status" in candidate && candidate.status !== undefined)
  ) {
    return false;
  }

  return true;
}

export class DecisionRepository {
  constructor(private readonly storage: StorageAdapter) {}

  async create(
    decision: DecisionStorageRecord,
  ): Promise<DecisionStorageRecord> {
    if (!isDecisionStorageRecord(decision)) {
      throw new Error("Invalid DecisionStorageRecord.");
    }

    return enqueueRepositoryMutation(this.storage, async () => {
      if (!isDecisionStorageRecord(decision)) {
        throw new Error("Invalid DecisionStorageRecord.");
      }

      const records = await this.storage.list();

      for (const existing of records) {
        if (existing.id === decision.id) {
          throw new Error(
            `Storage record collision: id "${decision.id}" already exists.`,
          );
        }

        if (
          isDecisionStorageRecord(existing) &&
          existing.requestId === decision.requestId
        ) {
          throw new Error(
            `Decision record collision: requestId "${decision.requestId}" already exists.`,
          );
        }
      }

      return this.storage.save(decision);
    });
  }

  async get(requestId: string): Promise<DecisionStorageRecord | null> {
    if (typeof requestId !== "string" || requestId.trim().length === 0) {
      return null;
    }

    const decisions = await this.list();

    return (
      decisions.find((decision) => decision.requestId === requestId) ??
      decisions.find((decision) => decision.id === requestId) ??
      null
    );
  }

  async list(): Promise<DecisionStorageRecord[]> {
    const records = await this.storage.list();

    return records.filter(isDecisionStorageRecord);
  }

  async findByAgent(agentId: string): Promise<DecisionStorageRecord[]> {
    if (typeof agentId !== "string" || agentId.trim().length === 0) {
      return [];
    }

    const decisions = await this.list();

    return decisions.filter((decision) => decision.agentId === agentId);
  }

  async remove(id: string): Promise<boolean> {
    return enqueueRepositoryMutation(this.storage, async () => {
      const existing = await this.get(id);
      if (!existing) {
        return false;
      }

      const target =
        existing.id === id
          ? existing
          : ((await this.list()).find((decision) => decision.id === id) ??
            existing);

      return this.storage.delete(target.id);
    });
  }
}
