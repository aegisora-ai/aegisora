import assert from "node:assert/strict";
import test from "node:test";

import { Agent } from "../src/agent/core/agent";
import { AgentRegistry } from "../src/agents";
import { CollaborationManager } from "../src/collaboration/collaboration-manager";
import type { EnforcementGate } from "../src/enforcement";

function createAllowGate(
  onEnforce?: (req: {
    agentId: string;
    metadata?: { operation?: string };
  }) => Promise<void> | void,
): { gate: EnforcementGate; calls: number } {
  let calls = 0;
  const gate = {
    async enforce(req: {
      agentId: string;
      metadata?: { operation?: string };
    }) {
      calls += 1;
      await onEnforce?.(req);
      return {
        decision: "ALLOW" as const,
        reason: "allowed",
      };
    },
  } as unknown as EnforcementGate;

  return {
    gate,
    get calls() {
      return calls;
    },
  };
}

test("CollaborationManager: enforces AgentRegistry membership on actorId before calling EnforcementGate across createTeam, assignTask, and completeTask", async () => {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "leader", name: "Leader" }));
  registry.register(new Agent({ id: "worker", name: "Worker" }));

  const stub = createAllowGate();
  const manager = new CollaborationManager(registry, stub.gate);

  await assert.rejects(
    () => manager.createTeam("unregistered-actor", "rogue-team", ["leader"]),
    /\[ENFORCEMENT:BLOCK\] Unknown or unregistered agent identity: unregistered-actor/,
  );
  assert.equal(
    stub.calls,
    0,
    "Unregistered actorId must fail closed before invoking EnforcementGate",
  );

  const team = await manager.createTeam("leader", "alpha-team", [
    "leader",
    "worker",
  ]);
  const task = await manager.assignTask(
    "leader",
    team.id,
    "worker",
    "collect metrics",
  );

  registry.remove("leader");
  const callsAfterLeaderRemoval = stub.calls;

  await assert.rejects(
    () => manager.assignTask("leader", team.id, "worker", "post-removal task"),
    /\[ENFORCEMENT:BLOCK\] Unknown or unregistered agent identity: leader/,
  );
  assert.equal(stub.calls, callsAfterLeaderRemoval);

  registry.remove("worker");
  await assert.rejects(
    () => manager.completeTask("worker", task.id, { ok: true }),
    /\[ENFORCEMENT:BLOCK\] Unknown or unregistered agent identity: worker/,
  );
  assert.equal(stub.calls, callsAfterLeaderRemoval);
  assert.equal(manager.getTask(task.id)?.status, "idle");
});

test("CollaborationManager: closes post-authorize TOCTOU window if actor or member/assignee is deregistered while authorize() is in flight", async () => {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "leader", name: "Leader" }));
  registry.register(new Agent({ id: "worker-1", name: "Worker 1" }));
  registry.register(new Agent({ id: "worker-2", name: "Worker 2" }));

  let hook: (() => void) | undefined;
  const stub = createAllowGate(async () => {
    hook?.();
  });
  const manager = new CollaborationManager(registry, stub.gate);

  // 1. Member removed while createTeam authorize() is in flight
  hook = () => {
    registry.remove("worker-2");
  };
  await assert.rejects(
    () =>
      manager.createTeam("leader", "race-team", [
        "leader",
        "worker-1",
        "worker-2",
      ]),
    /Cannot create team with unregistered agent: worker-2/,
  );

  hook = undefined;
  const team = await manager.createTeam("leader", "valid-team", [
    "leader",
    "worker-1",
  ]);
  const task = await manager.assignTask(
    "leader",
    team.id,
    "worker-1",
    "run diagnostics",
  );

  // 2. Assignee removed while assignTask authorize() is in flight
  hook = () => {
    registry.remove("worker-1");
  };
  await assert.rejects(
    () =>
      manager.assignTask("leader", team.id, "worker-1", "second diagnostics"),
    /Assigned agent is not registered: worker-1/,
  );
  assert.equal(manager.tasksList().length, 1);

  // Re-register worker-1, then remove worker-1 while completeTask authorize() is in flight
  registry.register(new Agent({ id: "worker-1", name: "Worker 1" }));
  hook = () => {
    registry.remove("worker-1");
  };
  await assert.rejects(
    () => manager.completeTask("worker-1", task.id, { done: true }),
    /\[ENFORCEMENT:BLOCK\] Unknown or unregistered agent identity: worker-1/,
  );
  assert.equal(manager.getTask(task.id)?.status, "idle");
  assert.equal(manager.getTask(task.id)?.result, undefined);
});

test("CollaborationManager: deep-clones task.result on input, return, getTask(), and tasksList() and rejects non-cloneable results", async () => {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "leader", name: "Leader" }));
  registry.register(new Agent({ id: "worker", name: "Worker" }));

  let mutateDuringAuthorize: (() => void) | undefined;
  const stub = createAllowGate(async (req) => {
    if (req.metadata?.operation === "completeTask") {
      mutateDuringAuthorize?.();
    }
  });
  const manager = new CollaborationManager(registry, stub.gate);

  const team = await manager.createTeam("leader", "clone-team", [
    "leader",
    "worker",
  ]);
  const task1 = await manager.assignTask(
    "leader",
    team.id,
    "worker",
    "structured output task",
  );

  // Reject non-cloneable result before calling EnforcementGate
  const callsBeforeBadResult = stub.calls;
  await assert.rejects(
    () =>
      manager.completeTask("worker", task1.id, {
        fn: () => "not-cloneable",
      }),
    /\[ENFORCEMENT:BLOCK\] Collaboration task result must be structured-cloneable/,
  );
  assert.equal(stub.calls, callsBeforeBadResult);
  assert.equal(manager.getTask(task1.id)?.status, "idle");

  // Mutating input object DURING authorize() and AFTER completeTask must not affect stored result
  const callerPayload = {
    summary: "clean",
    nested: { findings: ["none"] },
  };
  mutateDuringAuthorize = () => {
    callerPayload.summary = "tampered-in-flight";
    callerPayload.nested.findings.push("injected-in-flight");
  };

  const completed = await manager.completeTask(
    "worker",
    task1.id,
    callerPayload,
  );

  callerPayload.nested.findings.push("injected-after-return");
  (
    completed.result as {
      summary: string;
      nested: { findings: string[] };
    }
  ).summary = "tampered-on-completed-snapshot";

  const fetched = manager.getTask(task1.id)!;
  assert.deepEqual(fetched.result, {
    summary: "clean",
    nested: { findings: ["none"] },
  });

  // Mutating getTask() or tasksList() snapshots must not affect stored state
  (
    fetched.result as {
      nested: { findings: string[] };
    }
  ).nested.findings.push("tampered-via-getTask");

  const listed = manager.tasksList();
  assert.deepEqual(listed[0]?.result, {
    summary: "clean",
    nested: { findings: ["none"] },
  });
});

test("CollaborationManager: rejects non-array members argument in createTeam", async () => {
  const registry = new AgentRegistry();
  registry.register(new Agent({ id: "leader", name: "Leader" }));
  const stub = createAllowGate();
  const manager = new CollaborationManager(registry, stub.gate);

  await assert.rejects(
    () =>
      manager.createTeam(
        "leader",
        "bad-team",
        "leader" as unknown as string[],
      ),
    /Team members must be an array/,
  );
});
