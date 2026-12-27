import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/**
 * Per-agent sliding-window rate limiter used by the enforcement gate.
 *
 * Config (read on every call):
 *   AEGISORA_RATE_LIMIT_MAX        max calls per window per agent (default 100, 0 = disabled)
 *   AEGISORA_RATE_LIMIT_WINDOW_MS  window size in ms (default 60000)
 */

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  windowMs: number;
  retryAfterMs: number;
}

/**
 * Pluggable synchronous backing store for per-agent sliding-window timestamps.
 */
export interface RateLimitStore {
  get(key: string): number[] | undefined;
  set(key: string, timestamps: number[]): void;
  delete(key: string): void;
  entries(): IterableIterator<[string, number[]]>;
  readonly size: number;
}

const DEFAULT_LIMIT = 100;
const DEFAULT_WINDOW_MS = 60_000;
const MAX_TRACKED_AGENTS = 10_000;
const COMPACT_MIN_LINES = 1_000;

function readNonNegativeInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFileNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function invalidLine(reason: string, filePath: string, line: number): Error {
  return new Error(
    `Rate limit file contains ${reason} at line ${line}: ${filePath}`,
  );
}

function validateKey(key: unknown, filePath: string, line: number): string {
  if (typeof key !== "string" || key.length === 0) {
    throw invalidLine("an invalid key", filePath, line);
  }
  return key;
}

function validateTimestamps(
  value: unknown,
  filePath: string,
  line: number,
): number[] {
  if (
    !Array.isArray(value) ||
    !value.every((ts) => typeof ts === "number" && Number.isFinite(ts))
  ) {
    throw invalidLine("invalid timestamps", filePath, line);
  }
  return [...value];
}

/**
 * Default in-memory rate-limit store.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly hits = new Map<string, number[]>();

  get(key: string): number[] | undefined {
    const stamps = this.hits.get(key);
    return stamps ? [...stamps] : undefined;
  }

  set(key: string, timestamps: number[]): void {
    this.hits.set(key, [...timestamps]);
  }

  delete(key: string): void {
    this.hits.delete(key);
  }

  *entries(): IterableIterator<[string, number[]]> {
    for (const [key, stamps] of this.hits) {
      yield [key, [...stamps]];
    }
  }

  get size(): number {
    return this.hits.size;
  }
}

type PersistedEntry =
  | { key: string; timestamps: number[] }
  | { key: string; deleted: true };

/**
 * Append-only JSON Lines persistent rate-limit store.
 *
 * Each set() / delete() appends a complete entry line. The file is replayed
 * on construction (last entry for a key wins), and atomically compacted once
 * line count grows well past the active key count.
 *
 * Operational constraints:
 * - Single-process only: there is no cross-process file lock. Two processes
 *   pointing at the same file keep independent in-memory maps, so neither
 *   enforces the combined limit and compaction (rename) can discard concurrent
 *   appends from another process.
 * - Fail-closed writes: if appending or compacting throws (e.g. disk full or
 *   permission error), the error propagates out of checkAgentRateLimit() so
 *   the enforcement gate rejects the request without executing the tool.
 * - Torn trailing line recovery: if the final non-empty line is not terminated
 *   by a newline and fails JSON.parse (a crash mid-append), it is dropped and
 *   the file is compacted. Any corrupt terminated line, non-final line, or
 *   schema-invalid JSON line still throws.
 */
export class FileRateLimitStore implements RateLimitStore {
  private readonly hits = new Map<string, number[]>();
  private lineCount = 0;

  constructor(private readonly filePath: string) {
    if (typeof filePath !== "string" || filePath.trim().length === 0) {
      throw new Error("Rate limit file path is required.");
    }
    this.load();
  }

  private load(): void {
    let raw: string;
    try {
      raw = readFileSync(this.filePath, "utf8");
    } catch (error) {
      if (isFileNotFound(error)) {
        return;
      }
      throw error;
    }

    const terminatedByNewline = raw.endsWith("\n");
    const nonEmptyLines: Array<{ text: string; lineNumber: number }> = [];
    raw.split(/\r?\n/).forEach((line, index) => {
      if (line.trim() !== "") {
        nonEmptyLines.push({ text: line, lineNumber: index + 1 });
      }
    });

    let droppedTornLastLine = false;
    nonEmptyLines.forEach(({ text, lineNumber }, pos) => {
      const isLastLine = pos === nonEmptyLines.length - 1;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        if (isLastLine && !terminatedByNewline) {
          droppedTornLastLine = true;
          return;
        }
        throw invalidLine("invalid JSON", this.filePath, lineNumber);
      }

      this.lineCount++;

      if (!isRecord(parsed)) {
        throw invalidLine("a non-object", this.filePath, lineNumber);
      }

      const key = validateKey(parsed.key, this.filePath, lineNumber);

      if (parsed.deleted === true) {
        if (parsed.timestamps !== undefined) {
          throw invalidLine(
            "both deleted and timestamps",
            this.filePath,
            lineNumber,
          );
        }
        this.hits.delete(key);
        return;
      }

      if (parsed.deleted !== undefined) {
        throw invalidLine("an invalid deleted flag", this.filePath, lineNumber);
      }

      const timestamps = validateTimestamps(
        parsed.timestamps,
        this.filePath,
        lineNumber,
      );
      this.hits.set(key, timestamps);
    });

    if (droppedTornLastLine) {
      this.compact();
    }
  }

  private append(entry: PersistedEntry): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, "utf8");
    this.lineCount++;
  }

  private maybeCompact(): void {
    if (this.lineCount < COMPACT_MIN_LINES || this.lineCount <= this.hits.size * 2) {
      return;
    }
    this.compact();
  }

  /**
   * Rewrites the backing file atomically with only the current live entries.
   */
  compact(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const lines: string[] = [];
    for (const [key, timestamps] of this.hits) {
      lines.push(JSON.stringify({ key, timestamps }));
    }
    const content = lines.length > 0 ? `${lines.join("\n")}\n` : "";
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      writeFileSync(tmpPath, content, "utf8");
      renameSync(tmpPath, this.filePath);
    } catch (error) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure when preserving the original write error.
      }
      throw error;
    }
    this.lineCount = this.hits.size;
  }

  get(key: string): number[] | undefined {
    const stamps = this.hits.get(key);
    return stamps ? [...stamps] : undefined;
  }

  set(key: string, timestamps: number[]): void {
    const validKey = validateKey(key, this.filePath, this.lineCount + 1);
    const snapshot = validateTimestamps(
      timestamps,
      this.filePath,
      this.lineCount + 1,
    );
    this.append({ key: validKey, timestamps: snapshot });
    this.hits.set(validKey, snapshot);
    this.maybeCompact();
  }

  delete(key: string): void {
    if (!this.hits.has(key)) {
      return;
    }
    this.append({ key, deleted: true });
    this.hits.delete(key);
    this.maybeCompact();
  }

  *entries(): IterableIterator<[string, number[]]> {
    for (const [key, stamps] of this.hits) {
      yield [key, [...stamps]];
    }
  }

  get size(): number {
    return this.hits.size;
  }
}

class SlidingWindowLimiter {
  constructor(
    private readonly store: RateLimitStore = new MemoryRateLimitStore(),
  ) {}

  check(
    key: string,
    limit: number,
    windowMs: number,
    now: number,
  ): RateLimitDecision {
    if (limit <= 0) {
      return { allowed: true, limit, windowMs, retryAfterMs: 0 };
    }

    const cutoff = now - windowMs;
    const stamps = this.store.get(key) ?? [];
    let pruned = false;

    while (stamps.length > 0 && (stamps[0] as number) <= cutoff) {
      stamps.shift();
      pruned = true;
    }

    if (stamps.length >= limit) {
      if (pruned) {
        this.store.set(key, stamps);
      }
      const oldest = stamps[0] ?? now;
      return {
        allowed: false,
        limit,
        windowMs,
        retryAfterMs: Math.max(0, oldest + windowMs - now),
      };
    }

    stamps.push(now);
    this.store.set(key, stamps);
    if (this.store.size > MAX_TRACKED_AGENTS) this.sweep(cutoff);
    return { allowed: true, limit, windowMs, retryAfterMs: 0 };
  }

  private sweep(cutoff: number): void {
    const expired: string[] = [];
    for (const [key, stamps] of this.store.entries()) {
      const last = stamps[stamps.length - 1] ?? 0;
      if (stamps.length === 0 || last <= cutoff) expired.push(key);
    }
    for (const key of expired) {
      this.store.delete(key);
    }
  }
}

// One limiter per owner (gate instance), so gates never share counters unless
// explicitly configured with a shared RateLimitStore.
const limiters = new WeakMap<object, SlidingWindowLimiter>();

export function configureAgentRateLimitStore(
  owner: object,
  store: RateLimitStore,
): void {
  limiters.set(owner, new SlidingWindowLimiter(store));
}

export function checkAgentRateLimit(
  owner: object,
  agentId: string,
  now: number = Date.now(),
): RateLimitDecision {
  const limit = readNonNegativeInt("AEGISORA_RATE_LIMIT_MAX", DEFAULT_LIMIT);
  const windowMs =
    readNonNegativeInt("AEGISORA_RATE_LIMIT_WINDOW_MS", DEFAULT_WINDOW_MS) ||
    DEFAULT_WINDOW_MS;

  let limiter = limiters.get(owner);
  if (!limiter) {
    limiter = new SlidingWindowLimiter();
    limiters.set(owner, limiter);
  }
  return limiter.check(agentId, limit, windowMs, now);
}