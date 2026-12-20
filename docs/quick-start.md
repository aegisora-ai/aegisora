# Quick Start

## 1. Install

    git clone https://github.com/aegisora-ai/aegisora.git
    cd aegisora
    pnpm install

## 2. Run the runtime test suite

    pnpm --filter "@aegisora/runtime" test

The runtime evaluates each consequential action and returns an ALLOW, BLOCK or ESCALATE decision, with audit evidence.

## 3. Run the LangGraph governance example

    pnpm --filter "@aegisora/example-langgraph-agent-governance" start

See `examples/langgraph-agent-governance/README.md` for details.

## 4. Optional: live provider trace

    pnpm test:live

This runs `core/packages/runtime/test/trace-94-live-groq-governance.ts`. Check the file for the environment variables it needs.

## Before you integrate

- Wrap an agent's tools with `AegisoraClient.protectTools()`. Each tool call then gets its own decision and evidence. The deprecated `Aegisora.protect()` gates only the top-level `agent.run()` call, so tools the agent calls inside `run()` are not checked. Do not use it for new code.
- The `SecurityGuard` content check is a detection signal, not an authorization control. It matches known phrases in plain text, so encoded or reworded input (for example base64) is not caught. Authorization comes from the decision the runtime makes for each action: allowed tools, policy, approvals and contract limits.

## Next steps

- Full verification: `pnpm verify`
- Security policy: `SECURITY.md`
- Support: `SUPPORT.md`
