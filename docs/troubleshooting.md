# Troubleshooting

The three problems new users hit first, and how to read what the runtime tells you.

## `ERR_PACKAGE_PATH_NOT_EXPORTED` when importing an ESM package

Symptom: your build or test fails on an import of a subpath that is not listed in the package's
`exports` field, for example:

```
Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './package.json' is not defined by "exports"
```

This was fixed in **4.5.1**. Upgrade and retry:

```sh
pnpm add -w @aegisora/core@^4.5.1
pnpm install
```

If you are still on an earlier version, the workaround is to import the entry point the package
does export rather than reaching into a subpath. Pinning to `4.5.1` or later is the supported fix;
the error means the resolver found a package whose `exports` map predates the fix.

## What ALLOW, BLOCK and ESCALATE mean

Every governed action resolves to one of three decisions (`DecisionStatus` in
`@aegisora/core`):

| Decision | Meaning | What happens next |
| --- | --- | --- |
| `ALLOW` | The policy permits the action as requested. | The action is executed and the decision is recorded. |
| `BLOCK` | The policy forbids the action. | Execution does not happen. A reason and a risk score are recorded. |
| `ESCALATE` | The policy cannot decide on its own and requires a human. | Execution waits for review; the request is not treated as approved. |

The decision carries `status`, `reason`, `riskScore` and optional `signals`, so a `BLOCK` always
says *why* it happened rather than only that it did.

### Why an action was blocked

The runtime fails closed: when it cannot establish that an action is permitted, it does not run it.
The most common causes are:

- **No matching policy.** Nothing granted the action, so nothing allows it. A missing rule is not
  an implicit `ALLOW`.
- **Identity or authority did not resolve.** The agent or tool identity could not be tied to the
  authority the action needs.
- **The tool is not in the governed set.** Unknown tools are refused rather than trusted.
- **Risk above the threshold.** The policy returned a `riskScore` above the level at which the
  action may proceed unattended; an action that needs a person is `ESCALATE`, not `ALLOW`.
- **Evidence could not be written.** If the decision cannot be recorded, the action does not run:
  an unrecorded execution is indistinguishable from an unaudited one.

If you expected `ALLOW` and got `BLOCK`, read `reason` first, then check that the policy you think
applies is actually loaded.

## How to read an evidence record

An `EvidenceRecord` is the audit trail of one governed action. The fields that matter when you are
debugging:

- `evidenceId` — the record's own identity.
- `traceId` — ties together every step of the same runtime flow, so you can follow one request
  across agents and tools.
- `decisionId` — the governance decision this record is evidence for.
- `executionId` — the execution the decision governed.
- `agentId`, `resourceType`, `toolId` / `tool` — who acted, on what kind of resource, with which
  tool.
- `action` — what was requested, in the caller's own words.
- `finalDecision` — `ALLOW`, `BLOCK` or `ESCALATE`.
- `enforcementStatus` — what was actually enforced, which is separate from the decision: a decision
  is a judgement, enforcement is the act.
- `executionOutcome` — what happened when the action ran, present only when it ran.
- `reason`, `riskScore`, `threats` — why the decision came out the way it did, and any threats the
  policy associated with it.
- `status` — `recorded` when the record exists, `verified` once it has been checked.

To follow one incident: read `traceId` across records, confirm `finalDecision` against
`enforcementStatus`, and check that `executionOutcome` is absent for anything `BLOCK`ed or waiting
on `ESCALATE`. If a record shows `ALLOW` with no `executionOutcome`, the action was permitted but
never ran — look at the caller, not at the policy.

## Still stuck?

Open a GitHub Discussion with the `traceId` and the `reason` from the record. Both are safe to
share: neither contains your prompts or your data.
