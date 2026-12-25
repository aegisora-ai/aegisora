import assert from "node:assert/strict";
import test from "node:test";

import { AgentManager } from "../src/agent/manager/agent-manager";

test("AgentManager rejects a duplicate ID without replacing the existing agent", () => {
  const manager = new AgentManager();
  const original = manager.create({ id: "agent-1", name: "original" });

  assert.throws(
    () => manager.create({ id: "agent-1", name: "replacement" }),
    /Agent identity already managed: agent-1/,
  );
  assert.equal(manager.count(), 1);
  assert.equal(manager.get("agent-1"), original);
  assert.deepEqual(manager.list(), [original]);
});
