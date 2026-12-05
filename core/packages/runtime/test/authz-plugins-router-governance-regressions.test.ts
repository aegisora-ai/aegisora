import assert from "node:assert/strict";
import { DelegationAuthority } from "../src/authorization/delegation-authority";
import { PluginsMiddleware } from "../src/middleware/plugins";
import { PluginRegistry } from "@aegisora/plugins";
import { AgentRegistry } from "../src/agents";
import { Agent } from "../src/agent/core/agent";
import { AgentNetwork } from "../src/network/agent-network";
import { MessageRouter } from "../src/network/router/message-router";
import { GovernanceEngine, createExecutionIntent } from "../src/governance";
import type { GovernanceStage } from "../src/governance/types";

function runDelegationAuthorityTests() {
  const authority = new DelegationAuthority();
  const isRegistered = () => true;

  assert.throws(
    () =>
      authority.issue(
        "parent-1",
        "child-1",
        { actions: ["tool.execute"] },
        1e20,
        isRegistered,
      ),
    /exceeds valid timestamp range/,
  );

  // Even if an Invalid Date capability existed, consume() must reject it as expired.
  const cap = authority.issue(
    "parent-1",
    "child-1",
    { actions: ["tool.execute"] },
    60_000,
    isRegistered,
  );
  (cap as { expiresAt: Date }).expiresAt = new Date(Number.NaN);
  assert.throws(
    () => authority.consume(cap.id, "parent-1", "child-1", "tool.execute"),
    /expired/,
  );
}

async function runPluginsMiddlewareTests() {
  const registry = new PluginRegistry();
  registry.register({
    name: "malformed-plugin",
    version: "1.0.0",
    type: "SECURITY",
    analyze: async () =>
      ({
        decision: "block" as unknown as "BLOCK",
        riskScore: 10,
        reason: "lowercase decision",
      }),
  });

  const middleware = new PluginsMiddleware(registry);
  const context = await middleware.execute({
    requestId: "req-1",
    request: { tool: "echo" },
    metadata: {},
    signals: [],
    riskScore: Number.NaN,
    blocked: false,
  });

  assert.equal(context.blocked, true);
  assert.equal(context.riskScore, 100);
  assert.ok(context.signals.includes("PLUGIN_GOVERNANCE_BLOCKED"));
}

function runMessageRouterTests() {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "a1", name: "agent-1" }));
  registry.register(new Agent({ id: "a2", name: "agent-2" }));
  registry.register(new Agent({ id: "a3", name: "agent-3" }));

  const network = new AgentNetwork(registry);
  network.connect("a1");
  network.connect("a2");
  network.connect("a3");
  network.setStatus("a3", "offline");

  const router = new MessageRouter(network);

  // Unregistered/offline sender must fail in route() and broadcast().
  assert.throws(
    () =>
      router.route({
        id: "m1",
        from: "unknown",
        to: "a2",
        payload: {},
        timestamp: new Date(),
      }),
    /Unknown or unregistered agent/,
  );

  assert.throws(
    () =>
      router.broadcast({
        id: "m2",
        from: "a3",
        to: "*",
        payload: {},
        timestamp: new Date(),
      }),
    /Agent offline: a3/,
  );

  // broadcast() must skip offline agents.
  const delivered = router.broadcast({
    id: "m3",
    from: "a1",
    to: "*",
    payload: {},
    timestamp: new Date(),
  });
  assert.deepEqual(
    delivered.map((d) => d.agent).sort(),
    ["a1", "a2"],
  );
}

async function runGovernanceEngineTests() {
  const executed: string[] = [];
  const makeStage = (
    id: string,
    order: number,
    riskScore?: number,
  ): GovernanceStage => ({
    id,
    order,
    evaluate: async () => {
      executed.push(id);
      return {
        decision: "ALLOW",
        reason: "ok",
        riskScore,
      };
    },
  });

  const engine = new GovernanceEngine([
    makeStage("late", 20, Number.NaN),
    makeStage("early", 10, 5),
  ]);

  const intent = createExecutionIntent({
    agentId: "agent-1",
    actor: { type: "agent", id: "agent-1" },
    target: { type: "tool", name: "echo" },
    action: "tool.execute",
    input: {},
  });

  const decision = await engine.evaluate(intent, {
    agentId: "agent-1",
    metadata: {},
  });

  assert.deepEqual(executed, ["early", "late"]);
  assert.equal(decision.riskScore, 100);
  assert.equal(decision.riskLevel, "CRITICAL");
}

async function main() {
  runDelegationAuthorityTests();
  await runPluginsMiddlewareTests();
  runMessageRouterTests();
  await runGovernanceEngineTests();
  console.log("authz-plugins-router-governance-regressions.test.ts passed");
}

main();
