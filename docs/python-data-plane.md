# Python data plane (reference service)

[`core/main.py`](../core/main.py) is a small FastAPI wrapper around the transport-neutral [`InterceptorEngine`](../core/interceptor.py). For each tool call it returns an `ALLOW` or `BLOCK` decision. It does not execute the tool or forward the request anywhere.

This is a reference service with an in-memory policy store, not a production deployment. See [Limits and scope](#limits-and-scope).

## Run the service

Run these commands from the repository root with Python 3.11+:

```bash
python3 -m venv /tmp/aegisora-venv
source /tmp/aegisora-venv/bin/activate
pip install -r core/requirements.txt
python -m uvicorn core.main:app --port 8000
```

The service listens on `http://127.0.0.1:8000`. Keep this terminal running and use a second terminal for the calls below.

## Check health

```bash
curl -s http://127.0.0.1:8000/health
```

```json
{
  "status": "ok",
  "service": "aegisora-data-plane"
}
```

## Call `/intercept`

The request body has three required fields and two optional ones:

| Field | Required | Notes |
|---|---|---|
| `tenant_id` | yes | 1–256 characters; selects the tenant policy |
| `tool` | yes | 1–256 characters; checked against the tenant's allowed tools |
| `action` | yes | 1–128 characters; echoed back in the response |
| `request_id` | no | up to 256 characters; echoed back in the response |
| `arguments` | no | object, default `{}`; accepted for transport compatibility and not used by this reference engine |

`/intercept` returns HTTP `200` for both `ALLOW` and `BLOCK`, so check `decision` (or `allowed`) rather than only the status code. A malformed request body (missing required field, wrong type, empty string, value over the length limit) is rejected with HTTP `422` before `InterceptorEngine` runs.

### Allowed call

```bash
curl -s -X POST http://127.0.0.1:8000/intercept \
  -H 'Content-Type: application/json' \
  -d '{"tenant_id":"tenant-demo","tool":"search","action":"execute","request_id":"doc-allow-001"}'
```

```json
{
  "decision": "ALLOW",
  "allowed": true,
  "tenant_id": "tenant-demo",
  "tool": "search",
  "action": "execute",
  "route": "upstream",
  "reason": "Tenant policy allows the requested tool.",
  "correlation_id": "6589805f-7bc8-4dbb-8c89-35a74cfe173a",
  "request_id": "doc-allow-001",
  "policy_version": "mock-v1"
}
```

`correlation_id` is a fresh UUID4 for every response; the value above is from one local run.

### Blocked call: tool not allowed

```bash
curl -s -X POST http://127.0.0.1:8000/intercept \
  -H 'Content-Type: application/json' \
  -d '{"tenant_id":"tenant-restricted","tool":"shell.exec","action":"execute","request_id":"doc-block-001"}'
```

```json
{
  "decision": "BLOCK",
  "allowed": false,
  "tenant_id": "tenant-restricted",
  "tool": "shell.exec",
  "action": "execute",
  "route": null,
  "reason": "Tool 'shell.exec' is not allowed for tenant 'tenant-restricted'.",
  "correlation_id": "7e4ec5aa-03d5-4250-8539-89d1aa31675d",
  "request_id": "doc-block-001",
  "policy_version": "mock-v1"
}
```

### Blocked call: unknown tenant

```bash
curl -s -X POST http://127.0.0.1:8000/intercept \
  -H 'Content-Type: application/json' \
  -d '{"tenant_id":"tenant-unknown","tool":"search","action":"execute"}'
```

```json
{
  "decision": "BLOCK",
  "allowed": false,
  "tenant_id": "tenant-unknown",
  "tool": "search",
  "action": "execute",
  "route": null,
  "reason": "Tenant is not registered in the policy store.",
  "correlation_id": "0b9b2cbf-4eca-4275-9085-8be1bde8cbf2",
  "request_id": null,
  "policy_version": null
}
```

## Response fields

| Field | Meaning |
|---|---|
| `decision` | `"ALLOW"` or `"BLOCK"`. This service does not emit `ESCALATE`. |
| `allowed` | `true` on `ALLOW`, `false` on `BLOCK`. |
| `tenant_id` | Tenant from the request, trimmed; `null` when the engine rejects it as invalid. |
| `tool` | Tool from the request, trimmed; `null` when the engine rejects it as invalid. |
| `action` | Action from the request, trimmed; `null` when the engine rejects it as invalid. |
| `route` | Policy route on `ALLOW` (`upstream` for the built-in policies); `null` on `BLOCK`. Returned as metadata only; the service does not forward the request to it. |
| `reason` | Human-readable explanation. On `BLOCK` it names the cause, for example `"Tool 'shell.exec' is not allowed for tenant 'tenant-restricted'."` |
| `correlation_id` | Fresh UUID4 generated for the response, for correlating the call. |
| `request_id` | Echo of the request's `request_id`, or `null` when omitted. |
| `policy_version` | Policy version used for an `ALLOW` or a tool-not-allowed `BLOCK` (`mock-v1` for the built-in policies); `null` for validation, rate-limit, unknown-tenant and disabled-tenant blocks. |

## Default in-memory policies

`core/main.py` creates one `InterceptorEngine` with the default `InMemoryPolicyStore` from `core/interceptor.py`:

| Tenant | Enabled | Allowed tools | Route | Policy version |
|---|---|---|---|---|
| `tenant-demo` | yes | `search`, `http.get`, `database.read`, `llm.generate` | `upstream` | `mock-v1` |
| `tenant-restricted` | yes | `search`, `database.read` | `upstream` | `mock-v1` |

Any other tenant is blocked with `"Tenant is not registered in the policy store."`. The store is hardcoded in memory: there is no environment variable or admin endpoint for policies, changes do not survive a restart, and `route` is not called by this service. To try other policies, construct the engine with a custom `InMemoryPolicyStore({...})` or implement the `PolicyStore` protocol in `core/interceptor.py`.

## Rate limiting

`InterceptorEngine` applies an in-memory sliding-window limit per tenant, checked on every request:

| Environment variable | Default | Behavior |
|---|---|---|
| `AEGISORA_RATE_LIMIT_MAX` | `100` | Maximum calls per tenant per window. Set to `0` to disable the limiter. Blank or non-digit values fall back to `100`. |
| `AEGISORA_RATE_LIMIT_WINDOW_MS` | `60000` | Window size in milliseconds. Blank, non-digit or `0` values fall back to `60000`; this variable does not disable the limiter. |

Both variables are read from the process environment on every call. A rate-limited request returns HTTP `200` with a `BLOCK` decision:

```json
{
  "decision": "BLOCK",
  "allowed": false,
  "tenant_id": "tenant-demo",
  "tool": "search",
  "action": "execute",
  "route": null,
  "reason": "Rate limit exceeded: more than 2 calls per 60s for this tenant.",
  "correlation_id": "6199265b-7953-4656-9267-9684467a94ab",
  "request_id": "rl-3",
  "policy_version": null
}
```

To see it, restart the service with `AEGISORA_RATE_LIMIT_MAX=2 python -m uvicorn core.main:app --port 8000` and send three requests for the same tenant.

In-memory limits:

- Counters live per `InterceptorEngine` instance. The service creates one at import, so counters reset on restart and are not shared across separate worker processes.
- Counters track at most 10,000 tenant keys. Active counters are never evicted to make room for another tenant.
- Every accepted hit retains its own expiry time, calculated from the window supplied with that hit. One tenant's shorter window cannot expire another tenant's longer-lived hits.
- When capacity is reached, expired hits are removed from each tenant's history. A tenant key is reclaimed only when its complete hit history has expired. If capacity remains exhausted, a new tenant key is rejected with a fail-closed `BLOCK` decision.
- Existing tenant counters remain intact during capacity pressure. An active tenant cannot regain quota merely because another tenant key arrives.
- Requests are counted after a registered, enabled tenant policy is resolved and before tool authorization. Unknown and disabled tenants do not allocate rate-limit entries. Requests from an enabled tenant that later fail tool authorization still consume that tenant's quota.
- Counter updates and capacity cleanup are protected by a process-local lock. Counters are still in-memory, per process, and reset on restart; this is not a distributed rate limiter.

## Calling from Python

The thin Python client in [`sdk/python/`](../sdk/python/README.md) calls `/intercept` and runs your function only when the service returns `ALLOW`. See [`sdk/python/README.md`](../sdk/python/README.md) for usage.

## Limits and scope

- No caller authentication or authorization, and no TLS. Anyone who can reach the port can request decisions and consume a tenant's rate-limit quota.
- In-memory policy store only: no persistence, no admin API and no hot reload.
- In-memory rate limiter only: per process, reset on restart, not shared between workers.
- The service returns `ALLOW` or `BLOCK` only; it does not implement `ESCALATE` or the approval workflow.
- It never executes a tool, forwards a request or stores audit evidence.

It is meant to illustrate and test the interception contract. For a production deployment, replace the `PolicyStore` with a durable implementation and add authentication, TLS, persistence and shared rate-limit state around the service.
