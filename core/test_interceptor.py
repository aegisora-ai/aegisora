import os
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


def test_rate_limiter_bounds_tracked_keys() -> None:

    limiter = SlidingWindowRateLimiter(max_tracked_keys=2)

    assert limiter.check("tenant-a", 1, 60_000, 100.0)
    assert not limiter.check("tenant-a", 1, 60_000, 100.5)
    assert limiter.check("tenant-b", 1, 60_000, 101.0)
    # Full active table fails closed instead of evicting tenant-a.
    assert not limiter.check("tenant-c", 1, 60_000, 102.0)
    assert len(limiter._hits) == 2
    assert "tenant-a" in limiter._hits
    assert not limiter.check("tenant-a", 1, 60_000, 103.0)

    # Only tenant-a expired by 160.5; tenant-b stays active and blocks new slot theft.
    assert limiter.check("tenant-c", 1, 60_000, 160.5)
    assert list(limiter._hits.keys()) == ["tenant-b", "tenant-c"]
    assert not limiter.check("tenant-b", 1, 60_000, 160.6)


def test_unknown_tenants_do_not_consume_rate_limit_slots() -> None:

    limiter = SlidingWindowRateLimiter(max_tracked_keys=1)
    engine = InterceptorEngine(rate_limiter=limiter)

    with _rate_limit_env("1"):
        assert _search(engine, "tenant-demo").decision == ALLOW
        for idx in range(5):
            decision = _search(engine, f"tenant-unknown-{idx}")
            assert decision.decision == BLOCK
            assert "not registered" in decision.reason
        assert list(limiter._hits.keys()) == ["tenant-demo"]
        assert _search(engine, "tenant-demo").decision == BLOCK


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
    test_rate_limiter_bounds_tracked_keys()
    test_unknown_tenants_do_not_consume_rate_limit_slots()

    print("INTERCEPTOR SMOKE TESTS: PASS")