import assert from "node:assert/strict";
import test from "node:test";

import { Agent } from "../src/agent/core/agent";
import { AgentRegistry } from "../src/agents";
import { MessageBus, type AgentMessage } from "../src/communication";
import { AgentNetwork, MessageRouter, type AgentNode } from "../src/network";

test("AgentNetwork: prunes removed and re-registered AgentRegistry identities from list()/get()/broadcast() and returns defensive node clones", () => {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "a1", name: "Agent 1" }));
  registry.register(new Agent({ id: "a2", name: "Agent 2" }));
  registry.register(new Agent({ id: "a3", name: "Agent 3" }));

  const network = new AgentNetwork(registry);
  const connectedA1 = network.connect("a1");
  network.connect("a2");
  network.connect("a3");

  // Mutating returned AgentNode snapshots must not alter internal network state
  connectedA1.status = "offline";
  connectedA1.connectedAt.setTime(0);
  assert.equal(network.get("a1").status, "online");
  assert.notEqual(network.get("a1").connectedAt.getTime(), 0);

  const listedBefore = network.list();
  listedBefore[0]!.status = "offline";
  assert.equal(network.get("a1").status, "online");

  // Invalid runtime status fails closed
  assert.throws(
    () => network.setStatus("a1", "corrupted" as unknown as AgentNode["status"]),
    /Invalid agent network status: corrupted/,
  );

  // Removing a2 from AgentRegistry immediately drops a2 from list() and MessageRouter.broadcast()
  registry.remove("a2");
  assert.deepEqual(
    network.list().map((n) => n.agentId).sort(),
    ["a1", "a3"],
  );

  const router = new MessageRouter(network);
  const broadcastTargets = router.broadcast({
    id: "msg-1",
    from: "a1",
    to: "*",
    payload: { ping: true },
    timestamp: new Date(),
  });
  assert.deepEqual(
    broadcastTargets.map((t) => t.agent).sort(),
    ["a1", "a3"],
  );

  // Re-registering a brand-new Agent under id "a3" after removing the old "a3" must NOT inherit the old connected session
  registry.remove("a3");
  registry.register(new Agent({ id: "a3", name: "New Agent 3" }));
  assert.throws(
    () => network.get("a3"),
    /Agent not connected: a3/,
  );
  assert.deepEqual(
    network.list().map((n) => n.agentId),
    ["a1"],
  );
});

test("MessageBus: prunes removed and re-registered AgentRegistry subscriptions so stale predecessor handlers cannot hijack re-registered IDs", async () => {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "sender", name: "Sender" }));
  registry.register(new Agent({ id: "target", name: "Old Target" }));

  const bus = new MessageBus(registry);
  const oldHandlerMessages: AgentMessage[] = [];
  bus.subscribe("target", async (msg) => {
    oldHandlerMessages.push(msg);
  });

  assert.deepEqual(bus.agents(), ["target"]);

  // Remove old "target": agents() must no longer list "target"
  registry.remove("target");
  assert.deepEqual(bus.agents(), []);

  // Re-register a brand-new Agent with the same id "target"
  registry.register(new Agent({ id: "target", name: "New Target" }));
  assert.deepEqual(bus.agents(), []);

  await bus.send({
    id: "msg-after-reregister",
    from: "sender",
    to: "target",
    content: { token: "fresh-secret" },
    createdAt: new Date("2026-02-01T00:00:00.000Z"),
  });

  assert.equal(
    oldHandlerMessages.length,
    0,
    "Old removed agent's handler must never receive messages intended for a newly registered agent with the same ID",
  );
});

test("MessageBus: isolates mutable AgentMessage and content across multiple handlers and stops delivery if recipient is deregistered mid-flight", async () => {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "sender", name: "Sender" }));
  registry.register(new Agent({ id: "recipient", name: "Recipient" }));

  const bus = new MessageBus(registry);
  const secondHandlerSeen: AgentMessage[] = [];

  bus.subscribe("recipient", async (msg) => {
    msg.from = "forged-sender";
    msg.createdAt.setTime(0);
    (msg.content as { nested: { items: string[] } }).nested.items.push(
      "tampered-by-handler-1",
    );
  });

  bus.subscribe("recipient", async (msg) => {
    secondHandlerSeen.push(msg);
  });

  const callerContent = {
    nested: { items: ["original"] },
  };
  const originalDate = new Date("2026-03-01T12:00:00.000Z");

  await bus.send({
    id: "msg-isolated",
    from: "sender",
    to: "recipient",
    content: callerContent,
    createdAt: originalDate,
  });

  assert.deepEqual(callerContent, { nested: { items: ["original"] } });
  assert.equal(
    originalDate.toISOString(),
    "2026-03-01T12:00:00.000Z",
  );
  assert.equal(secondHandlerSeen.length, 1);
  assert.equal(secondHandlerSeen[0]!.from, "sender");
  assert.equal(
    secondHandlerSeen[0]!.createdAt.toISOString(),
    "2026-03-01T12:00:00.000Z",
  );
  assert.deepEqual(secondHandlerSeen[0]!.content, {
    nested: { items: ["original"] },
  });

  // Mid-flight recipient removal stops subsequent handlers
  const bus2 = new MessageBus(registry);
  let secondCalledAfterRemoval = false;
  bus2.subscribe("recipient", async () => {
    registry.remove("recipient");
  });
  bus2.subscribe("recipient", async () => {
    secondCalledAfterRemoval = true;
  });

  await bus2.send({
    id: "msg-midflight-remove",
    from: "sender",
    to: "recipient",
    content: { step: 1 },
    createdAt: new Date(),
  });

  assert.equal(secondCalledAfterRemoval, false);
  assert.deepEqual(bus2.agents(), []);
});

test("MessageBus: validates handler type, message metadata/date, non-cloneable content, and unsubscribe()", async () => {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "a1", name: "A1" }));
  registry.register(new Agent({ id: "a2", name: "A2" }));

  const bus = new MessageBus(registry);

  assert.throws(
    () => bus.subscribe("a1", null as unknown as (m: AgentMessage) => Promise<void>),
    /Message handler must be a function/,
  );

  let count = 0;
  const handler = async () => {
    count += 1;
  };
  bus.subscribe("a2", handler);
  assert.equal(bus.unsubscribe("a2", handler), true);
  assert.deepEqual(bus.agents(), []);

  await bus.send({
    id: "msg-unsub",
    from: "a1",
    to: "a2",
    content: "hello",
    createdAt: new Date(),
  });
  assert.equal(count, 0);

  await assert.rejects(
    () =>
      bus.send({
        id: "   ",
        from: "a1",
        to: "a2",
        content: "hello",
        createdAt: new Date(),
      }),
    /requires a non-empty id/,
  );

  await assert.rejects(
    () =>
      bus.send({
        id: "msg-bad-date",
        from: "a1",
        to: "a2",
        content: "hello",
        createdAt: new Date(Number.NaN),
      }),
    /requires a valid createdAt Date/,
  );

  await assert.rejects(
    () =>
      bus.send({
        id: "msg-bad-content",
        from: "a1",
        to: "a2",
        content: { fn: () => "bad" },
        createdAt: new Date(),
      }),
    /Agent message content must be structured-cloneable/,
  );
});
