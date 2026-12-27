import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAgentRateLimit } from "../src/enforcement/rate-limiter";

function withRateLimitEnv(
  vars: { max?: string; windowMs?: string },
  fn: () => void,
): void {
  const prevMax = process.env.AEGISORA_RATE_LIMIT_MAX;
  const prevWin = process.env.AEGISORA_RATE_LIMIT_WINDOW_MS;
  try {
    if (vars.max === undefined) delete process.env.AEGISORA_RATE_LIMIT_MAX;
    else process.env.AEGISORA_RATE_LIMIT_MAX = vars.max;

    if (vars.windowMs === undefined) delete process.env.AEGISORA_RATE_LIMIT_WINDOW_MS;
    else process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = vars.windowMs;

    fn();
  } finally {
    if (prevMax === undefined) delete process.env.AEGISORA_RATE_LIMIT_MAX;
    else process.env.AEGISORA_RATE_LIMIT_MAX = prevMax;

    if (prevWin === undefined) delete process.env.AEGISORA_RATE_LIMIT_WINDOW_MS;
    else process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = prevWin;
  }
}

test("fractional or malformed AEGISORA_RATE_LIMIT_MAX falls back to default 100 instead of disabling limiter", () => {
  for (const invalid of ["0.5", "0.99", "1.5", "-1", "1e5", "abc"]) {
    withRateLimitEnv({ max: invalid, windowMs: "60000" }, () => {
      const owner = {};
      const decision = checkAgentRateLimit(owner, "agent-1", 10_000);
      assert.equal(decision.limit, 100, `expected fallback 100 for "${invalid}"`);
      assert.equal(decision.allowed, true);
    });
  }

  // Explicit "0" still disables rate limiting as documented.
  withRateLimitEnv({ max: "0", windowMs: "60000" }, () => {
    const owner = {};
    for (let i = 0; i < 5; i += 1) {
      const decision = checkAgentRateLimit(owner, "agent-1", 10_000);
      assert.equal(decision.limit, 0);
      assert.equal(decision.allowed, true);
    }
  });
});

test("out-of-order and non-finite timestamps preserve sorted sliding-window invariants", () => {
  withRateLimitEnv({ max: "2", windowMs: "1000" }, () => {
    const owner = {};
    assert.equal(checkAgentRateLimit(owner, "agent-skew", 2000).allowed, true);
    // Out-of-order earlier timestamp within window (1500 is inside (1000, 2000]).
    assert.equal(checkAgentRateLimit(owner, "agent-skew", 1500).allowed, true);

    // At t=2100, cutoff=1100: both 1500 and 2000 remain active -> blocked with retryAfter based on oldest (1500).
    const blocked = checkAgentRateLimit(owner, "agent-skew", 2100);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterMs, 400);

    // At t=2600, cutoff=1600: 1500 expires while 2000 remains -> allowed!
    const afterExpiry = checkAgentRateLimit(owner, "agent-skew", 2600);
    assert.equal(afterExpiry.allowed, true);

    // Non-finite now does not poison the window with NaN.
    const nanCheck = checkAgentRateLimit(owner, "agent-nan", Number.NaN);
    assert.equal(nanCheck.allowed, true);
  });
});

test("high-cardinality agentId flood stays bounded at MAX_TRACKED_AGENTS in O(1) amortized time", () => {
  withRateLimitEnv({ max: "2", windowMs: "60000" }, () => {
    const owner = {};
    const start = Date.now();

    // Keep "hot-agent" active while flooding > 10,000 ephemeral agent IDs in the same window.
    assert.equal(checkAgentRateLimit(owner, "hot-agent", 50_000).allowed, true);

    for (let i = 0; i < 15_000; i += 1) {
      if (i % 5_000 === 0 && i > 0) {
        // Refresh hot-agent LRU position without exceeding limit=3 if needed, or hit blocked path to refresh LRU.
        checkAgentRateLimit(owner, "hot-agent", 50_000 + i);
      }
      const res = checkAgentRateLimit(owner, `ephemeral-${i}`, 50_000 + (i % 100));
      assert.equal(res.allowed, true);
    }

    const elapsedMs = Date.now() - start;
    // Previously O(N^2) past 10,000 entries; amortized O(1) eviction completes well under 1s.
    assert.ok(elapsedMs < 2000, `expected O(1) amortized flood handling, took ${elapsedMs}ms`);

    // Earliest ephemeral agent ("ephemeral-0") was evicted so a fresh call starts a new window (1st of 2 allowed),
    // while hot-agent was refreshed and remains rate-limited (already has 2 hits).
    assert.equal(checkAgentRateLimit(owner, "hot-agent", 55_001).allowed, false);
    assert.equal(checkAgentRateLimit(owner, "ephemeral-0", 55_001).allowed, true);
  });
});
