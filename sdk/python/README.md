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

`protect` also works on methods. The receiver (`self` or `cls`) is not sent to the service.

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

## Task contracts (protectTools semantics)

`protect_tools` mirrors the TypeScript `protectTools` contract in-process:

- `allowed_tools` is an exact allowlist. A tool outside it is rejected before it is wrapped, and wildcards are not accepted.
- `approval_required_tools` must be a subset of `allowed_tools`. Calls to those tools stop at `[ENFORCEMENT:ESCALATE]` and never run the handler.
- `max_executions` is shared across every tool returned by one `protect_tools` call. Each attempt consumes the budget before the handler runs.
- An expired `expires_at` fails closed.

```python
from aegisora_client import TaskContract, ToolDefinition, protect_tools


def lookup(data):
    return {"customerId": data["customerId"], "status": "active"}


[lookup_tool] = protect_tools(
    agent_id="support-agent",
    contract=TaskContract(
        contract_id="support-task-v1",
        agent_id="support-agent",
        allowed_tools=("crm.lookup",),
        max_executions=5,
    ),
    tools=[
        ToolDefinition(
            name="crm.lookup",
            description="Read one customer record.",
            execute=lookup,
        )
    ],
)

print(lookup_tool.execute({"customerId": "customer-42"}))
```

`execute` works for sync functions and async functions (await the call for async handlers).

## Run the data plane and the demos

From the repository root:

    pip install -e sdk/python fastapi uvicorn
    python -m uvicorn core.main:app --port 8000
    python sdk/python/examples/demo.py      # prints DEMO_RESULT=PASS
    python sdk/python/examples/protect_tools_demo.py  # same five decisions as examples/quickstart/demo.cjs

## Scope

This client mirrors what the data plane implements today: tenant and tool policy decisions.
It also includes a thin in-process version of the TypeScript `protectTools` contract
semantics (exact allowed tools, approval-required tools, execution limit, expiry).
`protect_tools` does not call the service. Approval-required tools fail closed with
`ENFORCEMENT:ESCALATE` because this client has no approval flow yet.

## Tests

    pip install -e "sdk/python[dev]"
    pytest sdk/python
