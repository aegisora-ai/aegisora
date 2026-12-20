# Aegisora MCP Execution Enforcement Example

Shows a minimal MCP-shaped `tools/call` request crossing the Aegisora runtime execution boundary before a tool handler can run.

The example does not connect to an MCP server or require credentials. It maps the MCP request shape onto `client.protectTools()` so the enforcement behavior stays deterministic and reproducible.

## Flow

```text
MCP tools/call request
  -> Aegisora interception
  -> permission / policy evaluation
  -> ALLOW / BLOCK decision
  -> enforcement
  -> audit evidence
```

## What the example shows

- **ALLOW**: `crm.lookup` is in the task contract and permitted by the runtime, so its handler runs once.
- **BLOCK**: `shell` is also in the task contract, but the runtime denies restricted tools. The call fails with `[ENFORCEMENT:BLOCK]` and the handler never runs.
- **Evidence**: both calls produce evidence records with `ALLOW` / `BLOCK` decisions, and the blocked call is recorded as `prevented`.

## Run

```bash
pnpm --filter @aegisora/example-mcp-execution-enforcement test
```

## Expected result

```text
ALLOW crm.lookup -> {"customerId":"customer-42","status":"active"}
BLOCK shell -> restricted tool denied before execution
EVIDENCE decisions=ALLOW,BLOCK tools=crm.lookup,shell blockStatus=prevented
MCP_EXECUTION_ENFORCEMENT=PASS
```

## Security boundary

The important property is not the MCP transport. It is that every protected tool wrapper resolves to an Aegisora decision before the registered handler can execute, and a BLOCK decision prevents execution while recording evidence.

This is a local interoperability example, not an official integration with an MCP client or server. A real MCP transport can replace the MCP-shaped request object as long as `tools/call` requests are routed through protected tools the same way.
