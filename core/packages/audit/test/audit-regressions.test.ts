import assert from "node:assert/strict";

import { AuditLogger } from "../src";
import { MemoryAuditStore } from "../src/storage/memory-store";

async function main(): Promise<void> {
  const store = new MemoryAuditStore();
  const logger = new AuditLogger(store);

  const forgedInput = {
    id: "forged-id",
    timestamp: new Date(0),
    agentId: "agent-1",
    action: "tool.execute",
    decision: "ALLOW" as const,
    riskScore: 10,
  };

  const recorded = await logger.record(forgedInput);
  assert.notEqual(recorded.id, "forged-id");
  assert.notEqual(recorded.timestamp.getTime(), 0);

  const listed = await logger.getEvents();
  assert.equal(listed.length, 1);

  // Mutating the returned array must not mutate internal store state.
  listed.length = 0;
  assert.equal((await logger.getEvents()).length, 1);

  console.log("PASSED: audit-regressions.test.ts");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
