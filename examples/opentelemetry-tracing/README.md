# Aegisora OpenTelemetry Tracing Example

Records every governed tool call as an OpenTelemetry span that carries the Aegisora decision for that call.

## Run

```bash
pnpm --filter @aegisora/example-opentelemetry-tracing test
```

## Expected result

```text
SPAN aegisora.tool crm.lookup decision=ALLOW enforcement=not_executed policy=otel-demo-task-v1@1
SPAN aegisora.tool shell.exec decision=BLOCK enforcement=prevented policy=otel-demo-task-v1@1
SPAN aegisora.tool billing.refund decision=ESCALATE enforcement=escalated policy=otel-demo-task-v1@1
EXAMPLE_RESULT=PASS
```

## Flow

1. Three tools are registered with `client.protectTools()` under one task contract. `billing.refund` is listed in `approvalRequiredTools`.
2. Each call runs inside a span. When the call returns or throws, the example reads the evidence record that Aegisora wrote for it and copies its identifiers and decision onto the span.
3. `ALLOW`: `crm.lookup` runs its handler. The span status is `OK`.
4. `BLOCK`: `shell.exec` rejects `rm -rf /` in preflight, so its handler never runs. The span status is `ERROR`.
5. `ESCALATE`: `billing.refund` waits for human approval, so its handler does not run yet. The span status is `ERROR` and the span carries the approval id.

The example exports to an in-memory exporter so it runs without a collector. To send spans to a real backend, give the provider a different span processor, for example a `BatchSpanProcessor` with an OTLP exporter.

## Trace shape

One span per governed call, named `aegisora.tool <tool name>`, with these attributes:

| Attribute | Source in the evidence record | Example |
|---|---|---|
| `aegisora.agent.id` | `agentId` | `otel-demo-agent` |
| `aegisora.request.id` | `traceId`, the runtime's correlation id for the request | UUID |
| `aegisora.decision.id` | `decisionId` | UUID |
| `aegisora.evidence.id` | `evidenceId` | UUID |
| `aegisora.decision` | `finalDecision` | `ALLOW`, `BLOCK` or `ESCALATE` |
| `aegisora.enforcement.status` | `enforcementStatus` | `prevented`, `escalated` |
| `aegisora.risk.score` | `riskScore` | `50` |
| `aegisora.tool.name` | `tool` | `crm.lookup` |
| `aegisora.policy.id` | `metadata.aegisoraTaskContractId` | `otel-demo-task-v1` |
| `aegisora.policy.version` | `metadata.aegisoraTaskContractVersion` | `1` |
| `aegisora.approval.id` | `metadata.approvalId`, only on `ESCALATE` | UUID |

`enforcement.status` is the value recorded when the decision is made. That is why the `ALLOW` span shows `not_executed` even though its handler runs right after.

## Security and privacy

- Only identifiers, the decision, the enforcement status and the risk score go into the span. Tool inputs, tool outputs and the evidence `reason` text stay out, because they can contain user data, secrets, or text an attacker controls. The example asserts that the inputs do not appear in the exported attributes.
- Every span keeps `aegisora.decision.id` and `aegisora.evidence.id`, so anyone who needs the full record can look it up in the Aegisora evidence store, where access is controlled.
- Trace backends are often readable by more people than the audit store. Treat agent ids, tool names and policy ids as internal data and check who can read the backend before you export them.
- No credentials or endpoints are needed or committed. When you add an OTLP exporter, set its endpoint and headers through environment variables, not in code.
