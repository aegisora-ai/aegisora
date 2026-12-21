"""
Integration test stub for the Kilobat MCP DNS guardrail scenario (issue #50).

Not implemented yet. It is marked as skipped so it is reported as skipped
instead of passing without asserting anything.
"""
import pytest


@pytest.mark.skip(reason="Not implemented yet: tracked in issue #50")
def test_kilobat_mcp_dns_change_escalation():
    # Build a mock payload for a Kilobat MCP DNS change, then assert that Aegisora
    # intercepts the state-changing network request and returns ESCALATE.
    raise NotImplementedError
