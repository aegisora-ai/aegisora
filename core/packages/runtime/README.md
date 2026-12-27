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

When usage recording fails after a provider has answered,
`ProviderExecutionGateway.generate()` still returns the response and the
evidence records the execution as succeeded. The failure is stored in the
evidence metadata as `executionFinalization.usageRecording`, with
`status: "failed"`, the error name and the token counts, unless a count is not
a finite number. The gateway does not retry. To retry, call
`gateway.getEnterpriseUsageBridge().record()` with the IDs from that evidence
record, the provider and model from `executionFinalization`, `outcome: "executed"`
and the token counts. A retried event is dated at the retry unless the first
attempt was stored. Usage that failed validation is rejected again.

Until it is retried, that usage is missing from the ledger and from any quota
computed from it. Monitor the evidence for this field.

## Install

```bash
pnpm add @aegisora/runtime
```

See the Aegisora repository documentation for the complete architecture, security model, governance flow, and integration guidance.

