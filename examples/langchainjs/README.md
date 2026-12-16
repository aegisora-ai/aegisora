# Aegisora LangChain.js Tool Governance Example

Runs a LangChain.js `tool()` behind the Aegisora SDK so the tool handler only runs after the runtime authorizes the call.

## Run

```bash
pnpm --filter @aegisora/example-langchainjs-tool-governance test
```

## Expected result

```text
ALLOW crm.lookup -> {"customerId":"customer-42","status":"active"}
BLOCK crm.lookup -> preflight rejected an empty customerId
EVIDENCE decisions=ALLOW,BLOCK
EXAMPLE_RESULT=PASS
```

## Flow

1. `crm.lookup` is defined with LangChain.js `tool()` and a Zod schema.
2. The tool is registered with `client.protectTools()` under a task contract that allows only `crm.lookup`.
3. `ALLOW`: a valid lookup passes preflight, is authorized by Aegisora, and runs the LangChain.js handler.
4. `BLOCK`: an empty `customerId` is rejected by the Aegisora preflight with `BLOCK` evidence; the handler never runs.
