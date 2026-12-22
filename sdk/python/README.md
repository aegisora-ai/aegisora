# aegisora-client (Python, v0.1)

A thin client for the Aegisora Python data plane (`core/main.py`, `POST /intercept`).
The service makes the decision. This client asks first and runs your function only on `ALLOW`.
If the service cannot be reached, answers with an error status, or returns a malformed body, the tool does not run.

## Use

    from aegisora_client import AegisoraClient, ToolCallDenied

    client = AegisoraClient(tenant_id="tenant-demo", base_url="http://127.0.0.1:8000")

    @client.protect("search")
    def search(query):
        return f"results for {query}"

    search("agents")          # runs only if the service answers ALLOW

## Async tools

Use `AsyncAegisoraClient` in an async application. The decorated function stays
a coroutine function, and awaiting it requests a decision before the tool body runs.
Reuse the client across calls and close it with `async with` or `await client.aclose()`.

```python
import asyncio

from aegisora_client import AsyncAegisoraClient


async def main():
    async with AsyncAegisoraClient(tenant_id="tenant-demo") as client:
        @client.protect("search")
        async def search(query):
            return f"results for {query}"

        return await search("agents")


print(asyncio.run(main()))
```

## Run the data plane and the demo

From the repository root:

    pip install -e sdk/python fastapi uvicorn
    python -m uvicorn core.main:app --port 8000
    python sdk/python/examples/demo.py      # prints DEMO_RESULT=PASS

## Scope

This client mirrors what the data plane implements today: tenant and tool policy decisions.
It does not yet have the task-contract semantics of the TypeScript `protectTools`
(allowed tools, approval-required tools, execution limit). That is tracked in #257.

## Tests

    pip install -e "sdk/python[dev]"
    pytest sdk/python
