# Terminal Approval Example

Minimal single-process example showing how Aegisora handles an `ESCALATE` decision in the terminal without running an HTTP server.

1. Registers a governed `billing.issue_refund` tool in `approvalRequiredTools` via `AegisoraClient` + `protectTools`.
2. Catches `[ENFORCEMENT:ESCALATE]`, reads the pending request from `client.approvals.listPending()`, prints the action preview, and prompts `Approve execution? (y/n): ` via `node:readline`.
3. Resolves the approval as `terminal-operator`:
   - `y` / `yes`: calls `client.approvals.approve(...)`, resumes `tool.execute(input, { approvalId })`, prints the execution result, and prints the audit evidence records.
   - `n` / `no` (or any other input): calls `client.approvals.reject(...)`, verifies resuming with the rejected `approvalId` is blocked (`[ENFORCEMENT:BLOCK]`), and prints the audit evidence records.

## Setup

Build the workspace packages from the repository root:

```bash
pnpm build
```

## Run

Interactive prompt:

```bash
node examples/terminal-approval/run.cjs
```

Non-interactive verification (approve and reject paths):

```bash
printf "y\n" | node examples/terminal-approval/run.cjs
printf "n\n" | node examples/terminal-approval/run.cjs
```
