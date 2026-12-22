import type { StorageAdapter } from "./types/storage";

export const repositoryFilePath = Symbol("aegisora.storage.repositoryFilePath");

export function enqueueByPath<R>(
  pending: Map<string, Promise<unknown>>,
  path: string,
  operation: () => Promise<R>,
): Promise<R> {
  const previous = pending.get(path) ?? Promise.resolve();
  const next = previous.then(operation, operation);
  pending.set(path, next);

  const release = () => {
    if (pending.get(path) === next) {
      pending.delete(path);
    }
  };
  void next.then(release, release);
  return next;
}

const REPOSITORY_QUEUE_SYMBOL = Symbol.for(
  "aegisora.storage.repositoryMutationQueue",
);
const fallbackQueues = new WeakMap<StorageAdapter, Promise<void>>();
const repositoryQueuesByPath = new Map<string, Promise<unknown>>();

type QueuedStorageAdapter = StorageAdapter & {
  [REPOSITORY_QUEUE_SYMBOL]?: Promise<void>;
  [repositoryFilePath]?: string;
};

export function enqueueRepositoryMutation<R>(
  storage: StorageAdapter,
  operation: () => Promise<R>,
): Promise<R> {
  const target = storage as QueuedStorageAdapter;
  const path = target[repositoryFilePath];
  if (path !== undefined) {
    // Repository mutations call FileStore methods that acquire the I/O queue.
    return enqueueByPath(repositoryQueuesByPath, path, operation);
  }

  const current =
    target[REPOSITORY_QUEUE_SYMBOL] ??
    fallbackQueues.get(storage) ??
    Promise.resolve();
  const next = current.then(operation, operation);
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
    fallbackQueues.set(storage, settled);
  }

  return next;
}
