import asyncio
import inspect
import json

import httpx
import pytest

from aegisora_client import AegisoraClient, AegisoraError, AsyncAegisoraClient, ToolCallDenied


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


def test_async_tool_waits_for_allow():
    async def run():
        requested = asyncio.Event()
        respond = asyncio.Event()
        calls = []

        async def handler(request):
            if request.url.path == "/health":
                return httpx.Response(200, json={"status": "ok"})
            assert request.url.path == "/intercept"
            assert json.loads(request.content) == {
                "tenant_id": "tenant-demo",
                "tool": "search",
                "action": "read",
                "arguments": {"query": "cats"},
            }
            requested.set()
            await respond.wait()
            return httpx.Response(200, json=decision_body("ALLOW", True))

        async with AsyncAegisoraClient("tenant-demo", transport=httpx.MockTransport(handler)) as client:
            assert await client.health() == {"status": "ok"}

            @client.protect("search", action="read")
            async def search(query):
                calls.append(query)
                return "ok"

            assert inspect.iscoroutinefunction(search)
            pending = search(query="cats")
            assert not requested.is_set()
            task = asyncio.create_task(pending)
            try:
                await asyncio.wait_for(requested.wait(), timeout=2)
                assert calls == []
            finally:
                respond.set()
                result = await task

            assert result == "ok"
            assert calls == ["cats"]

    asyncio.run(run())


@pytest.mark.parametrize(
    ("status", "body", "error"),
    [
        (200, decision_body("BLOCK", False), ToolCallDenied),
        (200, decision_body("ESCALATE", True), ToolCallDenied),
        (200, {"decision": "ALLOW"}, ToolCallDenied),
        (200, {"allowed": True}, AegisoraError),
        (500, decision_body("ALLOW", True), AegisoraError),
        (None, None, AegisoraError),
    ],
)
def test_async_tool_only_runs_after_allow(status, body, error):
    async def run():
        calls = []

        async def handler(request):
            if status is None:
                raise httpx.ConnectError("down", request=request)
            return httpx.Response(status, json=body)

        async with AsyncAegisoraClient("tenant-demo", transport=httpx.MockTransport(handler)) as client:
            @client.protect("search")
            async def search(query):
                calls.append(query)

            with pytest.raises(error) as caught:
                await search("cats")
            assert type(caught.value) is error
            assert calls == []

    asyncio.run(run())


def test_protect_sends_default_arguments():
    sent = []

    def handler(request):
        sent.append(json.loads(request.content)["arguments"])
        return httpx.Response(200, json=decision_body("ALLOW", True))

    client = make_client(handler)

    @client.protect("search")
    def search(query, limit=1000, *, safe=True):
        return query, limit, safe

    assert search("a") == ("a", 1000, True)
    assert search("b", 5, safe=False) == ("b", 5, False)
    assert sent == [
        {"query": "a", "limit": 1000, "safe": True},
        {"query": "b", "limit": 5, "safe": False},
    ]


def test_async_protect_sends_default_arguments():
    async def run():
        sent = []

        def handler(request):
            sent.append(json.loads(request.content)["arguments"])
            return httpx.Response(200, json=decision_body("ALLOW", True))

        transport = httpx.MockTransport(handler)
        async with AsyncAegisoraClient("tenant-demo", transport=transport) as client:

            @client.protect("search")
            async def search(query, limit=1000):
                return query, limit

            assert await search("a") == ("a", 1000)
        assert sent == [{"query": "a", "limit": 1000}]

    asyncio.run(run())
