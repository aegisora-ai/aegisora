# Policy cookbook

Five ready-to-copy rules for `@aegisora/policy-engine`. Each rule is a `PolicyRule`: `evaluate` returns a decision to stop evaluation, or `null` to let the next rule decide. If every rule returns `null`, the engine returns `ALLOW` with risk score `0`.

The examples assume tool calls reach the engine as:

```ts
{ agentId, action: "tool.execute", input: { tool, args } }
```

## Setup

```ts
import {
  PolicyEngine,
  type PolicyContext,
  type PolicyRule,
} from "@aegisora/policy-engine";

function toolCall(context: PolicyContext) {
  if (context.action !== "tool.execute") return null;
  if (typeof context.input !== "object" || context.input === null) return null;

  const input = context.input as { tool?: unknown; args?: unknown };
  if (typeof input.tool !== "string") return null;
  if (typeof input.args !== "object" || input.args === null) return null;

  return { tool: input.tool, args: input.args as Record<string, unknown> };
}
```

## 1. Block destructive shell commands

```ts
const blockDestructiveShell: PolicyRule = {
  name: "block-destructive-shell",
  evaluate(context) {
    const call = toolCall(context);
    if (call?.tool !== "shell.exec") return null;

    const command = String(call.args.command ?? "");
    if (/\brm\s+-rf\b|\bmkfs\b|\bdd\s+if=|\bshutdown\b|\breboot\b/.test(command)) {
      return {
        decision: "BLOCK",
        reason: "Destructive shell command",
        riskScore: 95,
      };
    }

    return null;
  },
};
```

`rm -rf /` → `BLOCK` (risk 95). `git status` → `null`, so the next rule decides.

## 2. Block requests to unknown domains

```ts
const ALLOWED_DOMAINS = ["api.stripe.com", "api.github.com", "api.aegisora.org"];

const blockUnknownDomains: PolicyRule = {
  name: "block-unknown-domains",
  evaluate(context) {
    const call = toolCall(context);
    if (call?.tool !== "http.request") return null;

    let hostname: string;
    try {
      hostname = new URL(String(call.args.url)).hostname;
    } catch {
      return { decision: "BLOCK", reason: "Malformed request URL", riskScore: 60 };
    }

    const known = ALLOWED_DOMAINS.some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    );
    if (!known) {
      return { decision: "BLOCK", reason: `Unknown domain: ${hostname}`, riskScore: 80 };
    }

    return null;
  },
};
```

`https://exfil.example/collect` → `BLOCK` (risk 80). `https://api.github.com/repos` → `null`.

## 3. Escalate payments above a threshold

```ts
const escalateLargePayments: PolicyRule = {
  name: "escalate-large-payments",
  evaluate(context) {
    const call = toolCall(context);
    if (call?.tool !== "payments.charge") return null;

    const amount = Number(call.args.amount);
    if (Number.isFinite(amount) && amount > 1000) {
      return {
        decision: "ESCALATE",
        reason: `Payment above threshold: ${amount}`,
        riskScore: 70,
      };
    }

    return null;
  },
};
```

`{ amount: 2500 }` → `ESCALATE` (risk 70). `{ amount: 49 }` → `null`.

## 4. Block PII in outgoing messages

```ts
const PII_PATTERNS = [
  /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/, // email
  /\b\d{3}-\d{2}-\d{4}\b/, // US SSN
  /\b(?:\d[ -]?){13,16}\b/, // payment card
];

const blockPiiOutbound: PolicyRule = {
  name: "block-pii-outbound",
  evaluate(context) {
    const call = toolCall(context);
    if (call?.tool !== "messages.send") return null;

    const text = String(call.args.text ?? "");
    if (PII_PATTERNS.some((pattern) => pattern.test(text))) {
      return {
        decision: "BLOCK",
        reason: "Outgoing message contains PII",
        riskScore: 90,
      };
    }

    return null;
  },
};
```

`"Send the invoice to jane.doe@example.com"` → `BLOCK` (risk 90). `"Send the invoice to the billing team"` → `null`.

## 5. Escalate writes to a production database

```ts
const escalateProductionWrites: PolicyRule = {
  name: "escalate-production-writes",
  evaluate(context) {
    const call = toolCall(context);
    if (call?.tool !== "database.query") return null;

    const database = String(call.args.database ?? "");
    const operation = String(call.args.operation ?? "");
    if (/^prod/i.test(database) && /^(insert|update|delete|write)$/i.test(operation)) {
      return {
        decision: "ESCALATE",
        reason: `Write to production database: ${database}`,
        riskScore: 75,
      };
    }

    return null;
  },
};
```

`{ database: "prod-orders", operation: "update" }` → `ESCALATE` (risk 75). `{ database: "staging-orders", operation: "update" }` → `null`.

## Putting it together

Rules run in order and the first non-null result wins, so put the strictest rules first.

```ts
const engine = new PolicyEngine([
  blockDestructiveShell,
  blockUnknownDomains,
  escalateLargePayments,
  blockPiiOutbound,
  escalateProductionWrites,
]);

const result = await engine.evaluate({
  agentId: "support-agent",
  action: "tool.execute",
  input: { tool: "shell.exec", args: { command: "rm -rf /" } },
});

console.log(result);
// { decision: "BLOCK", reason: "Destructive shell command", riskScore: 95 }
```

## Expected results

| Rule | Input | Decision |
|---|---|---|
| 1 | `shell.exec` `rm -rf /` | `BLOCK` |
| 2 | `http.request` `https://exfil.example/collect` | `BLOCK` |
| 3 | `payments.charge` `amount: 2500` | `ESCALATE` |
| 4 | `messages.send` with `jane.doe@example.com` | `BLOCK` |
| 5 | `database.query` `prod-orders` `update` | `ESCALATE` |
| — | `shell.exec` `git status` | `ALLOW` (no rule matches) |

## Enterprise policy documents (`@aegisora/core`)

`PolicySimulator` and `ControlPolicyResolver` evaluate the `PolicyDocument` rules stored by a `PolicyRegistry`. A rule applies to a `ControlRequest` only when both hold:

- Its `action` equals the request `action` or is `"*"`.
- Every entry in `conditions` equals the same-named top-level field on the request (deep strict equality). An empty `conditions` object matches every request. A condition naming a field the request does not have never matches.

When multiple rules apply, the highest `priority` number wins. Rules with equal priority keep the first rule in array order. If no rule applies, `defaultEffect` is used.

```ts
const rule = {
  id: "block-production-report",
  effect: "block",
  action: "report.read",
  conditions: { environment: "production" },
  priority: 100,
};
```
