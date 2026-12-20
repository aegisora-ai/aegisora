"""v1alpha1 conformance: the Python interceptor against the shared fixtures.

`contracts/conformance/v1alpha1/semantic-fixtures.json` is the decision
contract that other evaluators (e.g. the Go sidecar in #22) are meant to
share. These tests check that the decisions the reference interceptor
actually emits follow it:

- every emitted decision is in the canonical vocabulary;
- `allowed` is derived from `decision` (ALLOW -> True, otherwise False);
- no emitted envelope matches an `invalidCases` combination.
"""

import json
from pathlib import Path

import pytest

from core.interceptor import (
    InMemoryPolicyStore,
    InterceptionDecision,
    InterceptorEngine,
    TenantPolicy,
)

FIXTURES_PATH = (
    Path(__file__).resolve().parent.parent
    / "contracts"
    / "conformance"
    / "v1alpha1"
    / "semantic-fixtures.json"
)

FIXTURES = json.loads(FIXTURES_PATH.read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def _no_rate_limit(monkeypatch):
    # The matrix below makes many calls per tenant; rate limiting is
    # covered in test_interceptor.py and must not turn ALLOW into BLOCK here.
    monkeypatch.setenv("AEGISORA_RATE_LIMIT_MAX", "0")


def _engine() -> InterceptorEngine:
    return InterceptorEngine(
        InMemoryPolicyStore(
            {
                "tenant-demo": TenantPolicy(
                    tenant_id="tenant-demo",
                    enabled=True,
                    allowed_tools=frozenset({"search"}),
                ),
                "tenant-disabled": TenantPolicy(
                    tenant_id="tenant-disabled",
                    enabled=False,
                    allowed_tools=frozenset({"search"}),
                ),
            }
        )
    )


# Inputs that drive the interceptor down each of its decision paths.
PAYLOADS = {
    "allowed-tool": {
        "tenant_id": "tenant-demo",
        "tool": "search",
        "action": "execute",
        "request_id": "req-1",
    },
    "tool-not-allowed": {
        "tenant_id": "tenant-demo",
        "tool": "shell",
        "action": "execute",
    },
    "unknown-tenant": {
        "tenant_id": "tenant-unknown",
        "tool": "search",
        "action": "execute",
    },
    "disabled-tenant": {
        "tenant_id": "tenant-disabled",
        "tool": "search",
        "action": "execute",
    },
    "missing-tenant": {"tool": "search", "action": "execute"},
    "missing-tool": {"tenant_id": "tenant-demo", "action": "execute"},
    "missing-action": {"tenant_id": "tenant-demo", "tool": "search"},
    "non-string-tool": {
        "tenant_id": "tenant-demo",
        "tool": ["search"],
        "action": "execute",
    },
    "blank-tenant": {
        "tenant_id": "   ",
        "tool": "search",
        "action": "execute",
    },
}

# The interceptor path expected to produce each fixture decision.
PAYLOAD_FOR_DECISION = {
    "ALLOW": "allowed-tool",
    "BLOCK": "tool-not-allowed",
}


def _emitted() -> dict[str, InterceptionDecision]:
    engine = _engine()
    return {name: engine.intercept(payload) for name, payload in PAYLOADS.items()}


def test_fixture_vocabulary_is_canonical():
    assert FIXTURES["decisionVocabulary"] == ["ALLOW", "BLOCK", "ESCALATE"]


@pytest.mark.parametrize(
    "case",
    FIXTURES["decisionCases"],
    ids=lambda case: case["name"],
)
def test_decision_case(case):
    payload_name = PAYLOAD_FOR_DECISION.get(case["decision"])
    if payload_name is None:
        pytest.skip(
            f"The reference interceptor does not emit {case['decision']}."
        )

    result = _engine().intercept(PAYLOADS[payload_name])

    assert isinstance(result, InterceptionDecision)
    assert result.decision == case["decision"]
    assert result.allowed is case["expectedAllowed"]


@pytest.mark.parametrize("name", sorted(PAYLOADS))
def test_emitted_decision_follows_contract(name):
    result = _emitted()[name]

    assert result.decision in FIXTURES["decisionVocabulary"]
    assert result.allowed is (result.decision == "ALLOW")
    assert result.correlation_id

    envelope = result.to_dict()
    assert envelope["decision"] == result.decision
    assert envelope["allowed"] is result.allowed


@pytest.mark.parametrize(
    "case",
    FIXTURES["invalidCases"],
    ids=lambda case: case["name"],
)
def test_no_emitted_decision_matches_invalid_case(case):
    assert case["expectedValid"] is False

    for result in _emitted().values():
        assert (result.decision, result.allowed) != (
            case["decision"],
            case["allowed"],
        )
