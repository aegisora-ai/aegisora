# AGENTS.md

Guidance for AI coding agents working in this repository.

## Commands

    pnpm install --frozen-lockfile
    pnpm build
    pnpm typecheck
    pnpm test
    pnpm verify      # build + typecheck + test
    pnpm demo        # must print DEMO_RESULT=PASS

Python client: `pip install -e "sdk/python[dev]"` then `pytest sdk/python`.

## Rules

- Keep decisions fail closed: if a decision cannot be obtained, the tool must not run.
- Do not claim performance or security properties that are not measured or tested. Say what is not covered.
- One concern per pull request. Use Conventional Commit titles, for example `fix(runtime): reject empty tool name`.
- Add or update tests for behavior changes. Run `pnpm verify` and `pnpm demo` before opening a PR.
- Never commit secrets or tokens. Security problems go through SECURITY.md, not public issues.
- Do not edit generated files, lockfiles by hand, or pinned workflow action SHAs without a reason stated in the PR.

See CONTRIBUTING.md for the full process.