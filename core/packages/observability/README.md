# @aegisora/observability

Trace a request as it moves through validation and execution. `EventLogger` collects runtime, security and policy events in memory so you can inspect the sequence for a particular request.

## Install

```sh
npm install @aegisora/observability
```

## Follow one request

Save as `example.mjs` and run `node example.mjs`.

```js
import { EventLogger } from "@aegisora/observability";

const logger = new EventLogger();
const requestId = "req-42";
logger.log({
  id: "event-1",
  type: "REQUEST_RECEIVED",
  requestId,
  agentId: "support",
  timestamp: new Date(),
});

const events = logger.getEvents().filter(event => event.requestId === requestId);
console.log(events[0].type); // REQUEST_RECEIVED
logger.clear();
```

Reuse the request ID across events and give each event its own ID. Call `clear()` after exporting a batch because it removes events for every request in this logger.

See the [architecture guide](https://github.com/aegisora-ai/aegisora/blob/main/docs/ARCHITECTURE.md) for the full request flow.
