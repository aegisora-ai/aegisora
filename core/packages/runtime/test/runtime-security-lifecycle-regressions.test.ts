import assert from "node:assert/strict";

import type { AgentRequest } from "@aegisora/core";
import { PolicyEngine } from "@aegisora/policy-engine";

import { AgentRuntime } from "../src/agent/runtime/agent-runtime";
import { PermissionEngine } from "../src/permissions/permission-engine";
import { ExecutionPipeline } from "../src/pipeline/execution-pipeline";

async function testExecutionPipelineFailsClosedOnPolicyBlock(): Promise<void> {
  const pipeline = new ExecutionPipeline();

  const blockEngine = new PolicyEngine([
    {
      name: "deny-delete",
      evaluate: () => ({
        decision: "BLOCK",
        reason: "Explicit policy block",
        riskScore: 95,
      }),
    },
  ]);

  (pipeline as unknown as { policyEngine: PolicyEngine }).policyEngine =
    blockEngine;

  const request: AgentRequest = {
    requestId: "req-block-1",
    agentId: "agent-1",
    action: "tool.execute",
    payload: { input: "harmless low-risk input" },
  };

  const result = await pipeline.execute(request);

  assert.equal(result.status, "DENY");
  assert.equal(result.reason, "Explicit policy block");
  assert.equal(result.riskScore, 95);
}

function testPermissionEngineRequiresReviewDoesNotBypassDeny(): void {
  const permissions = new PermissionEngine();

  const restrictedWithReview = permissions.check({
    agentId: "agent-1",
    tool: "exec",
    action: "tool.execute",
    metadata: { requiresReview: true },
  });
  assert.equal(restrictedWithReview.action, "deny");

  const unknownToolWithReview = permissions.check({
    agentId: "agent-1",
    tool: "unregistered-tool",
    action: "tool.execute",
    metadata: { requiresReview: true },
  });
  assert.equal(unknownToolWithReview.action, "deny");

  const unknownProviderWithReview = permissions.check({
    agentId: "agent-1",
    tool: "provider:unknown",
    action: "provider.generate",
    metadata: { requiresReview: true },
  });
  assert.equal(unknownProviderWithReview.action, "deny");

  const invalidActionWithReview = permissions.check({
    agentId: "agent-1",
    tool: "echo",
    action: "unsupported.action",
    metadata: { requiresReview: true },
  });
  assert.equal(invalidActionWithReview.action, "deny");

  const allowedToolWithReview = permissions.check({
    agentId: "agent-1",
    tool: "echo",
    action: "tool.execute",
    metadata: { requiresReview: true },
  });
  assert.equal(allowedToolWithReview.action, "review");

  const allowedProviderWithReview = permissions.check({
    agentId: "agent-1",
    tool: "provider:openai",
    action: "provider.generate",
    metadata: { requiresReview: true },
  });
  assert.equal(allowedProviderWithReview.action, "review");
}

function testAgentRuntimeStopAgentFromIdle(): void {
  const runtime = new AgentRuntime();
  const agentId = "regression-idle-stop-agent";

  runtime.create(agentId);
  assert.equal(runtime.getAgent(agentId)?.status, "idle");

  const stopResult = runtime.stopAgent(agentId);
  assert.equal(stopResult.agentId, agentId);
  assert.equal(stopResult.status, "STOPPED");
  assert.equal(runtime.getAgent(agentId)?.status, "stopped");

  assert.throws(
    () => runtime.stopAgent(agentId),
    /Cannot stop agent from terminal state: stopped/,
  );
}

async function main(): Promise<void> {
  await testExecutionPipelineFailsClosedOnPolicyBlock();
  testPermissionEngineRequiresReviewDoesNotBypassDeny();
  testAgentRuntimeStopAgentFromIdle();
  console.log("PASSED: runtime-security-lifecycle-regressions.test.ts");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
