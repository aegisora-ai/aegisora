import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";

import { AuditLogger } from "../src";

import type { AuditEvent, AuditStore } from "../src";

test("AuditLogger writes to and reads from a custom store", async () => {
  const saved: AuditEvent[] = [];
  const store: AuditStore = {
    save: async (event) => {
      saved.push(event);
    },
    list: async () => saved,
  };
  const logger = new AuditLogger(store);

  const recorded = await logger.record({
    agentId: "agent-1",
    action: "tool.execute",
    decision: "ALLOW",
    riskScore: 1,
  });

  assert.deepEqual(saved, [recorded]);
  assert.deepEqual(await logger.getEvents(), [recorded]);
});

// tsx removes types without checking them, so compile this file to check
// that AuditLogger accepts the custom store above.
test("a custom store passes type checking", () => {
  const program = ts.createProgram([__filename], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    esModuleInterop: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    types: ["node"],
  });

  const errors = ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));

  assert.deepEqual(errors, []);
});
