# @aegisora/policy-engine

Evaluate an agent action before dispatching it to a tool. `PolicyEngine` checks synchronous rules in order and returns the first decision, reason and risk score. The caller is responsible for enforcing the result.

## Install

```sh
npm install @aegisora/policy-engine
```

## Flag outgoing mail for review

Save as `example.mjs` and run `node example.mjs`.

```js
import { PolicyEngine } from "@aegisora/policy-engine";

const policy = new PolicyEngine([{
  name: "review-outgoing-mail",
  evaluate({ action }) {
    if (action !== "mail.send") return null;
    return {
      decision: "ESCALATE",
      reason: "Outgoing mail needs approval",
      riskScore: 65,
    };
  },
}]);

const result = await policy.evaluate({ agentId: "support", action: "mail.send" });
console.log(result.decision); // ESCALATE
```

Return `null` to continue to the next rule. An explicit `ALLOW` ends evaluation immediately. If every rule returns `null`, the engine defaults to `ALLOW` with a risk score of 0.

See the [architecture guide](https://github.com/aegisora-ai/aegisora/blob/main/docs/ARCHITECTURE.md) for the full request flow.
