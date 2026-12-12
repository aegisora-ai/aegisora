import assert from "node:assert/strict";
import test from "node:test";

import {
  GovernanceEngine,
  createExecutionIntent,
} from "../src/governance";
import type {
  ExecutionActor,
  ExecutionActorType,
  ExecutionIntent,
  GovernanceContext,
} from "../src/governance";
import { IdentityAccessStage } from "../src/governance/pipeline";
import {
  PermissionEngine,
  type PermissionRequest,
  type PermissionResult,
} from "../src/permissions";

function makeContext(intent: ExecutionIntent): GovernanceContext {
  return {
    intent,
    requestId: intent.id,
    startedAt: new Date(),
    metadata: {},
  };
}

function makeIntent(
  overrides: Partial<Omit<ExecutionIntent, "id" | "createdAt">> = {},
): ExecutionIntent {
  return createExecutionIntent({
    agentId: "trusted-agent",
    actor: {
      type: "agent",
      id: "trusted-agent",
    },
    target: {
      type: "tool",
      name: "echo",
    },
    action: "tool.execute",
    input: { message: "hello" },
    metadata: {},
    ...overrides,
  });
}

class SpyPermissionEngine extends PermissionEngine {
  public readonly calls: PermissionRequest[] = [];

  override check(request: PermissionRequest): PermissionResult {
    this.calls.push(request);
    return super.check(request);
  }
}

test("IdentityAccessStage blocks agent principal spoofing without checking permissions or certifying identity", async () => {
  const spyPermissions = new SpyPermissionEngine();
  const stage = new IdentityAccessStage(spyPermissions);

  const spoofedIntent = makeIntent({
    agentId: "trusted-agent",
    actor: {
      type: "agent",
      id: "untrusted-agent",
    },
  });

  const result = await stage.evaluate(
    spoofedIntent,
    makeContext(spoofedIntent),
  );

  assert.equal(result.decision, "BLOCK");
  assert.equal(result.riskScore, 100);
  assert.equal(
    result.reason,
    "Agent actor identity does not match execution intent agentId",
  );
  assert.notEqual(result.metadata?.identityVerified, true);
  assert.equal(spyPermissions.calls.length, 0);
});

test("IdentityAccessStage blocks whitespace-padded agent mismatches and padded/case-variant agent actor types", async () => {
  const stage = new IdentityAccessStage();

  const cases: Array<{
    agentId: string;
    actor: ExecutionActor;
  }> = [
    {
      agentId: "trusted-agent",
      actor: { type: "agent", id: " trusted-agent " },
    },
    {
      agentId: " trusted-agent ",
      actor: { type: "agent", id: "trusted-agent" },
    },
    {
      agentId: "trusted-agent",
      actor: {
        type: " agent " as unknown as ExecutionActorType,
        id: "untrusted-agent",
      },
    },
    {
      agentId: "trusted-agent",
      actor: {
        type: "AGENT" as unknown as ExecutionActorType,
        id: "untrusted-agent",
      },
    },
  ];

  for (const testCase of cases) {
    const intent = makeIntent(testCase);
    const result = await stage.evaluate(intent, makeContext(intent));
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.riskScore, 100);
    assert.equal(
      result.reason,
      "Agent actor identity does not match execution intent agentId",
    );
    assert.notEqual(result.metadata?.identityVerified, true);
  }
});

test("IdentityAccessStage blocks missing or undefined actor object without throwing", async () => {
  const spyPermissions = new SpyPermissionEngine();
  const stage = new IdentityAccessStage(spyPermissions);

  const missingActorIntent = makeIntent({
    actor: undefined as unknown as ExecutionActor,
  });

  const result = await stage.evaluate(
    missingActorIntent,
    makeContext(missingActorIntent),
  );

  assert.equal(result.decision, "BLOCK");
  assert.equal(result.riskScore, 100);
  assert.equal(result.reason, "Execution identity is missing.");
  assert.notEqual(result.metadata?.identityVerified, true);
  assert.equal(spyPermissions.calls.length, 0);
});

test("IdentityAccessStage blocks empty and whitespace-only actor.id, actor.type, and agentId", async () => {
  const spyPermissions = new SpyPermissionEngine();
  const stage = new IdentityAccessStage(spyPermissions);

  const blankCases: Array<{
    label: string;
    agentId: string;
    actor: ExecutionActor;
  }> = [
    {
      label: "empty actor.id",
      agentId: "trusted-agent",
      actor: { type: "agent", id: "" },
    },
    {
      label: "whitespace-only actor.id and agentId",
      agentId: "   ",
      actor: { type: "agent", id: "   " },
    },
    {
      label: "tabs/newlines actor.id with human actor",
      agentId: "trusted-agent",
      actor: { type: "human", id: " \t\n " },
    },
    {
      label: "empty actor.type",
      agentId: "trusted-agent",
      actor: {
        type: "" as unknown as ExecutionActorType,
        id: "trusted-agent",
      },
    },
    {
      label: "whitespace-only actor.type",
      agentId: "trusted-agent",
      actor: {
        type: "   " as unknown as ExecutionActorType,
        id: "trusted-agent",
      },
    },
    {
      label: "empty agentId with valid human actor",
      agentId: "",
      actor: { type: "human", id: "operator-1" },
    },
    {
      label: "whitespace-only agentId with valid human actor",
      agentId: "   \t  ",
      actor: { type: "human", id: "operator-1" },
    },
  ];

  for (const blankCase of blankCases) {
    const intent = makeIntent({
      agentId: blankCase.agentId,
      actor: blankCase.actor,
    });
    const result = await stage.evaluate(intent, makeContext(intent));
    assert.equal(
      result.decision,
      "BLOCK",
      `Expected BLOCK for ${blankCase.label}`,
    );
    assert.equal(
      result.riskScore,
      100,
      `Expected riskScore 100 for ${blankCase.label}`,
    );
    assert.equal(
      result.reason,
      "Execution identity is missing.",
      `Expected missing-identity reason for ${blankCase.label}`,
    );
    assert.notEqual(
      result.metadata?.identityVerified,
      true,
      `Must not certify identityVerified for ${blankCase.label}`,
    );
  }

  assert.equal(spyPermissions.calls.length, 0);
});

test("IdentityAccessStage allows matching agent identity and certifies verified metadata", async () => {
  const spyPermissions = new SpyPermissionEngine();
  const stage = new IdentityAccessStage(spyPermissions);

  const intent = makeIntent({
    agentId: "trusted-agent",
    actor: {
      type: "agent",
      id: "trusted-agent",
    },
  });

  const result = await stage.evaluate(intent, makeContext(intent));

  assert.equal(result.decision, "ALLOW");
  assert.equal(result.metadata?.identityVerified, true);
  assert.equal(result.metadata?.actorId, "trusted-agent");
  assert.equal(result.metadata?.actorType, "agent");
  assert.equal(result.metadata?.permissionDecision, "allow");
  assert.equal(spyPermissions.calls.length, 1);
  assert.equal(spyPermissions.calls[0]?.agentId, "trusted-agent");
});

test("IdentityAccessStage allows human and system actors with distinct actor.id when agentId is valid", async () => {
  const stage = new IdentityAccessStage();

  const humanIntent = makeIntent({
    agentId: "assistant-agent",
    actor: {
      type: "human",
      id: "operator-alice",
    },
  });
  const humanResult = await stage.evaluate(
    humanIntent,
    makeContext(humanIntent),
  );
  assert.equal(humanResult.decision, "ALLOW");
  assert.equal(humanResult.metadata?.identityVerified, true);
  assert.equal(humanResult.metadata?.actorId, "operator-alice");
  assert.equal(humanResult.metadata?.actorType, "human");

  const systemIntent = makeIntent({
    agentId: "assistant-agent",
    actor: {
      type: "system",
      id: "workflow-scheduler",
    },
  });
  const systemResult = await stage.evaluate(
    systemIntent,
    makeContext(systemIntent),
  );
  assert.equal(systemResult.decision, "ALLOW");
  assert.equal(systemResult.metadata?.identityVerified, true);
  assert.equal(systemResult.metadata?.actorId, "workflow-scheduler");
  assert.equal(systemResult.metadata?.actorType, "system");
});

test("IdentityAccessStage preserves deny and review escalation outcomes for verified identities", async () => {
  const stage = new IdentityAccessStage();

  const deniedIntent = makeIntent({
    target: { type: "tool", name: "shell" },
    action: "tool.execute",
  });
  const deniedResult = await stage.evaluate(
    deniedIntent,
    makeContext(deniedIntent),
  );
  assert.equal(deniedResult.decision, "BLOCK");
  assert.equal(deniedResult.riskScore, 100);
  assert.equal(deniedResult.metadata?.identityVerified, true);
  assert.equal(deniedResult.metadata?.permissionDecision, "deny");

  const reviewIntent = makeIntent({
    metadata: { requiresReview: true },
  });
  const reviewResult = await stage.evaluate(
    reviewIntent,
    makeContext(reviewIntent),
  );
  assert.equal(reviewResult.decision, "ESCALATE");
  assert.equal(reviewResult.riskScore, 50);
  assert.equal(reviewResult.metadata?.identityVerified, true);
  assert.equal(reviewResult.metadata?.permissionDecision, "review");
});

test("GovernanceEngine short-circuits spoofed agent and blank identities at identity-access stage", async () => {
  const engine = new GovernanceEngine();

  const spoofedIntent = makeIntent({
    agentId: "trusted-agent",
    actor: {
      type: "agent",
      id: "untrusted-agent",
    },
  });
  const spoofedDecision = await engine.evaluate(
    spoofedIntent,
    makeContext(spoofedIntent),
  );
  assert.equal(spoofedDecision.decision, "BLOCK");
  assert.equal(spoofedDecision.riskScore, 100);
  assert.equal(spoofedDecision.riskLevel, "CRITICAL");
  assert.equal(
    spoofedDecision.reason,
    "Agent actor identity does not match execution intent agentId",
  );
  assert.equal(spoofedDecision.metadata.stageCount, 2);

  const blankIntent = makeIntent({
    agentId: "   ",
    actor: {
      type: "agent",
      id: "   ",
    },
  });
  const blankDecision = await engine.evaluate(
    blankIntent,
    makeContext(blankIntent),
  );
  assert.equal(blankDecision.decision, "BLOCK");
  assert.equal(blankDecision.riskScore, 100);
  assert.equal(blankDecision.riskLevel, "CRITICAL");
  assert.equal(blankDecision.reason, "Execution identity is missing.");
  assert.equal(blankDecision.metadata.stageCount, 2);
});
