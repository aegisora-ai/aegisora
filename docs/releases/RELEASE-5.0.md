# Sovereign 5.0.0: Canonical Control Plane and Evidence Lifecycle

## An agent proposes. Aegisora decides.

Aegisora Sovereign 5.0.0 adds an opt-in canonical control plane and an immutable evidence lifecycle, together with fail-closed security fixes. This release contains breaking changes for custom evidence writers, so please read **Upgrading from 4.5.x** below before you update.

### Highlights

- **Canonical control plane (opt-in).** Fingerprints the execution intent, detects changes to it, and never lets a BLOCK or ESCALATE decision be downgraded. It is off by default and is enabled with `configureCanonicalExecutionControlPlane()`.
- **Enterprise evidence lifecycle.** Evidence is finalized as a new immutable revision, and duplicate finalization is rejected.
- **Fail-closed security fixes.** Policy BLOCK, unrecognised control plane results, expired task contracts and invalid risk thresholds now fail closed.
- **Dependency security.** zod is updated to address [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).

### Upgrading from 4.5.x

| Change | What to do |
|---|---|
| Custom enterprise evidence writers must implement `finalize()` | Add a `finalize()` method to every custom writer. |
| Tools missing from the workspace allowlist are now blocked instead of escalated | If you relied on escalation for unlisted tools, add them to the allowlist. |
| Evidence `resource` is taken from the tool name; `metadata.resource` no longer overrides it | Do not rely on `metadata.resource` to set the evidence resource. |

### Install

All nine packages are published on npm at 5.0.0: `@aegisora/core`, `@aegisora/audit`, `@aegisora/observability`, `@aegisora/plugins`, `@aegisora/policy-engine`, `@aegisora/runtime`, `@aegisora/sdk`, `@aegisora/security-engine` and `@aegisora/storage`.

```sh
npm install @aegisora/core@5.0.0
```

### Try it and test it

Build and test from source (requires Node.js and pnpm, see `package.json` for versions):

```sh
git clone https://github.com/aegisora-ai/aegisora.git
cd aegisora
git checkout v5.0.0
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
```

A working canonical control plane configuration is in the [runtime test](https://github.com/aegisora-ai/aegisora/blob/v5.0.0/core/packages/runtime/test/5.0-02-canonical-control-plane-runtime.test.ts).

### Verify your download

Each file is listed in `SHA256SUMS.txt`. The CycloneDX SBOM is attached as `aegisora-5.0.0-sbom.cdx.json`.

```sh
# Linux
sha256sum --ignore-missing -c SHA256SUMS.txt
```

```powershell
# Windows
Get-FileHash .\aegisora-core-5.0.0.tgz -Algorithm SHA256
```

### Known limitations

- The canonical control plane is not active unless it is configured.
- Test results are produced by the maintainers and have not been independently verified. Independent testing is welcome.

### Feedback and contributing

Found a bug or a rough edge? [Open an issue](https://github.com/aegisora-ai/aegisora/issues/new). Please report security vulnerabilities privately, as described in [SECURITY.md](https://github.com/aegisora-ai/aegisora/blob/v5.0.0/SECURITY.md). Contributions are welcome, see [CONTRIBUTING.md](https://github.com/aegisora-ai/aegisora/blob/v5.0.0/CONTRIBUTING.md).

Full list of changes: [CHANGELOG.md](https://github.com/aegisora-ai/aegisora/blob/v5.0.0/CHANGELOG.md).

### Thank you to our contributors

Thank you to @404Nikhil, @emreocell, @hemv-857, @Hoaiduc195, @Jyotiraditya21-bug, @KhadeerBasha1232, @wasim-builds for the pull requests that shaped this release.

<details>
<summary>All 65 pull requests since v4.5.3</summary>

## What's Changed
* docs: pilot program and Connect overview by @ozereray in https://github.com/aegisora-ai/aegisora/pull/128
* fix(runtime): preserve case for registered tool and agent lookups in PermissionEngine by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/134
* fix(runtime): fix double-escaped whitespace class in SecurityGuard curl/wget patterns by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/136
* fix(core): fail closed on missing membershipResolver in approval workflow and preserve tool binding in bridge by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/140
* fix(storage,security-engine,plugins): fix find() missing-field match, FileStore write race, object analyzer input, and plugin unregister cleanup by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/141
* fix(sdk,audit,runtime): validate subject/body in gmail preflight, harden AuditLogger/MemoryAuditStore, and prevent resolution-sync split-brain by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/142
* fix(build,test): strip UTF-8 BOM from JSON configs and fix release gate package cwd by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/143
* fix(runtime): encode Gemini model URL, forward systemPrompt in providers, and fail closed on approval consume errors by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/144
* fix(runtime): aggregate max snapshot risk, guard supervisor transitions, and pass goal to planner in orchestrator by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/146
* fix(runtime): harden policy tool matching, lifecycle guards, and goal task caching by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/147
* fix(runtime): harden delegation TTL, plugin decisions, router sender checks, and governance stage ordering by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/148
* fix(runtime): wire RuntimeContext.monitor to eventBus and fix AgentLoop retry/failure state by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/149
* fix(storage,plugins,sdk): serialize FileStore reads, copy MemoryStore.list, defer plugin registration, and guard SDK JSON.stringify by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/150
* fix(runtime): fix SecurityGuard object whitespace bypass and ApprovalEngine built-in canonicalization by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/151
* fix(runtime,examples): fix CollaborationManager race/mutability, dynamic providerConfigs, Gemini generationConfig, and approvals-console cleanup by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/153
* fix(core): guard invalid contract timestamps/scope, restore recovery execution on HEALTHY/DEGRADED, and guard unknown RBAC roles by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/154
* fix(core): harden billing period NaN check, approval actor validation, workflow registry sync, and usage ledger idempotency by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/155
* test(runtime): assert collaboration completion through getTask by @404Nikhil in https://github.com/aegisora-ai/aegisora/pull/161
* feat(runtime): add persistent approval store by @404Nikhil in https://github.com/aegisora-ai/aegisora/pull/166
* fix(runtime): wire PluginsMiddleware registry, enforce middleware order/ESCALATE, and fail closed on NaN riskScore by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/197
* fix(runtime): enforce token integrity, outcome, and timestamp invariants in usage bridge and Supabase writer by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/196
* fix(runtime): render built-in objects, flag omitted values as truncated, and guard __proto__ in buildApprovalPreview by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/194
* fix(runtime): enforce external tool bridge transport/adapter binding and runtime guards by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/198
* fix(runtime): harden approval requestHash canonicalization by @404Nikhil in https://github.com/aegisora-ai/aegisora/pull/206
* fix(approvals-console): serialize concurrent /api/simulate bindings and reject non-object JSON bodies by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/204
* fix(audit): enforce AuditLogger input validation and deep-clone stored/returned AuditEvents by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/202
* fix(runtime): prune deregistered agents and isolate mutable payloads in AgentNetwork and MessageBus by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/200
* fix(security-engine): normalize whitespace in PromptInjectionAnalyzer and extract text from non-JSON/null-prototype objects by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/192
* fix(storage): isolate AgentRepository and DecisionRepository records on shared StorageAdapter by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/191
* fix(plugins): validate plugin permissions and snapshot plugin identity in PluginLoader by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/190
* feat(sdk): add Google Calendar connector with read-only ALLOW and create ESCALATE (#126) by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/189
* feat(examples): add terminal approval prompt example for ESCALATE decisions (#114) by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/187
* ci: add ESM and CJS import smoke test for all published packages (#115) by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/186
* fix(runtime): prevent agent principal spoofing and blank identities in IdentityAccessStage by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/185
* fix(runtime): bind full ProviderRequest snapshot in ProviderExecutionGateway governance and seals by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/182
* fix(core): accurately classify alternate paths and escalated resource sensitivity in AuthorityDriftEngine by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/181
* fix(core): normalize usage projection windows, prevent separator collisions, and reject conflicting metering duplicates by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/180
* fix(core): isolate AuthorityGraph node keys by workspace and preserve parallel-edge BlastRadius paths by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/179
* fix(core): preserve active review state for explicit versionId in PolicyLifecycleEngine by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/175
* fix(core): select active rolled-back baseline version in PolicySimulator by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/174
* fix(core): enforce approval expiresAt on approved resume/consume and lazy-expire pending reads by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/172
* fix(core): verify membership userId and workspaceId binding in workspace authorization by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/171
* fix(core): validate policy rule effect and fail closed on unknown control effects by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/170
* fix(runtime,sdk): record preflight rejections as BLOCK audit evidence (#127) by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/169
* fix(runtime): validate FileApprovalStore records and prevent approvalId mutation on update by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/167
* test(audit): run and cover the audit package by @404Nikhil in https://github.com/aegisora-ai/aegisora/pull/162
* docs: add troubleshooting page by @emreocell in https://github.com/aegisora-ai/aegisora/pull/129
* Draft: Initial mock structure for Kilobat MCP integration test (#50) by @ozereray in https://github.com/aegisora-ai/aegisora/pull/51
* fix(approvals-console): parse Gmail REST headers/body for gmailConnector and validate maxResults by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/205
* feat(examples): add LangChain.js tool governance example by @hemv-857 in https://github.com/aegisora-ai/aegisora/pull/211
* test(sdk/security-engine): add unit tests for protect, protectTools and prompt-injection analyzer by @wasim-builds in https://github.com/aegisora-ai/aegisora/pull/212
* feat(examples): add Vercel AI SDK tool governance example by @hemv-857 in https://github.com/aegisora-ai/aegisora/pull/213
* docs: add policy cookbook with five rules by @hemv-857 in https://github.com/aegisora-ai/aegisora/pull/215
* test(runtime): add unit tests for DecisionEngine by @Jyotiraditya21-bug in https://github.com/aegisora-ai/aegisora/pull/216
* test(runtime): add unit tests for EventStore by @KhadeerBasha1232 in https://github.com/aegisora-ai/aegisora/pull/217
* test(runtime): add unit tests for SimilarityEngine by @KhadeerBasha1232 in https://github.com/aegisora-ai/aegisora/pull/218
* test(runtime): add unit tests for VectorMemoryStore by @KhadeerBasha1232 in https://github.com/aegisora-ai/aegisora/pull/219
* test(runtime): add unit tests for TaskDecomposer by @KhadeerBasha1232 in https://github.com/aegisora-ai/aegisora/pull/220
* test(runtime): add unit tests for Evaluator by @KhadeerBasha1232 in https://github.com/aegisora-ai/aegisora/pull/221
* feat(examples): add OpenTelemetry decision tracing example by @KhadeerBasha1232 in https://github.com/aegisora-ai/aegisora/pull/222
* docs(security): add threat cookbook with tested runtime decisions by @KhadeerBasha1232 in https://github.com/aegisora-ai/aegisora/pull/223
* fix(runtime): fail closed on policy BLOCK, guard requiresReview, and fix idle stopAgent by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/138
* fix(core): fix agent registry key collision, orchestrator agentId dedupe leak, webhook transitions, provider status reset, and adapter fail-open by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/156
* fix(runtime): harden tool security allowlist/maxRiskScore, contract expiry execution check, and audit metadata precedence by @Hoaiduc195 in https://github.com/aegisora-ai/aegisora/pull/152
* release: Aegisora Sovereign 5.0.0 by @ozereray in https://github.com/aegisora-ai/aegisora/pull/224

## New Contributors
* @Hoaiduc195 made their first contribution in https://github.com/aegisora-ai/aegisora/pull/134
* @404Nikhil made their first contribution in https://github.com/aegisora-ai/aegisora/pull/161
* @emreocell made their first contribution in https://github.com/aegisora-ai/aegisora/pull/129
* @wasim-builds made their first contribution in https://github.com/aegisora-ai/aegisora/pull/212
* @Jyotiraditya21-bug made their first contribution in https://github.com/aegisora-ai/aegisora/pull/216
* @KhadeerBasha1232 made their first contribution in https://github.com/aegisora-ai/aegisora/pull/217

**Full Changelog**: https://github.com/aegisora-ai/aegisora/compare/v4.5.3...v5.0.0

</details>
