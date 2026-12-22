# Aegisora OpenAI Agents SDK Tool Governance Example

Runs OpenAI Agents SDK `tool()` calls behind the Aegisora SDK so a blocked tool call never reaches its handler.

## Run

```bash
pnpm --filter @aegisora/example-openai-agents-sdk-tool-governance test
```

## Expected result

```text
ALLOW crm.lookup -> {"customerId":"customer-42","status":"active"}
BLOCK shell -> restricted tool denied before execution
EVIDENCE decisions=ALLOW,BLOCK
EXAMPLE_RESULT=PASS
```

## Flow

1. `crm.lookup` and `shell` are registered with `client.protectTools()` under one task contract.
2. The governed wrappers are exposed to the OpenAI Agents SDK through `tool()`, with each `execute` handler delegating to the Aegisora wrapper, so every model tool call goes through the Aegisora runtime first. The SDK's `errorFunction` rethrows enforcement errors so a `BLOCK` fails closed instead of being returned to the model as text.
3. `ALLOW`: a valid lookup passes preflight, is authorized, and runs the handler once.
4. `BLOCK`: the runtime denies the restricted `shell` tool with `[ENFORCEMENT:BLOCK]` evidence; the handler is never invoked.

## Security boundary

The example does not call a model or require network access or API credentials: the SDK tool's `invoke()` is called directly with JSON arguments, which runs the same `execute` handler the Agents SDK would invoke during an agent run.

This is an independent example, not an official OpenAI integration or endorsement.
