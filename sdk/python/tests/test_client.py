import httpx
import pytest

from aegisora_client import AegisoraClient, AegisoraError, ToolCallDenied


def make_client(handler):
    return AegisoraClient(
        tenant_id="tenant-demo",
        base_url="http://testserver",
        transport=httpx.MockTransport(handler),
    )


def decision_body(decision, allowed, tool="search"):
    return {
        "decision": decision,
        "allowed": allowed,
        "route": "upstream" if allowed else "blocked",
        "tenant_id": "tenant-demo",
        "tool": tool,
        "request_id": "r1",
    }


def test_allow_runs_the_tool_and_sends_the_contract_fields():
    seen = {}

    def handler(request):
        seen["json"] = request.read().decode()
        return httpx.Response(200, json=decision_body("ALLOW", True))

    client = make_client(handler)
    calls = []

    @client.protect("search")
    def search(query):
        calls.append(query)
        return "ok"

    assert search("cats") == "ok"
    assert calls == ["cats"]
    assert '"tenant_id":"tenant-demo"' in seen["json"].replace(" ", "")
    assert '"query":"cats"' in seen["json"].replace(" ", "")


def test_block_does_not_run_the_tool():
    client = make_client(lambda r: httpx.Response(200, json=decision_body("BLOCK", False, "shell.exec")))
    calls = []

    @client.protect("shell.exec")
    def run(cmd):
        calls.append(cmd)

    with pytest.raises(ToolCallDenied) as info:
        run("rm -rf /")
    assert info.value.decision.decision == "BLOCK"
    assert calls == []


def test_allowed_true_with_non_allow_decision_is_denied():
    client = make_client(lambda r: httpx.Response(200, json=decision_body("ESCALATE", True)))
    assert client.intercept("search").allowed is False


def test_network_error_fails_closed():
    def handler(request):
        raise httpx.ConnectError("down")

    client = make_client(handler)
    calls = []

    @client.protect("search")
    def search(query):
        calls.append(query)

    with pytest.raises(AegisoraError):
        search("x")
    assert calls == []


def test_http_error_fails_closed():
    client = make_client(lambda r: httpx.Response(500, json={}))
    with pytest.raises(AegisoraError):
        client.intercept("search")


def test_malformed_body_fails_closed():
    client = make_client(lambda r: httpx.Response(200, json={"hello": "world"}))
    with pytest.raises(AegisoraError):
        client.intercept("search")


def test_unserializable_arguments_fail_closed():
    client = make_client(lambda r: httpx.Response(200, json=decision_body("ALLOW", True)))
    with pytest.raises(AegisoraError):
        client.intercept("search", arguments={"x": object()})