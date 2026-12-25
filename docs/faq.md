# FAQ

## What is Aegisora?
A runtime security and governance layer for AI agents. It evaluates agent actions against policy and returns ALLOW, BLOCK or ESCALATE decisions with audit evidence.

## Is Aegisora SOC 2, ISO 27001 or HIPAA certified?
No. Aegisora does not currently claim these certifications. See the compliance readiness documents in this repository for the current status.

## How do I install it?
See `installation.md`.

## How do I run the tests?
Run `pnpm verify` for the full check, or `pnpm --filter "@aegisora/runtime" test` for the runtime suite only.

## Are Docker images or Helm charts available?
Not yet. Packaging is not part of this repository at the moment.

## How do I report a vulnerability?
Follow the process in `SECURITY.md`. Please do not open public issues for security reports.

## Where do I get help?
See `SUPPORT.md`.

## How is Aegisora different from prompt filters and guardrails?

Prompt filters and guardrails usually inspect text going into or out of a model.
Aegisora sits between an agent and the tools, APIs, and systems it can act on:
it evaluates a tool call before it runs, applies policy, permissions, and risk
checks, and records the outcome as audit evidence. Every action gets one of
three decisions before execution: `ALLOW`, `BLOCK`, or `ESCALATE`.

## What happens on ESCALATE?

The tool does not run. A call that needs approval is rejected with
`ENFORCEMENT:ESCALATE` until a named human approves it. A requester cannot
approve their own request (separation of duties).

## What is not protected?

- There is no independent security audit or certification, and no SOC 2,
  ISO/IEC 27001, HIPAA, or GDPR claim.
- The prompt-injection guard is pattern-based: paraphrased payloads can bypass
  it, and broad patterns can block harmless text.
- Rate limiting is in-memory and per gate instance; it resets on restart.
- In the live provider matrix, `ESCALATE` is triggered by a caller-supplied
  review flag, not by automatic detection.
- The hosted dashboard is developed in a separate repository and is not
  covered by the tests in this repository.
