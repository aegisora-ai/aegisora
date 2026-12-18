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

