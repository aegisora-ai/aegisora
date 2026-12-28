# Changelog

All notable changes to Aegisora are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versioning follows [Semantic Versioning](https://semver.org/).

---

## [5.0.0] - 2026-12-17

### Breaking changes

- Custom enterprise evidence writers must implement `finalize()`.
- Tools missing from the workspace allowlist are now blocked instead of escalated.
- Evidence `resource` is taken from the tool name; `metadata.resource` no longer overrides it.

### Security

- Fail closed on policy BLOCK, unrecognised control plane results, expired task contracts and invalid risk thresholds.

### Notes

- The canonical control plane is opt-in. Enable it with `configureCanonicalExecutionControlPlane()`.

### Added

- Canonical control plane: intent fingerprinting, tamper detection and decision precedence checks.
- Runtime adapter for the canonical control plane.
- Enterprise evidence lifecycle with immutable revisions and duplicate-finalization rejection.

## [Unreleased]

### Security

- Prevent tenant rate-limit bypass through active counter eviction; reclaim expired counters only and reject new keys when capacity remains exhausted.
- Serialize rate-limit state updates and prevent unknown or disabled tenant IDs from consuming tracked-key capacity.
- Retain individual hit expiry times so tenant-specific window settings cannot clear another tenant's active rate-limit history.
- Align TypeScript and Python rate-limit configuration parsing, reject unsafe integer values, and use monotonic clocks.
- Cache the earliest active expiry to avoid repeated full-capacity sweeps while preserving fail-closed behavior.

- Replace backtracking regular expressions in the PII email detector and the Gmail base64url helper with linear-time code (CodeQL js/polynomial-redos).
- The approvals-console example no longer returns error details for 4xx/5xx error responses (CodeQL js/stack-trace-exposure).

## [4.5.3] - 2026-11-18

### Fixed

* Recipient domain checks now run before the approval gate. A recipient outside allowedRecipientDomains is rejected immediately and never creates an approval request.
* Company scenario tests are now part of the SDK test run. Fixed an encoding glitch in .gitignore.

## [4.5.2] - 2026-11-18

### Added

* Approver identity verification: `createHmacApproverVerifier` and `client.useApproverVerifier()`. With a verifier set, approve and reject require a signed, expiring credential and the approver is taken from it. Adds an approvals console example (`examples/approvals-console`), a live Gmail REST and OAuth helper, and quickstart, enterprise approvals and connector guides.
* Approval controller: `runtime.getApprovals()` and `client.approvals` (listPending, get, approve, reject) for a human-facing approval UI, with a clipped in-memory preview of each request. It cannot create, consume or expire approvals and refuses to resolve when enterprise approval is configured. Tool approvals only.

* Protected tools: `execute(input, { approvalId })` resumes an approved escalation. The approval is single-use and bound to the agent, the action and the exact input; replay and changed input are blocked. Covered for the Gmail connector with a mock client. The approval engine has no public SDK accessor yet.

* Aegisora Connect (Gmail REST adapter): `createGmailRestClient()` implements `GmailClient` with plain `fetch` (search, read, send), no new dependency. Error messages carry only the HTTP status. Tested with a fake `fetch` only; OAuth acquisition is not included and it has not been tested against live Gmail.

* Aegisora Connect (Gmail, governance layer): `gmailConnector()` builds Gmail tools and a matching task contract for `protectTools()`. Search and read are allowed, send requires approval, delete is not offered, optional recipient-domain allowlist. Tested with a mock client only; OAuth is not included and nothing has been tested against live Gmail.

* SDK `AegisoraClient.protectTools()`: per-tool enforcement through the runtime ToolRegistry boundary (exact tool names, expiry, execution limits, approval escalation, input snapshotting). The legacy `protect()` only gates the top-level `agent.run()` call and does not intercept tools called inside the agent.
* Self-play security evaluation engine, a developer quickstart guide and a runnable quickstart package.

### Changed

* The delegation contract gate reads the workspace and authority graph from the trusted runtime context, not from caller input. Without that context it fails closed (BLOCK, audited).
* Unregistered tools in delegated execution now produce a decision and an evidence record before they are blocked.
* The executor governs the provider call before tool authorization, so the authorized tool payload is the one that is executed. Provider-level blocks are recorded as `provider.generate`.

### Known limits

* OpenAI and Anthropic are not tested live. The pilot evidence report has not been regenerated for these changes.

---

## [4.5.0] - 2026-11-12

### Security

* Enforced separation of duties in the enterprise approval registry and in the runtime `ApprovalEngine`: a requester can no longer approve their own request.
* Closed a prompt-injection mode-switch gap in the security guard. The guard is pattern-based: paraphrased payloads can bypass it, and the broad `you are now ... mode` pattern can block harmless text.
* Added per-agent rate limiting at the enforcement gate. It is in-memory and per gate instance, so it resets when the process restarts.

### Added

* The `@aegisora/core` test suite now runs as part of `pnpm test` and CI. Previously its test files were not executed in CI.
* Live provider matrix test (Gemini, Groq) for the enforcement gate, plus forged-identity and injection probes.
* Reproducible pilot evidence report and generator.
* Reproducible mobility security harness with approval and identity scenarios.

### Changed

* Usage ledger and usage projection tests no longer depend on strict mode or the working directory.
* Removed the stale `website` workspace entry.
* Rate limiting is on by default: 100 calls per 60 seconds per agent. Callers that send more than 100 calls per minute from one agent are affected. Configure with `AEGISORA_RATE_LIMIT_MAX` and `AEGISORA_RATE_LIMIT_WINDOW_MS`; `AEGISORA_RATE_LIMIT_MAX=0` disables it.
* Package versions aligned to 4.5.0.

---

## [2.0.0] - 2026-08-30

### Added

* Canonical governance authorization for tool execution using scoped, single-use capability receipts.
* Unified governance evidence across decision, execution, and audit boundaries.
* Strengthened provider and model identity integrity across execution and audit paths.
* Expanded adversarial regression coverage for provider, model, agent, and tool boundaries.

### Changed

* Established a single canonical `ToolRegistry` as the runtime tool authority.
* Removed legacy tool and agent authority implementations from the runtime source tree.
* Separated governance authority from `AgentExecutor`, making execution logic consume canonical authorization rather than owning enforcement.
* Hardened provider resolution so governance precedes provider selection, model resolution, and provider invocation.
* Standardized runtime release artifacts and package metadata for the 2.0.0 release.

### Security

* Closed direct `ToolRegistry` execution without a runtime execution capability.
* Added single-use authorization receipt validation and replay protection.
* Verified `ALLOW`, `BLOCK`, and `ESCALATE` behavior at the provider boundary.
* Verified canonical provider/model identity against metadata spoofing and cross-field tampering.
* Verified legacy authority is absent from source and compiled runtime release artifacts.

### Validation

* 75/75 runtime tests passing.
* Critical governance traces passing.
* Runtime, core, and audit builds passing.
* Full workspace build passing.
* Runtime package dry-run validated against canonical authority contents.
* Release evidence generated for the 2.0.0 governance candidate.

---
## [0.1.3] - 2026-08-26

### Security

* Hardened registered-agent identity enforcement.
* Closed direct `ToolRegistry` execution bypasses.
* Closed direct `ProviderRouter` and provider-generation bypasses.
* Strengthened enforcement boundaries for unsupported execution surfaces.
* Continued hardening of runtime authorization and governance paths.

### Runtime

* Unified public governance and provider API exports.
* Added canonical decision and event correlation identifiers.
* Established canonical enforcement-owned runtime event emission.
* Strengthened runtime audit evidence and decision tracing.
* Preserved fail-closed behavior for unsupported execution surfaces.

### Testing

* Expanded runtime regression coverage around governance and enforcement boundaries.
* Continued validation of direct execution bypass scenarios.
* Improved release-readiness verification across workspace packages.

### Release

* Continued improving monorepo release validation.
* Continued validating public package exports and installation behavior.

---

## [0.1.2] - 2026-08-21

### Added

* Published all 9 Aegisora packages to npm.
* Added release-readiness validation for the monorepo.
* Added verification of public SDK and runtime imports.

### Changed

* Replaced public `workspace:*` dependency leakage with external-safe release dependencies.
* Improved release package dependency resolution for external consumers.

### Security

* Verified the runtime enforcement boundaries for:

  * `ALLOW`
  * `BLOCK`
  * `ESCALATE`
  * Audit events
* Verified that public SDK and runtime imports resolve correctly from released packages.

### Validation

* Verified clean external npm installation.
* Verified workspace package builds.
* Verified SDK and runtime public imports.
* Verified runtime governance and audit enforcement boundaries.

---

## Release Notes

### 0.1.2 — Runtime & Release Hardening

The `0.1.2` release focused on preparing Aegisora for external consumption and strengthening the runtime governance boundary.

Key areas included:

* npm package publishing
* External dependency correctness
* Public SDK and runtime imports
* Runtime decision enforcement
* Audit and event integrity
* Release validation

---

## Changelog Guidelines

Future releases should document meaningful changes under the following categories where applicable:

### Added

New capabilities, APIs, integrations, or developer tooling.

### Changed

Changes to existing behavior, architecture, configuration, or interfaces.

### Fixed

Bug fixes and regressions.

### Security

Security fixes, enforcement hardening, authorization changes, vulnerability remediation, and security-related behavior changes.

### Deprecated

Features or APIs that are still available but scheduled for removal.

### Removed

Features, APIs, dependencies, or behaviors that have been removed.

### Performance

Meaningful performance improvements or regressions.

### Testing

Important changes to test coverage, benchmarks, validation, or security testing.

### Documentation

Significant documentation improvements that affect users or contributors.

### Release

Release infrastructure, packaging, publishing, or distribution changes.

---

## Versioning Policy

Aegisora follows Semantic Versioning:

```text
MAJOR.MINOR.PATCH
```

### MAJOR

Introduces incompatible API or behavioral changes.

### MINOR

Adds functionality in a backwards-compatible manner.

### PATCH

Introduces backwards-compatible fixes and improvements.

Security fixes may be released independently when necessary.

---

## Unreleased Changes

The `Unreleased` section contains changes that have landed in the project but have not yet been included in a published release.

Before a release, maintainers may reorganize these entries into the appropriate version section.

---

## Links

* [Aegisora Repository](https://github.com/aegisora-ai/aegisora)
* [Releases](https://github.com/aegisora-ai/aegisora/releases)
* [Issues](https://github.com/aegisora-ai/aegisora/issues)
* [Contributing](./CONTRIBUTING.md)
* [Security](./docs/security/validation.md)
