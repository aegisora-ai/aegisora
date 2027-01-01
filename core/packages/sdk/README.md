# @aegisora/sdk

The Aegisora SDK wraps an agent's tools so the runtime can check each call against a task contract before the handler runs. Use `protectTools` to limit which tools an agent can call, require approval for selected actions, and record execution evidence.

## Install

```sh
npm install @aegisora/sdk
```

## Protect a customer lookup

Save this example as `lookup.mjs` and run `node lookup.mjs`. The lookup uses local data and needs no API key.

```js
import { AegisoraClient } from "@aegisora/sdk";

const client = new AegisoraClient();
const agentId = "support";
client.agent({ name: agentId });

const [lookup] = client.protectTools({
  agentId,
  contract: {
    contractId: "ticket-42",
    agentId,
    allowedTools: ["crm.lookup"],
  },
  tools: [{
    name: "crm.lookup",
    description: "Look up a customer by ID.",
    execute({ customerId }) {
      return customerId === "c42" ? "Ada" : "Unknown customer";
    },
  }],
});

lookup.execute({ customerId: "c42" }).then(console.log); // Ada
```

For CommonJS, save the same example as `lookup.cjs` and replace the import with this line.

```js
const { AegisoraClient } = require("@aegisora/sdk");
```

Pass the returned wrapper to your agent. Calling the original handler directly skips the runtime checks.

To try the approval path, add `approvalRequiredTools: ["crm.lookup"]` to the contract. The call now rejects with `ENFORCEMENT:ESCALATE` before the lookup runs. Handle that rejection in your application and request approval.

To ask for approval only for some inputs, add a `requiresApproval` check to the tool. Small refunds run, and large ones reject with `ENFORCEMENT:ESCALATE` until a human approves.

```js
{
  name: "payments.refund",
  description: "Refund a payment.",
  preflight(input) {
    if (!Number.isFinite(input?.amount) || input.amount <= 0) {
      throw new Error("amount must be a positive number");
    }
  },
  requiresApproval: (input) => input.amount > 1000,
  async execute(input) { /* ... */ },
}
```

The check can only add an approval, never remove one required by `approvalRequiredTools`. If it throws or returns anything but `true` or `false`, the call is blocked. Each call is checked on its own, so several small refunds are not added up.

See the [quick start](https://github.com/aegisora-ai/aegisora/blob/main/docs/quick-start.md) and [runnable examples](https://github.com/aegisora-ai/aegisora/tree/main/examples).
