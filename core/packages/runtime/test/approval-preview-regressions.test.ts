import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApprovalPreview } from "../src/approval/approval-preview";
import { PreviewingApprovalEngine } from "../src/approval/previewing-approval-engine";

test("buildApprovalPreview renders URL, Date, RegExp, Set, Map, Error, and BigInt instead of empty objects", () => {
  const preview = buildApprovalPreview({
    resourceType: "tool",
    tool: "webhook.send",
    input: {
      endpoint: new URL("https://hooks.corp.example/notify?id=42"),
      scheduledAt: new Date("2026-12-08T03:00:00.000Z"),
      pattern: /^invoice-\d+$/i,
      tags: new Set(["finance", "urgent"]),
      headers: new Map([["x-tenant", "acme"]]),
      cause: new Error("upstream retry"),
      sequence: 9007199254740993n,
    },
  });

  assert.equal(preview.truncated, false);
  const input = preview.input as Record<string, unknown>;
  assert.equal(input.endpoint, "https://hooks.corp.example/notify?id=42");
  assert.equal(input.scheduledAt, "2026-12-08T03:00:00.000Z");
  assert.equal(input.pattern, "/^invoice-\\d+$/i");
  assert.deepEqual(input.tags, ["finance", "urgent"]);
  assert.deepEqual(input.headers, [["x-tenant", "acme"]]);
  assert.deepEqual(input.cause, { name: "Error", message: "upstream retry" });
  assert.equal(input.sequence, "9007199254740993");
});

test("buildApprovalPreview marks binary buffers, unsupported types, oversized Sets/Maps, and opaque instances as truncated", () => {
  const binaryPreview = buildApprovalPreview({
    tool: "files.upload",
    input: {
      raw: new Uint8Array([1, 2, 3, 4]),
      buf: new ArrayBuffer(8),
    },
  });
  assert.equal(binaryPreview.truncated, true);
  assert.deepEqual(binaryPreview.input, {
    raw: "[binary: 4 bytes]",
    buf: "[binary: 8 bytes]",
  });

  const fnPreview = buildApprovalPreview({
    tool: "callback.run",
    input: { cb: () => "secret" },
  });
  assert.equal(fnPreview.truncated, true);
  assert.deepEqual(fnPreview.input, { cb: "[unsupported]" });

  const bigSet = new Set(Array.from({ length: 25 }, (_, i) => `item-${i}`));
  const setPreview = buildApprovalPreview({
    tool: "batch.process",
    input: { items: bigSet },
  });
  assert.equal(setPreview.truncated, true);
  assert.equal(((setPreview.input as { items: unknown[] }).items).length, 20);

  class OpaqueSecret {
    #hidden = "top-secret";
    reveal(): string {
      return this.#hidden;
    }
  }
  const opaquePreview = buildApprovalPreview({
    tool: "vault.use",
    input: { secret: new OpaqueSecret() },
  });
  assert.equal(opaquePreview.truncated, true);
  assert.deepEqual(opaquePreview.input, { secret: "[object]" });
});

test("buildApprovalPreview preserves own __proto__ keys without prototype mutation and works with PreviewingApprovalEngine", () => {
  const payload = JSON.parse('{"__proto__":{"command":"rm -rf /"},"safe":"ok"}') as Record<string, unknown>;
  const engine = new PreviewingApprovalEngine();
  const record = engine.create({
    agentId: "agent-preview-proto",
    action: "tool.execute",
    traceId: "tr-1",
    decisionId: "dec-1",
    executionId: "exec-1",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    request: {
      resourceType: "tool",
      tool: "shell.exec",
      input: payload,
    },
  });

  const preview = engine.getPreview(record.approvalId);
  assert.ok(preview);
  assert.equal(preview.truncated, false);
  const inputObj = preview.input as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(inputObj), Object.prototype);
  assert.equal(Object.prototype.hasOwnProperty.call(inputObj, "__proto__"), true);
  assert.deepEqual(
    Object.getOwnPropertyDescriptor(inputObj, "__proto__")?.value,
    { command: "rm -rf /" },
  );
  assert.ok(JSON.stringify(preview).includes('"__proto__":{"command":"rm -rf /"}'));
});
