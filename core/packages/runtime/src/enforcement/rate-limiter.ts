import { performance } from "node:perf_hooks";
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
  rejectionReason?: "limit" | "capacity";
}

const DEFAULT_LIMIT = 100;
const DEFAULT_WINDOW_MS = 60_000;
const MAX_TRACKED_AGENTS = 10_000;

function readNonNegativeInt(name: string, fallback: number): number {
  const raw = process.env[name];

  if (raw === undefined) {
    return fallback;
  }

  const normalized = raw.trim();

  // Match Python's ASCII decimal-integer configuration contract.
  if (!/^[0-9]+$/.test(normalized)) {
    return fallback;
  }

  const value = Number(normalized);

  // Keep configuration values exactly representable across runtimes.
  return Number.isSafeInteger(value) ? value : fallback;
}

class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private nextExpiryAt = Number.POSITIVE_INFINITY;

  private pruneExpired(expiries: number[], now: number): void {
    let count = 0;

    while (
      count < expiries.length &&
      (expiries[count] as number) <= now
    ) {
      count += 1;
    }

    if (count > 0) {
      expiries.splice(0, count);
    }
  }

  private sweepExpired(now: number): void {
    let earliest = Number.POSITIVE_INFINITY;

    for (const [agentId, expiries] of this.hits) {
      this.pruneExpired(expiries, now);

      if (expiries.length === 0) {
        this.hits.delete(agentId);
        continue;
      }

      const first = expiries[0];

      if (first !== undefined && first < earliest) {
        earliest = first;
      }
    }

    // Rebuild the cached global earliest expiry after a sweep.
    this.nextExpiryAt = earliest;
  }

  private insertExpiry(expiries: number[], expiry: number): void {
    let low = 0;
    let high = expiries.length;

    while (low < high) {
      const middle = Math.floor((low + high) / 2);

      if ((expiries[middle] as number) < expiry) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    expiries.splice(low, 0, expiry);
  }

  check(
    key: string,
    limit: number,
    windowMs: number,
    now: number,
  ): RateLimitDecision {
    if (limit <= 0) {
      return {
        allowed: true,
        limit,
        windowMs,
        retryAfterMs: 0,
      };
    }

    const expiry = now + windowMs;
    let expiries = this.hits.get(key);

    if (expiries !== undefined) {
      this.pruneExpired(expiries, now);

      if (expiries.length === 0) {
        this.hits.delete(key);
        expiries = undefined;
      }
    }

    if (expiries === undefined) {
      if (this.hits.size >= MAX_TRACKED_AGENTS) {
        // Avoid a full sweep until the earliest active hit expires.
        if (this.nextExpiryAt <= now) {
          this.sweepExpired(now);
        }
      }

      if (this.hits.size >= MAX_TRACKED_AGENTS) {
        return {
          allowed: false,
          limit,
          windowMs,
          retryAfterMs: Number.isFinite(this.nextExpiryAt)
            ? Math.max(0, this.nextExpiryAt - now)
            : 0,
          rejectionReason: "capacity",
        };
      }

      expiries = [];
      this.hits.set(key, expiries);
    }

    if (expiries.length >= limit) {
      return {
        allowed: false,
        limit,
        windowMs,
        retryAfterMs: Math.max(
          0,
          (expiries[0] as number) - now,
        ),
        rejectionReason: "limit",
      };
    }

    this.insertExpiry(expiries, expiry);

    if (expiry < this.nextExpiryAt) {
      this.nextExpiryAt = expiry;
    }

    return {
      allowed: true,
      limit,
      windowMs,
      retryAfterMs: 0,
    };
  }
}

// One limiter per owner (gate instance), so gates never share counters.
const limiters = new WeakMap<object, SlidingWindowLimiter>();

export function checkAgentRateLimit(
  owner: object,
  agentId: string,
  now: number = performance.now(),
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