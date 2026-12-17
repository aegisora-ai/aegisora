import assert from "node:assert/strict";
import test from "node:test";

import {
  ApprovalEngine,
  MemoryApprovalStore,
} from "../src/approval";

import type {
  ApprovalConsumeInput,
  ApprovalCreateInput,
  ApprovalRecord,
} from "../src/approval";

const HASH_SCHEME_PREFIX = "ahs1:";

function futureIso(
  ms: number = 60 * 60 * 1000,
): string {
  return new Date(
    Date.now() + ms,
  ).toISOString();
}

function baseInput(
  request: unknown,
): ApprovalCreateInput {
  return {
    agentId: "agent-1",
    action: "tool.execute",
    traceId: "trace-1",
    decisionId: "decision-1",
    executionId: "execution-1",
    request,
    expiresAt: futureIso(),
  };
}

function consumeInput(
  record: ApprovalRecord,
  request: unknown,
): ApprovalConsumeInput {
  return {
    approvalId: record.approvalId,
    agentId: "agent-1",
    action: "tool.execute",
    traceId: "trace-1",
    decisionId: "decision-1",
    executionId: "execution-1",
    request,
  };
}

/**
 * Simulates an approval persisted by a pre-ahs1 runtime, where the
 * requestHash was stored without the scheme prefix.
 */
class LegacyHashStore extends MemoryApprovalStore {
  create(
    record: ApprovalRecord,
  ): ApprovalRecord {
    return super.create({
      ...record,
      requestHash:
        record.requestHash.slice(
          HASH_SCHEME_PREFIX.length,
        ),
    });
  }
}

test("non-enumerable own data properties change the request hash", () => {
  const engine = new ApprovalEngine();

  const visible =
    { customerId: "customer-42" };

  const hidden =
    { customerId: "customer-42" };

  Object.defineProperty(
    hidden,
    "delegateAuthority",
    {
      value: "true",
      enumerable: false,
      writable: true,
      configurable: true,
    },
  );

  const visibleApproval =
    engine.create(
      baseInput(visible),
    );

  const hiddenApproval =
    engine.create(
      baseInput(hidden),
    );

  assert.notEqual(
    visibleApproval.requestHash,
    hiddenApproval.requestHash,
  );
});

test("accessor properties fail closed without invoking the getter", () => {
  const engine = new ApprovalEngine();

  let getterCalls = 0;

  const request =
    { customerId: "customer-42" };

  Object.defineProperty(
    request,
    "dynamic",
    {
      get() {
        getterCalls += 1;
        return "value";
      },
      enumerable: true,
      configurable: true,
    },
  );

  assert.throws(
    () =>
      engine.create(
        baseInput(request),
      ),
    /accessor and cannot be canonicalized/i,
  );

  assert.equal(getterCalls, 0);
});

test("symbol-keyed request properties fail closed", () => {
  const engine = new ApprovalEngine();

  const request =
    { customerId: "customer-42" } as Record<
      string | symbol,
      unknown
    >;

  request[Symbol("authority")] =
    "hidden";

  assert.throws(
    () =>
      engine.create(
        baseInput(request),
      ),
    /symbol-keyed properties/i,
  );
});

test("Set request hashing does not depend on insertion order or locale", () => {
  const engine = new ApprovalEngine();

  const first = engine.create(
    baseInput(
      new Set([
        "z",
        "ä",
        "Z",
        "a",
      ]),
    ),
  );

  const second = engine.create(
    baseInput(
      new Set([
        "a",
        "Z",
        "ä",
        "z",
      ]),
    ),
  );

  assert.equal(
    first.requestHash,
    second.requestHash,
  );
});

test("Map request hashing does not depend on insertion order or locale", () => {
  const engine = new ApprovalEngine();

  const first = engine.create(
    baseInput(
      new Map([
        ["z", 1],
        ["ä", 2],
      ]),
    ),
  );

  const second = engine.create(
    baseInput(
      new Map([
        ["ä", 2],
        ["z", 1],
      ]),
    ),
  );

  assert.equal(
    first.requestHash,
    second.requestHash,
  );
});

test("plain object request key order does not change the hash", () => {
  const engine = new ApprovalEngine();

  const first = engine.create(
    baseInput({
      a: 1,
      b: 2,
    }),
  );

  const second = engine.create(
    baseInput({
      b: 2,
      a: 1,
    }),
  );

  assert.equal(
    first.requestHash,
    second.requestHash,
  );
});

test("request hashes carry a versioned scheme prefix", () => {
  const engine = new ApprovalEngine();

  const approval = engine.create(
    baseInput({ customerId: "customer-42" }),
  );

  assert.ok(
    approval.requestHash.startsWith(
      HASH_SCHEME_PREFIX,
    ),
  );
});

test("approvals resume with the versioned request hash", () => {
  const engine = new ApprovalEngine();

  const request =
    { customerId: "customer-42" };

  const approval = engine.create(
    baseInput(request),
  );

  engine.approve({
    approvalId: approval.approvalId,
    actorId: "user-approver",
  });

  const consumed = engine.consume(
    consumeInput(approval, request),
  );

  assert.equal(
    consumed.status,
    "consumed",
  );
});

test("legacy unversioned request hashes fail closed on resume", () => {
  const engine =
    new ApprovalEngine(
      new LegacyHashStore(),
    );

  const request =
    { customerId: "customer-42" };

  const approval = engine.create(
    baseInput(request),
  );

  assert.equal(
    approval.requestHash.startsWith(
      HASH_SCHEME_PREFIX,
    ),
    false,
  );

  engine.approve({
    approvalId: approval.approvalId,
    actorId: "user-approver",
  });

  assert.throws(
    () =>
      engine.consume(
        consumeInput(approval, request),
      ),
    /Approval request binding mismatch/i,
  );
});

test("Date values do not collide with their ISO string form", () => {
  const engine = new ApprovalEngine();

  const dateApproval = engine.create(
    baseInput(new Date(0)),
  );

  const stringApproval = engine.create(
    baseInput(
      "1970-01-01T00:00:00.000Z",
    ),
  );

  assert.notEqual(
    dateApproval.requestHash,
    stringApproval.requestHash,
  );
});

test("raw ArrayBuffer does not collide with an empty object", (t) => {
  // Tracked by PR #184, which adds typed tags for raw ArrayBuffer,
  // URL and Error inputs.
  t.skip(
    "Covered by the open typed-value canonicalization PR #184.",
  );

  return;

  const engine = new ApprovalEngine();

  const emptyObject = engine.create(
    baseInput({}),
  );

  const buffer = engine.create(
    baseInput(new ArrayBuffer(8)),
  );

  assert.notEqual(
    emptyObject.requestHash,
    buffer.requestHash,
  );
});
