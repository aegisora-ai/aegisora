# Aegisora Sovereign 5.0.0

An agent proposes. Aegisora decides.

## Added

- Opt-in canonical control plane with intent fingerprinting and decision precedence checks.
- Enterprise evidence lifecycle with immutable revisions.

## Breaking changes

- Custom enterprise evidence writers must implement `finalize()`.
- Tools missing from the workspace allowlist are now blocked instead of escalated.
- Evidence `resource` is taken from the tool name.

## Security

- Fail-closed fixes for policy BLOCK, control plane results, expired task contracts and invalid risk thresholds.
- Updated zod to address GHSA-mrhx-c7xc-m3w5.

## Known limitations

- The canonical control plane is not active unless configured.
- Test results are produced by the maintainers and have not been independently verified.

## Verify

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
```
