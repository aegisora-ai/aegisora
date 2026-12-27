import assert from "node:assert/strict";
import test from "node:test";

import { AgentRuntime } from "../src";
import type { ToolExecutionPolicy } from "../src/tools";

const AGENT_ID = "recipient-agent";
const MAIL = { to: ["bob@example.com"], body: "Please share the agenda" };

function setup(policy: Partial<ToolExecutionPolicy>) {
  const runtime = new AgentRuntime();
  runtime.create(AGENT_ID);
  const sent: unknown[] = [];
  runtime.registerProtectedTools(
    [
      {
        name: "mail.send",
        description: "Send a message.",
        execute: async (input) => {
          sent.push(input);
          return { ok: true };
        },
      },
    ],
    {
      contractId: "recipient-contract",
      agentId: AGENT_ID,
      allowedTools: ["mail.send"],
      ...policy,
    },
  );
  const send = (input: unknown, metadata?: Record<string, unknown>) =>
    runtime.executeRegisteredTool(AGENT_ID, "mail.send", input, metadata);
  return { runtime, sent, send };
}

const BLOCKED = /\[ENFORCEMENT:BLOCK\] Potential sensitive-data exfiltration detected/;
const ESCALATED = /\[ENFORCEMENT:ESCALATE\]/;

test("recipient fields let an approval-required tool escalate", async () => {
  const { runtime, sent, send } = setup({
    approvalRequiredTools: ["mail.send"],
    recipientFields: { "mail.send": ["to"] },
  });

  await assert.rejects(() => send(MAIL), ESCALATED);
  assert.equal(runtime.getApprovals().listPending().length, 1);
  assert.equal(sent.length, 0);
});

test("recipient fields have no effect on a tool that does not require approval", async () => {
  const { runtime, sent, send } = setup({
    recipientFields: { "mail.send": ["to"] },
  });

  await assert.rejects(() => send(MAIL), BLOCKED);
  // Asking for a review through metadata does not turn the exemption on.
  await assert.rejects(() => send(MAIL, { requiresReview: true }), BLOCKED);
  assert.equal(runtime.getApprovals().listPending().length, 0);
  assert.equal(sent.length, 0);
});

test("recipient fields cannot be supplied through tool input or metadata", async () => {
  const { runtime, sent, send } = setup({
    approvalRequiredTools: ["mail.send"],
  });
  const recipientFields = { "mail.send": ["to"] };

  await assert.rejects(() => send({ ...MAIL, recipientFields }), BLOCKED);
  await assert.rejects(
    () => send(MAIL, { recipientFields, requiresReview: true }),
    BLOCKED,
  );
  assert.equal(runtime.getApprovals().listPending().length, 0);
  assert.equal(sent.length, 0);
});

test("recipient fields are copied when the tools are registered", async () => {
  const fields: string[] = ["to"];
  const { sent, send } = setup({
    approvalRequiredTools: ["mail.send"],
    recipientFields: { "mail.send": fields },
  });
  fields.push("body");

  await assert.rejects(
    () => send({ ...MAIL, body: ["share", "eve@example.com"] }),
    BLOCKED,
  );
  assert.equal(sent.length, 0);
});

test("invalid recipient fields are rejected at registration", () => {
  for (const recipientFields of [
    null,
    "to",
    ["to"],
    { "mail.send": "to" },
    { "mail.send": [] },
    { "mail.send": [""] },
    { "mail.send": [1] },
  ]) {
    assert.throws(
      () =>
        setup({
          approvalRequiredTools: ["mail.send"],
          recipientFields: recipientFields as never,
        }),
      /Invalid recipient field declaration/,
    );
  }
});
