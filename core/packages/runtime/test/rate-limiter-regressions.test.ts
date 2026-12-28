import assert from "node:assert/strict";
import { test } from "node:test";

import { checkAgentRateLimit } from "../src/enforcement/rate-limiter";

const MAX_TRACKED_AGENTS = 10_000;

function withRateLimitConfig<T>(
  limit: number,
  windowMs: number,
  callback: () => T,
): T {
  const previousLimit = process.env.AEGISORA_RATE_LIMIT_MAX;
  const previousWindow = process.env.AEGISORA_RATE_LIMIT_WINDOW_MS;

  process.env.AEGISORA_RATE_LIMIT_MAX = String(limit);
  process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = String(windowMs);

  try {
    return callback();
  } finally {
    if (previousLimit === undefined) {
      delete process.env.AEGISORA_RATE_LIMIT_MAX;
    } else {
      process.env.AEGISORA_RATE_LIMIT_MAX = previousLimit;
    }

    if (previousWindow === undefined) {
      delete process.env.AEGISORA_RATE_LIMIT_WINDOW_MS;
    } else {
      process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = previousWindow;
    }
  }
}

test("an accepted hit retains the window active when it was recorded", () => {
  withRateLimitConfig(1, 60_000, () => {
    const owner = {};

    const first = checkAgentRateLimit(owner, "agent-a", 100_000);
    assert.equal(first.allowed, true);

    // A shorter configuration must not erase the existing hit.
    process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = "100";

    const second = checkAgentRateLimit(owner, "agent-a", 100_500);

    assert.equal(
      second.allowed,
      false,
      "the original 60-second hit must remain active",
    );
    assert.equal(second.rejectionReason, "limit");
  });
});

test("a short-window agent cannot erase another agent's active history", () => {
  withRateLimitConfig(1, 60_000, () => {
    const owner = {};

    for (let index = 0; index < MAX_TRACKED_AGENTS; index++) {
      const agentId =
        index === 0 ? "agent-long-window" : `filler-${index}`;

      const result = checkAgentRateLimit(owner, agentId, 100_000);
      assert.equal(result.allowed, true);
    }

    // Capacity pressure plus a short window previously triggered
    // a sweep using this agent's cutoff for every agent.
    process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = "100";

    const shortWindow = checkAgentRateLimit(
      owner,
      "agent-short-window",
      100_500,
    );

    process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = "60_000";

    const originalAgentAgain = checkAgentRateLimit(
      owner,
      "agent-long-window",
      100_600,
    );

    assert.equal(shortWindow.allowed, false);
    assert.equal(shortWindow.rejectionReason, "capacity");

    assert.equal(originalAgentAgain.allowed, false);
    assert.equal(originalAgentAgain.rejectionReason, "limit");
  });
});

test("the limiter never admits more than 10,000 active agent keys", () => {
  withRateLimitConfig(1, 60_000, () => {
    const owner = {};

    for (let index = 0; index < MAX_TRACKED_AGENTS; index++) {
      const result = checkAgentRateLimit(
        owner,
        `capacity-agent-${index}`,
        100_000,
      );

      assert.equal(result.allowed, true);
    }

    const overflow = checkAgentRateLimit(
      owner,
      "capacity-overflow-agent",
      100_000,
    );

    assert.equal(
      overflow.allowed,
      false,
      "the 10,001st active agent must be denied",
    );
    assert.equal(overflow.rejectionReason, "capacity");
  });
});

test("expired agent histories are reclaimed at the exact expiry boundary", () => {
  withRateLimitConfig(1, 100, () => {
    const owner = {};

    for (let index = 0; index < MAX_TRACKED_AGENTS; index++) {
      const result = checkAgentRateLimit(
        owner,
        `expiring-agent-${index}`,
        100_000,
      );

      assert.equal(result.allowed, true);
    }

    const afterExpiry = checkAgentRateLimit(
      owner,
      "agent-after-expiry",
      100_100,
    );

    assert.equal(
      afterExpiry.allowed,
      true,
      "expired histories must release tracked-key capacity",
    );
  });
});

test("independent enforcement gate owners retain isolated quotas", () => {
  withRateLimitConfig(1, 60_000, () => {
    const ownerA = {};
    const ownerB = {};

    assert.equal(
      checkAgentRateLimit(ownerA, "agent-shared-id", 100_000).allowed,
      true,
    );

    assert.equal(
      checkAgentRateLimit(ownerB, "agent-shared-id", 100_000).allowed,
      true,
    );

    assert.equal(
      checkAgentRateLimit(ownerA, "agent-shared-id", 100_100).allowed,
      false,
    );
  });
});


test("fractional and non-decimal configurations fall back to default", () => {
  const previousLimit = process.env.AEGISORA_RATE_LIMIT_MAX;
  const previousWindow = process.env.AEGISORA_RATE_LIMIT_WINDOW_MS;

  try {
    process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = "60000";

    for (const invalidValue of [
      "0.5",
      "0x10",
      "1e3",
      "9007199254740992",
    ]) {
      process.env.AEGISORA_RATE_LIMIT_MAX = invalidValue;

      const owner = {};

      const decisions = Array.from(
        { length: 101 },
        () =>
          checkAgentRateLimit(
            owner,
            `parser-regression-${invalidValue}`,
            100_000,
          ),
      );

      assert.equal(
        decisions.slice(0, 100).every((decision) => decision.allowed),
        true,
        `First 100 requests should pass for invalid config ${invalidValue}`,
      );

      assert.equal(
        decisions[100]?.allowed,
        false,
        `Request 101 should be blocked for invalid config ${invalidValue}`,
      );

      assert.equal(decisions[100]?.limit, 100);
    }
  } finally {
    if (previousLimit === undefined) {
      delete process.env.AEGISORA_RATE_LIMIT_MAX;
    } else {
      process.env.AEGISORA_RATE_LIMIT_MAX = previousLimit;
    }

    if (previousWindow === undefined) {
      delete process.env.AEGISORA_RATE_LIMIT_WINDOW_MS;
    } else {
      process.env.AEGISORA_RATE_LIMIT_WINDOW_MS = previousWindow;
    }
  }
});

test("default limiter clock ignores wall-clock adjustments", () => {
  const originalDateNow = Date.now;
  let wallClock = 100_000;

  try {
    Date.now = () => {
      wallClock += 120_000;
      return wallClock;
    };

    withRateLimitConfig(1, 60_000, () => {
      const owner = {};

      const first = checkAgentRateLimit(owner, "clock-agent");
      const second = checkAgentRateLimit(owner, "clock-agent");

      assert.equal(first.allowed, true);
      assert.equal(second.allowed, false);
    });
  } finally {
    Date.now = originalDateNow;
  }
});

test("capacity retry deadline remains stable until earliest expiry", () => {
  withRateLimitConfig(1, 60_000, () => {
    const owner = {};

    for (let index = 0; index < MAX_TRACKED_AGENTS; index++) {
      const result = checkAgentRateLimit(
        owner,
        `cache-agent-${index}`,
        100_000,
      );

      assert.equal(result.allowed, true);
    }

    const first = checkAgentRateLimit(
      owner,
      "cache-overflow-a",
      100_000,
    );

    const repeated = checkAgentRateLimit(
      owner,
      "cache-overflow-b",
      100_001,
    );

    assert.equal(first.allowed, false);
    assert.equal(first.retryAfterMs, 60_000);

    assert.equal(repeated.allowed, false);
    assert.equal(repeated.retryAfterMs, 59_999);
    assert.equal(repeated.rejectionReason, "capacity");

    const afterExpiry = checkAgentRateLimit(
      owner,
      "cache-after-expiry",
      160_000,
    );

    assert.equal(afterExpiry.allowed, true);
  });
});
