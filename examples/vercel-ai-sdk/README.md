# Aegisora Vercel AI SDK Tool Governance Example

Runs Vercel AI SDK `tool()` calls behind the Aegisora SDK so a blocked tool call never reaches its handler.

## Run

```bash
pnpm --filter @aegisora/example-vercel-ai-sdk-tool-governance test
```

## Expected result

```text
ALLOW crm.lookup -> {"customerId":"customer-42","status":"active"}
BLOCK shell.exec -> preflight rejected a destructive command
EVIDENCE decisions=ALLOW,BLOCK
EXAMPLE_RESULT=PASS
```

## Flow

1. `crm.lookup` and `shell.exec` are registered with `client.protectTools()` under one task contract.
2. The governed wrappers are exposed to the Vercel AI SDK through `tool()`, so every model tool call goes through the Aegisora runtime first.
3. `ALLOW`: a valid lookup passes preflight, is authorized, and runs the handler once.
4. `BLOCK`: `shell.exec` rejects `rm -rf /` in preflight with `BLOCK` evidence; the handler is never invoked.
