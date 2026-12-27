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

const DEFAULT_LIMIT = 100;
const DEFAULT_WINDOW_MS = 60_000;
const MAX_TRACKED_AGENTS = 10_000;

function readNonNegativeInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (trimmed === "" || !/^\d+$/.test(trimmed)) return fallback;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : fallback;
}

class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private opsSinceSweep = 0;

  check(
    key: string,
    limit: number,
    windowMs: number,
    now: number,
  ): RateLimitDecision {
    if (limit <= 0) {
      return { allowed: true, limit, windowMs, retryAfterMs: 0 };
    }

    const currentNow = Number.isFinite(now) ? now : Date.now();
    const cutoff = currentNow - windowMs;
    let stamps = this.hits.get(key);
    if (stamps) {
      while (stamps.length > 0 && (stamps[0] as number) <= cutoff) {
        stamps.shift();
      }
    }

    if (stamps && stamps.length >= limit) {
      // Refresh LRU position for active rate-limited keys.
      this.hits.delete(key);
      this.hits.set(key, stamps);
      const oldest = stamps[0] ?? currentNow;
      return {
        allowed: false,
        limit,
        windowMs,
        retryAfterMs: Math.max(0, oldest + windowMs - currentNow),
      };
    }

    if (!stamps) {
      stamps = [];
    } else {
      this.hits.delete(key);
    }

    if (stamps.length === 0 || currentNow >= (stamps[stamps.length - 1] as number)) {
      stamps.push(currentNow);
    } else {
      let idx = stamps.length;
      while (idx > 0 && (stamps[idx - 1] as number) > currentNow) {
        idx -= 1;
      }
      stamps.splice(idx, 0, currentNow);
    }
    this.hits.set(key, stamps);

    this.opsSinceSweep += 1;
    if (this.hits.size > MAX_TRACKED_AGENTS) {
      if (this.opsSinceSweep >= MAX_TRACKED_AGENTS) {
        this.sweep(cutoff);
        this.opsSinceSweep = 0;
      }
      while (this.hits.size > MAX_TRACKED_AGENTS) {
        const oldestKey = this.hits.keys().next().value;
        if (oldestKey === undefined) break;
        this.hits.delete(oldestKey);
      }
    }
    return { allowed: true, limit, windowMs, retryAfterMs: 0 };
  }

  private sweep(cutoff: number): void {
    for (const [key, stamps] of this.hits) {
      const last = stamps[stamps.length - 1] ?? -Infinity;
      if (stamps.length === 0 || last <= cutoff) this.hits.delete(key);
    }
  }
}

// One limiter per owner (gate instance), so gates never share counters.
const limiters = new WeakMap<object, SlidingWindowLimiter>();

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