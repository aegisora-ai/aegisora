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

Full list of changes: [CHANGELOG.md](https://github.com/aegisora-ai/aegisora/blob/v5.0.0/CHANGELOG.md). Included pull requests: #138, #156, #152, #224.
