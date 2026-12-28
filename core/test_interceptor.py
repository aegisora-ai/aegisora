import os
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from interceptor import (
    ALLOW,
    BLOCK,
    InterceptorEngine,
    SlidingWindowRateLimiter,
)


def _rate_limit_env(max_calls: str, window_ms: str = "60000"):
    return patch.dict(
        os.environ,
        {
            "AEGISORA_RATE_LIMIT_MAX": max_calls,
            "AEGISORA_RATE_LIMIT_WINDOW_MS": window_ms,
        },
    )


def _search(
    engine: InterceptorEngine,
    tenant_id: str = "tenant-demo",
):
    return engine.intercept(
        {
            "tenant_id": tenant_id,
            "tool": "search",
            "action": "execute",
        }
    )


def test_allowed_tool() -> None:

    engine = InterceptorEngine()

    result = engine.intercept(
        {
            "tenant_id": "tenant-demo",
            "tool": "search",
            "action": "execute",
            "request_id": "smoke-allow",
        }
    )

    assert result.decision == ALLOW
    assert result.allowed is True
    assert result.route == "upstream"
    assert result.tenant_id == "tenant-demo"
    assert result.tool == "search"
    assert result.request_id == "smoke-allow"
    assert result.correlation_id


def test_unauthorized_tool() -> None:

    engine = InterceptorEngine()

    result = engine.intercept(
        {
            "tenant_id": "tenant-restricted",
            "tool": "shell.exec",
            "action": "execute",
            "request_id": "smoke-block-tool",
        }
    )

    assert result.decision == BLOCK
    assert result.allowed is False
    assert result.route is None
    assert "not allowed" in result.reason


def test_unknown_tenant() -> None:

    engine = InterceptorEngine()

    result = engine.intercept(
        {
            "tenant_id": "tenant-unknown",
            "tool": "search",
            "action": "execute",
            "request_id": "smoke-block-tenant",
        }
    )

    assert result.decision == BLOCK
    assert result.allowed is False
    assert result.route is None


def test_missing_identity() -> None:

    engine = InterceptorEngine()

    result = engine.intercept(
        {
            "tool": "search",
            "action": "execute",
        }
    )

    assert result.decision == BLOCK
    assert result.allowed is False
    assert result.route is None
    assert "tenant_id" in result.reason


def test_rate_limit_blocks_after_limit() -> None:

    engine = InterceptorEngine()

    with _rate_limit_env("2"):
        decisions = [_search(engine) for _ in range(3)]

    assert decisions[0].decision == ALLOW
    assert decisions[1].decision == ALLOW
    assert decisions[2].decision == BLOCK
    assert decisions[2].allowed is False
    assert decisions[2].route is None
    assert "Rate limit exceeded" in decisions[2].reason


def test_rate_limit_window_resets() -> None:

    engine = InterceptorEngine()

    with _rate_limit_env("1", "1000"), patch(
        "interceptor.time.monotonic",
        side_effect=[100.0, 100.5, 101.1],
    ):
        first = _search(engine)
        blocked = _search(engine)
        after_window = _search(engine)

    assert first.decision == ALLOW
    assert blocked.decision == BLOCK
    assert "Rate limit exceeded" in blocked.reason
    assert after_window.decision == ALLOW


def test_rate_limit_is_per_tenant() -> None:

    engine = InterceptorEngine()

    with _rate_limit_env("1"):
        first = _search(engine, "tenant-demo")
        blocked = _search(engine, "tenant-demo")
        other = _search(engine, "tenant-restricted")
        unknown = _search(engine, "tenant-unknown")

    assert first.decision == ALLOW
    assert blocked.decision == BLOCK
    assert "Rate limit exceeded" in blocked.reason
    assert other.decision == ALLOW
    assert unknown.decision == BLOCK
    assert "not registered" in unknown.reason


def test_invalid_request_does_not_consume_quota() -> None:

    engine = InterceptorEngine()

    with _rate_limit_env("1"):
        invalid = engine.intercept(
            {
                "tenant_id": "tenant-demo",
                "action": "execute",
            }
        )
        allowed = _search(engine)
        blocked = _search(engine)

    assert invalid.decision == BLOCK
    assert "tool" in invalid.reason
    assert allowed.decision == ALLOW
    assert blocked.decision == BLOCK
    assert "Rate limit exceeded" in blocked.reason


def test_rate_limit_zero_disables_limit() -> None:

    engine = InterceptorEngine()

    with _rate_limit_env("0"):
        assert all(_search(engine).allowed for _ in range(101))


def test_invalid_rate_limit_env_falls_back_to_default() -> None:

    engine = InterceptorEngine()

    with _rate_limit_env("0.5"):
        decisions = [_search(engine) for _ in range(101)]

    assert all(decision.allowed for decision in decisions[:100])
    assert decisions[100].decision == BLOCK
    assert "Rate limit exceeded" in decisions[100].reason


def test_rate_limit_config_is_read_per_call() -> None:

    engine = InterceptorEngine()

    with _rate_limit_env("1"):
        first = _search(engine)
        exceeded = _search(engine)

    with _rate_limit_env("2"):
        second = _search(engine)
        second_exceeded = _search(engine)

    assert first.decision == ALLOW
    assert exceeded.decision == BLOCK
    assert second.decision == ALLOW
    assert second_exceeded.decision == BLOCK


def test_rate_limiter_fails_closed_without_evicting_active_counters() -> None:
    limiter = SlidingWindowRateLimiter(max_tracked_keys=2)

    assert limiter.check("tenant-a", 1, 60_000, 100.0)
    assert limiter.check("tenant-c", 1, 60_000, 100.0)

    allowed, reason = limiter.check_with_reason(
        "tenant-b", 1, 100, 100.5
    )

    assert allowed is False
    assert reason == "capacity"
    assert set(limiter._hits) == {"tenant-a", "tenant-c"}

    # Tenant A must retain its original quota history.
    allowed, reason = limiter.check_with_reason(
        "tenant-a", 1, 60_000, 100.6
    )

    assert allowed is False
    assert reason == "limit"
    assert "tenant-a" in limiter._hits


def test_rate_limiter_reclaims_only_expired_counters() -> None:
    limiter = SlidingWindowRateLimiter(max_tracked_keys=1)

    assert limiter.check("tenant-old", 5, 1_000, 100.0)
    assert limiter.check("tenant-new", 5, 1_000, 102.0)

    assert "tenant-old" not in limiter._hits
    assert "tenant-new" in limiter._hits


def test_rate_limiter_reclaims_expired_hits_using_each_hits_window() -> None:
    limiter = SlidingWindowRateLimiter(max_tracked_keys=2)

    assert limiter.check("tenant-short", 5, 100, 100.0)
    assert limiter.check("tenant-long", 1, 60_000, 100.0)

    # The short-window hit has expired. The long-window hit has not.
    assert limiter.check("tenant-new", 5, 60_000, 101.0)

    assert "tenant-short" not in limiter._hits
    assert "tenant-long" in limiter._hits
    assert "tenant-new" in limiter._hits

    # The long-window tenant must remain over quota.
    assert not limiter.check("tenant-long", 1, 60_000, 101.1)


def test_rate_limiter_preserves_existing_hit_when_window_changes() -> None:
    limiter = SlidingWindowRateLimiter(max_tracked_keys=2)

    assert limiter.check("tenant-a", 1, 60_000, 100.0)

    allowed, reason = limiter.check_with_reason(
        "tenant-a", 1, 100, 100.5
    )

    assert allowed is False
    assert reason == "limit"
    assert limiter._hits["tenant-a"] == [160.0]


def test_rate_limiter_concurrent_checks_are_atomic() -> None:
    limiter = SlidingWindowRateLimiter(max_tracked_keys=10)

    with ThreadPoolExecutor(max_workers=16) as executor:
        results = list(
            executor.map(
                lambda _: limiter.check(
                    "tenant-concurrent", 5, 60_000, 100.0
                ),
                range(100),
            )
        )

    assert sum(results) == 5
    assert len(limiter._hits["tenant-concurrent"]) == 5


def test_rate_limiter_handles_out_of_order_timestamps() -> None:
    limiter = SlidingWindowRateLimiter(max_tracked_keys=2)

    assert limiter.check("tenant-a", 2, 1_000, 101.0)
    assert limiter.check("tenant-a", 2, 1_000, 100.0)

    # The 100.0 hit expires at 101.0; the 101.0 hit remains active.
    assert limiter.check("tenant-a", 2, 1_000, 101.1)
    assert not limiter.check("tenant-a", 2, 1_000, 101.2)

    assert limiter._hits["tenant-a"] == [102.0, 102.1]


def test_unknown_tenants_do_not_consume_rate_limiter_capacity() -> None:
    limiter = SlidingWindowRateLimiter(max_tracked_keys=1)
    engine = InterceptorEngine(rate_limiter=limiter)

    with _rate_limit_env("1"):
        unknown = _search(engine, "tenant-unknown")
        registered = _search(engine, "tenant-demo")
        second_registered = _search(engine, "tenant-restricted")

    assert unknown.decision == BLOCK
    assert "not registered" in unknown.reason
    assert "tenant-unknown" not in limiter._hits

    assert registered.decision == ALLOW

    assert second_registered.decision == BLOCK
    assert "capacity exhausted" in second_registered.reason.lower()

    assert set(limiter._hits) == {"tenant-demo"}


def test_rate_limiter_rejects_invalid_capacity() -> None:
    for invalid_capacity in (0, -1, True, 1.5):
        try:
            SlidingWindowRateLimiter(
                max_tracked_keys=invalid_capacity
            )
        except ValueError:
            continue

        raise AssertionError(
            f"Invalid capacity was accepted: {invalid_capacity!r}"
        )


def test_unsafe_integer_rate_limit_config_falls_back_to_default() -> None:
    engine = InterceptorEngine()

    with _rate_limit_env("9007199254740992"):
        decisions = [_search(engine) for _ in range(101)]

    assert all(decision.allowed for decision in decisions[:100])
    assert decisions[100].decision == BLOCK
    assert "Rate limit exceeded" in decisions[100].reason

def test_rate_limiter_capacity_cache_avoids_repeated_sweeps() -> None:
    limiter = SlidingWindowRateLimiter(max_tracked_keys=2)

    assert limiter.check("tenant-a", 1, 60_000, 100.0)
    assert limiter.check("tenant-b", 1, 60_000, 100.0)

    purge_calls = 0
    original_purge = limiter._purge_expired

    def counted_purge(now: float) -> None:
        nonlocal purge_calls
        purge_calls += 1
        original_purge(now)

    limiter._purge_expired = counted_purge

    for index, now in enumerate((100.5, 100.6, 159.9)):
        allowed, reason = limiter.check_with_reason(
            f"overflow-{index}", 1, 60_000, now
        )

        assert allowed is False
        assert reason == "capacity"

    assert purge_calls == 0

    # The exact earliest-expiry boundary triggers one cleanup.
    allowed, reason = limiter.check_with_reason(
        "tenant-after-expiry", 1, 60_000, 160.0
    )

    assert allowed is True
    assert reason is None
    assert purge_calls == 1

if __name__ == "__main__":
    test_allowed_tool()
    test_unauthorized_tool()
    test_unknown_tenant()
    test_missing_identity()
    test_rate_limit_blocks_after_limit()
    test_rate_limit_window_resets()
    test_rate_limit_is_per_tenant()
    test_invalid_request_does_not_consume_quota()
    test_rate_limit_zero_disables_limit()
    test_invalid_rate_limit_env_falls_back_to_default()
    test_rate_limit_config_is_read_per_call()
    test_rate_limiter_fails_closed_without_evicting_active_counters()
    test_rate_limiter_reclaims_expired_hits_using_each_hits_window()
    test_rate_limiter_preserves_existing_hit_when_window_changes()
    test_rate_limiter_concurrent_checks_are_atomic()
    test_rate_limiter_handles_out_of_order_timestamps()
    test_unknown_tenants_do_not_consume_rate_limiter_capacity()
    test_rate_limiter_rejects_invalid_capacity()

    test_unsafe_integer_rate_limit_config_falls_back_to_default()
    test_rate_limiter_capacity_cache_avoids_repeated_sweeps()

    print("INTERCEPTOR SMOKE TESTS: PASS")
