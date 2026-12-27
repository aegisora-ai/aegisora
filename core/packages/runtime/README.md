# @aegisora/runtime

Aegisora runtime governance engine for autonomous AI agents.

## Purpose

Core execution boundary connecting agent identity, permissions, security, policy, risk analysis, execution control, and audit evidence.

## Retrying usage reports

`EnterpriseUsageRuntimeBridge.record()` uses one stable event ID per workspace
and provider execution. Reuse the execution ID when retrying delivery and use
a new execution ID for each new provider call. Treat event IDs as opaque.
Existing events written with random IDs are unchanged.

Custom writers must deduplicate by event ID, return the original event for an
identical retry and reject conflicting usage. The Supabase writer verifies a
duplicate against the stored row before acknowledging it. Insert-only clients
continue to report an error when a duplicate cannot be verified.

## Install

```bash
pnpm add @aegisora/runtime
```

See the Aegisora repository documentation for the complete architecture, security model, governance flow, and integration guidance.

## Limit tool calls and provider tokens per agent

Pass `agentBudgets` to `AgentRuntime` or `AegisoraClient`. Keys must match the registered agent IDs. This example allows one tool call per hour and reserves up to 10,000 tokens per hour for provider requests.

```js
import { AgentRuntime } from "@aegisora/runtime";

const runtime = new AgentRuntime({
  agentBudgets: {
    support: { maxToolCalls: 1, maxTokens: 10_000, windowMs: 3_600_000 },
  },
});
runtime.createAgent("support");

await runtime.executeRegisteredTool("support", "echo", "first");
try {
  await runtime.executeRegisteredTool("support", "echo", "second");
} catch (error) {
  console.log(error.message); // [ENFORCEMENT:BLOCK] Agent tool-call budget exhausted
}
```

- Both limits are optional. Set at least one non-negative safe integer per configured agent. Zero blocks that resource. Omitted limits and unlisted agents retain the existing runtime checks.
- The first reservation starts a fixed window shared by both counters. Omit `windowMs` to count for the runtime's lifetime. Counters live in memory and reset on restart. Separate runtime instances have independent budgets.
- The enforcement gate reserves capacity before consuming a one-time approval. Earlier denials and pending approvals cost nothing. A tool authorization counts even if its handler fails. An over-budget request produces a `BLOCK` evidence record and skips execution.

### Token accounting

For each provider generation, the gateway reserves one token per UTF-8 byte of the prompt and system prompt plus the requested output allowance (`request.maxTokens`, default 1,000). Set a smaller positive integer output allowance for small budgets. Calls already in flight count toward the limit.

When a provider returns valid usage, the runtime replaces the reservation with the reported prompt and completion total. Failed calls and missing or inconsistent usage retain the full reservation. Providers without usage reporting therefore use estimates throughout.

Tokenization and provider overhead vary. Actual usage can exceed a reservation, in which case subsequent requests use the higher total. This estimate cannot guarantee a billing ceiling. Calls made outside the runtime gateway, including provider calls inside custom tool handlers, are outside this token budget.
