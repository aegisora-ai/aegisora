/**
 * Agent Repository
 *
 * Provides agent persistence operations.
 */

import type { AgentStorageRecord, StorageAdapter } from "../types/storage";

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

export function isAgentStorageRecord(
  record: unknown,
): record is AgentStorageRecord {
  if (typeof record !== "object" || record === null || Array.isArray(record)) {
    return false;
  }

  const candidate = record as Record<string, unknown>;

  if (typeof candidate.id !== "string" || candidate.id.trim().length === 0) {
    return false;
  }

  if (
    typeof candidate.agentId !== "string" ||
    candidate.agentId.trim().length === 0
  ) {
    return false;
  }

  if (!isValidDate(candidate.createdAt) || !isValidDate(candidate.updatedAt)) {
    return false;
  }

  if (candidate.name !== undefined && typeof candidate.name !== "string") {
    return false;
  }

  if (
    "status" in candidate &&
    candidate.status !== undefined &&
    typeof candidate.status !== "string"
  ) {
    return false;
  }

  if (candidate.metadata !== undefined && !isPlainObject(candidate.metadata)) {
    return false;
  }

  if (
    "requestId" in candidate ||
    "decision" in candidate ||
    "reason" in candidate ||
    "riskScore" in candidate
  ) {
    return false;
  }

  return true;
}

export class AgentRepository {
  constructor(private readonly storage: StorageAdapter) {}

  async create(agent: AgentStorageRecord): Promise<AgentStorageRecord> {
    if (!isAgentStorageRecord(agent)) {
      throw new Error("Invalid AgentStorageRecord.");
    }

    return enqueueRepositoryMutation(this.storage, async () => {
      if (!isAgentStorageRecord(agent)) {
        throw new Error("Invalid AgentStorageRecord.");
      }

      const records = await this.storage.list();

      for (const existing of records) {
        if (existing.id === agent.id) {
          throw new Error(
            `Storage record collision: id "${agent.id}" already exists.`,
          );
        }

        if (
          isAgentStorageRecord(existing) &&
          existing.agentId === agent.agentId
        ) {
          throw new Error(
            `Agent record collision: agentId "${agent.agentId}" already exists.`,
          );
        }
      }

      return this.storage.save(agent);
    });
  }

  async get(agentId: string): Promise<AgentStorageRecord | null> {
    if (typeof agentId !== "string" || agentId.trim().length === 0) {
      return null;
    }

    const agents = await this.list();

    return (
      agents.find((agent) => agent.agentId === agentId) ??
      agents.find((agent) => agent.id === agentId) ??
      null
    );
  }

  async list(): Promise<AgentStorageRecord[]> {
    const records = await this.storage.list();

    return records.filter(isAgentStorageRecord);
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
          : ((await this.list()).find((agent) => agent.id === id) ?? existing);

      return this.storage.delete(target.id);
    });
  }
}
