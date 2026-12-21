# Aegisora LangGraph Governance Example

A LangGraph agent whose tools are wrapped with `client.protectTools()` under a task contract, so Aegisora decides every tool call before its handler runs.

The model is a fixed script, so the example needs no API key and always makes the same two calls. The graph, `ToolNode` and Aegisora runtime are real.

## Run

From the repository root, after `pnpm install` and `pnpm build`:

```bash
pnpm --filter @aegisora/example-langgraph-agent-governance start
```

## Expected result

```text
ALLOW crm.lookup -> {"customerId":"customer-42","status":"active"}
BLOCK shell -> restricted tool denied before execution
EVIDENCE decisions=ALLOW,BLOCK
FINAL ANSWER -> customer-42 is active. The shell command was denied.
EXAMPLE_RESULT=PASS
```

## What the example shows

- **ALLOW**: `crm.lookup` is in the task contract and permitted by the runtime, so its handler runs once.
- **BLOCK**: `shell` is also in the contract, but the runtime denies restricted tools. Its handler never runs, and `ToolNode` passes the denial back to the graph as an error message.
- **Evidence**: both decisions are recorded.

## What it does not cover

A tool outside the contract is rejected earlier, when `protectTools` is called. The [quickstart demo](../quickstart/demo.cjs) shows that, along with approvals and the execution limit.
