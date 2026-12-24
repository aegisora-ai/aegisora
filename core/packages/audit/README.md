# @aegisora/audit

Record the outcome of a governance check with `AuditLogger`. Once a decision is available, the logger stores the agent, action, decision and risk score alongside a generated ID and timestamp.

## Install

```sh
npm install @aegisora/audit
```

## Record a decision

Save as `example.mjs` and run `node example.mjs`.

```js
import { AuditLogger } from "@aegisora/audit";

const audit = new AuditLogger();
await audit.record({
  agentId: "support",
  action: "mail.send",
  decision: "ESCALATE",
  riskScore: 65,
});

const [event] = await audit.getEvents();
console.log(event.action, event.decision); // mail.send ESCALATE
```

Use a finite risk score from 0 to 100. The default store keeps events in memory for the lifetime of the logger. Export any records you need to retain across restarts, or pass your own store.

## Use your own store

A store needs a `save` and a `list` method. In TypeScript, use the `AuditStore` type.

```ts
import { AuditLogger, type AuditEvent, type AuditStore } from "@aegisora/audit";

const events: AuditEvent[] = []; // replace with your database or file

const store: AuditStore = {
  save: async (event) => {
    events.push(event);
  },
  list: async () => events,
};

const audit = new AuditLogger(store);
```

See the [architecture guide](https://github.com/aegisora-ai/aegisora/blob/main/docs/ARCHITECTURE.md) for the full request flow.
