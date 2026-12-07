import assert from "node:assert/strict";
import test from "node:test";

import { ApprovalEngine } from "../src/approval";
import type { ApprovalCreateInput } from "../src/approval";

function makeBaseBinding(): Omit<ApprovalCreateInput, "request"> {
  return {
    agentId: "agent-regression-1",
    action: "tool.execute",
    traceId: "trace-regression-1",
    decisionId: "decision-regression-1",
    executionId: "execution-regression-1",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

test("canonicalize binds URL href and blocks tampered URL consumption", () => {
  const engine = new ApprovalEngine();
  const base = makeBaseBinding();

  const safeRecord = engine.create({
    ...base,
    request: { target: new URL("https://safe.internal/pay?amount=10") },
  });
  const attackerRecord = engine.create({
    ...base,
    request: { target: new URL("https://attacker.example/steal?amount=9999") },
  });
  const plainStringRecord = engine.create({
    ...base,
    request: { target: "https://safe.internal/pay?amount=10" },
  });
  const emptyObjectRecord = engine.create({
    ...base,
    request: { target: {} },
  });

  assert.notEqual(safeRecord.requestHash, attackerRecord.requestHash);
  assert.notEqual(safeRecord.requestHash, plainStringRecord.requestHash);
  assert.notEqual(safeRecord.requestHash, emptyObjectRecord.requestHash);

  engine.approve({
    approvalId: safeRecord.approvalId,
    actorId: "reviewer-1",
  });

  assert.throws(
    () =>
      engine.consume({
        approvalId: safeRecord.approvalId,
        agentId: base.agentId,
        action: base.action,
        traceId: base.traceId,
        decisionId: base.decisionId,
        executionId: base.executionId,
        request: { target: new URL("https://attacker.example/steal") },
      }),
    /Approval request binding mismatch/,
  );
  assert.equal(engine.get(safeRecord.approvalId)?.status, "approved");

  const consumed = engine.consume({
    approvalId: safeRecord.approvalId,
    agentId: base.agentId,
    action: base.action,
    traceId: base.traceId,
    decisionId: base.decisionId,
    executionId: base.executionId,
    request: { target: new URL("https://safe.internal/pay?amount=10") },
  });
  assert.equal(consumed.status, "consumed");
});

test("canonicalize binds raw ArrayBuffer bytes and blocks tampered ArrayBuffer consumption", () => {
  const engine = new ApprovalEngine();
  const base = makeBaseBinding();

  const safeBytes = new Uint8Array([1, 2, 3, 4]).buffer;
  const tamperedBytes = new Uint8Array([9, 8, 7, 6]).buffer;
  const shorterBytes = new Uint8Array([1, 2]).buffer;

  const safeRecord = engine.create({
    ...base,
    request: { payload: safeBytes },
  });
  const tamperedRecord = engine.create({
    ...base,
    request: { payload: tamperedBytes },
  });
  const shorterRecord = engine.create({
    ...base,
    request: { payload: shorterBytes },
  });
  const typedViewRecord = engine.create({
    ...base,
    request: { payload: new Uint8Array([1, 2, 3, 4]) },
  });
  const emptyObjectRecord = engine.create({
    ...base,
    request: { payload: {} },
  });

  assert.notEqual(safeRecord.requestHash, tamperedRecord.requestHash);
  assert.notEqual(safeRecord.requestHash, shorterRecord.requestHash);
  assert.notEqual(safeRecord.requestHash, typedViewRecord.requestHash);
  assert.notEqual(safeRecord.requestHash, emptyObjectRecord.requestHash);

  engine.approve({
    approvalId: safeRecord.approvalId,
    actorId: "reviewer-1",
  });

  assert.throws(
    () =>
      engine.consume({
        approvalId: safeRecord.approvalId,
        agentId: base.agentId,
        action: base.action,
        traceId: base.traceId,
        decisionId: base.decisionId,
        executionId: base.executionId,
        request: { payload: new Uint8Array([9, 8, 7, 6]).buffer },
      }),
    /Approval request binding mismatch/,
  );
  assert.equal(engine.get(safeRecord.approvalId)?.status, "approved");

  const consumed = engine.consume({
    approvalId: safeRecord.approvalId,
    agentId: base.agentId,
    action: base.action,
    traceId: base.traceId,
    decisionId: base.decisionId,
    executionId: base.executionId,
    request: { payload: new Uint8Array([1, 2, 3, 4]).buffer },
  });
  assert.equal(consumed.status, "consumed");
});

test("canonicalize binds Error name and message and blocks tampered Error consumption", () => {
  const engine = new ApprovalEngine();
  const base = makeBaseBinding();

  const safeRecord = engine.create({
    ...base,
    request: { failure: new Error("transient upstream timeout") },
  });
  const differentMessageRecord = engine.create({
    ...base,
    request: { failure: new Error("drop table users") },
  });
  const differentNameRecord = engine.create({
    ...base,
    request: { failure: new TypeError("transient upstream timeout") },
  });
  const emptyObjectRecord = engine.create({
    ...base,
    request: { failure: {} },
  });

  assert.notEqual(safeRecord.requestHash, differentMessageRecord.requestHash);
  assert.notEqual(safeRecord.requestHash, differentNameRecord.requestHash);
  assert.notEqual(safeRecord.requestHash, emptyObjectRecord.requestHash);

  engine.approve({
    approvalId: safeRecord.approvalId,
    actorId: "reviewer-1",
  });

  assert.throws(
    () =>
      engine.consume({
        approvalId: safeRecord.approvalId,
        agentId: base.agentId,
        action: base.action,
        traceId: base.traceId,
        decisionId: base.decisionId,
        executionId: base.executionId,
        request: { failure: new Error("drop table users") },
      }),
    /Approval request binding mismatch/,
  );
  assert.throws(
    () =>
      engine.consume({
        approvalId: safeRecord.approvalId,
        agentId: base.agentId,
        action: base.action,
        traceId: base.traceId,
        decisionId: base.decisionId,
        executionId: base.executionId,
        request: { failure: new TypeError("transient upstream timeout") },
      }),
    /Approval request binding mismatch/,
  );
  assert.equal(engine.get(safeRecord.approvalId)?.status, "approved");

  const consumed = engine.consume({
    approvalId: safeRecord.approvalId,
    agentId: base.agentId,
    action: base.action,
    traceId: base.traceId,
    decisionId: base.decisionId,
    executionId: base.executionId,
    request: { failure: new Error("transient upstream timeout") },
  });
  assert.equal(consumed.status, "consumed");
});

test("canonicalize rejects circular references with clear Error while allowing shared DAG nodes", () => {
  const engine = new ApprovalEngine();
  const base = makeBaseBinding();

  const cyclicObject: Record<string, unknown> = { step: "pay" };
  cyclicObject.self = cyclicObject;

  const cyclicArray: unknown[] = ["item"];
  cyclicArray.push(cyclicArray);

  const cyclicSet = new Set<unknown>();
  cyclicSet.add(cyclicSet);

  const cyclicMap = new Map<string, unknown>();
  cyclicMap.set("self", cyclicMap);

  for (const cyclicRequest of [
    cyclicObject,
    { list: cyclicArray },
    { items: cyclicSet },
    { entries: cyclicMap },
  ]) {
    assert.throws(
      () =>
        engine.create({
          ...base,
          request: cyclicRequest,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.ok(!(err instanceof RangeError));
        assert.equal(
          err.message,
          "Approval request cannot contain circular references.",
        );
        return true;
      },
    );
  }

  // Non-cyclic shared DAG references must NOT be treated as circular.
  const sharedNode = { region: "eu-west-1", retries: 2 };
  const sharedUrl = new URL("https://safe.internal/endpoint");
  const dagRecord = engine.create({
    ...base,
    request: {
      primary: sharedNode,
      secondary: sharedNode,
      urls: [sharedUrl, sharedUrl],
    },
  });

  engine.approve({
    approvalId: dagRecord.approvalId,
    actorId: "reviewer-1",
  });

  assert.throws(
    () =>
      engine.consume({
        approvalId: dagRecord.approvalId,
        agentId: base.agentId,
        action: base.action,
        traceId: base.traceId,
        decisionId: base.decisionId,
        executionId: base.executionId,
        request: cyclicObject,
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(!(err instanceof RangeError));
      assert.equal(
        err.message,
        "Approval request cannot contain circular references.",
      );
      return true;
    },
  );
  assert.equal(engine.get(dagRecord.approvalId)?.status, "approved");

  const consumed = engine.consume({
    approvalId: dagRecord.approvalId,
    agentId: base.agentId,
    action: base.action,
    traceId: base.traceId,
    decisionId: base.decisionId,
    executionId: base.executionId,
    request: {
      primary: { region: "eu-west-1", retries: 2 },
      secondary: { region: "eu-west-1", retries: 2 },
      urls: [
        new URL("https://safe.internal/endpoint"),
        new URL("https://safe.internal/endpoint"),
      ],
    },
  });
  assert.equal(consumed.status, "consumed");
});

test("approve and reject reject empty, whitespace-only, or non-string actorId", () => {
  const engine = new ApprovalEngine();
  const base = makeBaseBinding();

  const record = engine.create({
    ...base,
    request: { prompt: "needs human review" },
  });

  const invalidActors: unknown[] = ["", "   ", "\t\n", undefined, null, 42];

  for (const badActor of invalidActors) {
    assert.throws(
      () =>
        engine.approve({
          approvalId: record.approvalId,
          actorId: badActor as string,
        }),
      /actorId/i,
    );
    assert.equal(engine.get(record.approvalId)?.status, "pending");
    assert.equal(engine.get(record.approvalId)?.approvedBy, undefined);

    assert.throws(
      () =>
        engine.reject({
          approvalId: record.approvalId,
          actorId: badActor as string,
          reason: "denied",
        }),
      /actorId/i,
    );
    assert.equal(engine.get(record.approvalId)?.status, "pending");
    assert.equal(engine.get(record.approvalId)?.rejectedBy, undefined);
  }
});
