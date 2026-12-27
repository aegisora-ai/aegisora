# @aegisora/runtime

Aegisora runtime governance engine for autonomous AI agents.

## Purpose

Core execution boundary connecting agent identity, permissions, security, policy, risk analysis, execution control, and audit evidence.

## Usage pipeline windows

`EnterpriseUsagePipelineWriter` writes each event to the ledger and then
projects it into a usage window. Pass either a fixed `window` or a
`resolveWindow(event)` function that returns the window for that event, for
example from `event.createdAt`. The constructor rejects a config that provides
neither or both.

If the projection returns `ignored`, the ledger event is kept. The writer calls
`onIgnored(event, window, result)` when provided; otherwise it emits a
`USAGE_PIPELINE_IGNORED` process warning. `create()` still resolves, so an
ignored projection does not discard a provider response that has already
answered. Pass an `onIgnored` callback to record the failure or to reject
deliberately; if the callback throws or rejects, `create()` rejects.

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

