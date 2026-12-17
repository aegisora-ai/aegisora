import assert from "node:assert/strict";
import test from "node:test";

import { Agent } from "../src/agent/core/agent";
import { AgentRuntime } from "../src/agent/runtime/agent-runtime";
import { AgentRegistry } from "../src/agents";
import { PermissionEngine } from "../src/permissions";
import { ToolRegistry } from "../src/tools";

test("PermissionEngine preserves case when checking registered mixed-case tools", () => {
  const registry = new ToolRegistry();
  registry.register({
    name: "crm.lookupCustomer",
    description: "Look up a customer record.",
    async execute(input) {
      return input;
    },
  });

  const engine = new PermissionEngine(registry);

  const allowed = engine.check({
    agentId: "agent-1",
    tool: "crm.lookupCustomer",
    action: "tool.execute",
  });
  assert.equal(allowed.action, "allow");

  const wrongCase = engine.check({
    agentId: "agent-1",
    tool: "crm.lookupcustomer",
    action: "tool.execute",
  });
  assert.equal(wrongCase.action, "deny");
});

test("PermissionEngine still denies restricted tools regardless of casing", () => {
  const registry = new ToolRegistry();
  const engine = new PermissionEngine(registry);

  for (const name of ["SHELL", "PowerShell", "Exec"]) {
    const result = engine.check({
      agentId: "agent-1",
      tool: name,
      action: "tool.execute",
    });
    assert.equal(result.action, "deny");
  }
});

test("PermissionEngine preserves case when checking registered mixed-case agent IDs", () => {
  const agents = new AgentRegistry();
  agents.register(new Agent({ id: "SupportAgent", name: "SupportAgent" }));

  const engine = new PermissionEngine(undefined, agents);

  assert.equal(
    engine.check({
      agentId: "SupportAgent",
      tool: "agent:SupportAgent",
      action: "agent.run",
    }).action,
    "allow",
  );

  assert.equal(
    engine.check({
      agentId: "SupportAgent",
      tool: "AGENT:SupportAgent",
      action: "agent.run",
    }).action,
    "allow",
  );

  assert.equal(
    engine.check({
      agentId: "SupportAgent",
      tool: "agent:supportagent",
      action: "agent.run",
    }).action,
    "deny",
  );
});

test("AgentRuntime executes mixed-case registered tools and mixed-case protected agents", async () => {
  const runtime = new AgentRuntime();
  runtime.create("SupportAgent");
  runtime.registerTool({
    name: "crm.lookupCustomer",
    description: "Look up a customer record.",
    async execute(input) {
      return { found: input };
    },
  });

  const toolResult = await runtime.executeRegisteredTool(
    "SupportAgent",
    "crm.lookupCustomer",
    { id: "cust-1" },
  );
  assert.deepEqual(toolResult, { found: { id: "cust-1" } });

  const agentResult = await runtime.runProtectedAgent(
    "SupportAgent",
    "hello",
    async (value) => `ok:${value}`,
  );
  assert.equal(agentResult.decision, "ALLOW");
  assert.equal(agentResult.output, "ok:hello");
});
