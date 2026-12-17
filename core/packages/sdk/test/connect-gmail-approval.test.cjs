const test = require("node:test");
const assert = require("node:assert/strict");
const { AegisoraClient, gmailConnector, GMAIL_TOOL_NAMES } = require("../dist/index.js");

function setup(agentId) {
  let sends = 0;
  const sent = [];
  const gmail = {
    async searchMessages() { return []; },
    async getMessage(id) { return { id }; },
    async sendMessage(r) { sends += 1; sent.push(r); return { id: "sent-" + sends }; },
  };
  const client = new AegisoraClient();
  client.agent({ name: agentId });
  const tools = client.protectTools(gmailConnector(gmail, { agentId, contractId: "task-" + agentId }));
  const send = tools.find((t) => t.name === GMAIL_TOOL_NAMES.send);
  // Public approval controller.
  const engine = client.approvals;
  return { agentId, send, engine, count: () => sends, sent };
}

const mail = { to: ["a@b.com"], subject: "Hello", body: "Body text" };

async function escalate(env, input = mail) {
  await assert.rejects(() => env.send.execute(input), /ENFORCEMENT:ESCALATE/i);
  const pending = env.engine.listPending()[0];
  assert.ok(pending, "an approval must be pending after ESCALATE");
  assert.equal(env.count(), 0);
  return pending;
}

test("approval: approved send runs exactly once and consumes the approval", async () => {
  const env = setup("gmail-appr-once-agent");
  const pending = await escalate(env);
  assert.equal(env.engine.approve({ approvalId: pending.approvalId, actorId: "human-reviewer" }).status, "approved");
  const result = await env.send.execute(mail, { approvalId: pending.approvalId });
  assert.deepEqual(result, { id: "sent-1" });
  assert.equal(env.count(), 1);
  assert.deepEqual(env.sent[0].to, ["a@b.com"]);
  assert.equal(env.engine.get(pending.approvalId).status, "consumed");
});

test("approval: single-use, replay is blocked", async () => {
  const env = setup("gmail-appr-replay-agent");
  const pending = await escalate(env);
  env.engine.approve({ approvalId: pending.approvalId, actorId: "human-reviewer" });
  await env.send.execute(mail, { approvalId: pending.approvalId });
  await assert.rejects(() => env.send.execute(mail, { approvalId: pending.approvalId }), /ENFORCEMENT:BLOCK/i);
  assert.equal(env.count(), 1);
});

test("approval: a changed recipient is blocked and does not consume the approval", async () => {
  const env = setup("gmail-appr-tamper-agent");
  const pending = await escalate(env);
  env.engine.approve({ approvalId: pending.approvalId, actorId: "human-reviewer" });
  await assert.rejects(
    () => env.send.execute({ ...mail, to: ["evil@x.com"] }, { approvalId: pending.approvalId }),
    /ENFORCEMENT:BLOCK/i,
  );
  assert.equal(env.count(), 0);
  assert.equal(env.engine.get(pending.approvalId).status, "approved");
});

test("approval: the requester identity cannot approve its own request", async () => {
  const env = setup("gmail-appr-sod-agent");
  const pending = await escalate(env);
  assert.throws(() => env.engine.approve({ approvalId: pending.approvalId, actorId: env.agentId }), /Separation of duties/i);
  assert.equal(env.engine.get(pending.approvalId).status, "pending");
});

test("approval: unknown or malformed approvalId never reaches Gmail", async () => {
  const env = setup("gmail-appr-bad-id-agent");
  await assert.rejects(() => env.send.execute(mail, { approvalId: "does-not-exist" }), /ENFORCEMENT:BLOCK/i);
  await assert.rejects(() => env.send.execute(mail, { approvalId: 123 }), /approvalId/i);
  await assert.rejects(() => env.send.execute(mail, { approvalId: "" }), /approvalId/i);
  assert.equal(env.count(), 0);
});

test("preflight: invalid subject or body is rejected before creating a pending approval", async () => {
  const env = setup("gmail-preflight-subject-body-agent");
  await assert.rejects(() => env.send.execute({ to: ["a@b.com"], subject: "", body: "Body" }), /subject is required/i);
  await assert.rejects(() => env.send.execute({ to: ["a@b.com"], subject: "Bad\r\nHeader", body: "Body" }), /line breaks/i);
  await assert.rejects(() => env.send.execute({ to: ["a@b.com"], subject: "Hello", body: "" }), /body is required/i);
  assert.equal(env.engine.listPending().length, 0);
  assert.equal(env.count(), 0);
});

test("preflight: rejections are recorded as BLOCK audit evidence without consuming maxExecutions", async () => {
  let sends = 0;
  const gmail = {
    async searchMessages() { return []; },
    async getMessage(id) { return { id }; },
    async sendMessage() { sends += 1; return { id: "sent-" + sends }; },
  };
  const agentId = "gmail-preflight-audit-agent";
  const client = new AegisoraClient();
  client.agent({ name: agentId });
  const tools = client.protectTools(gmailConnector(gmail, {
    agentId,
    contractId: "task-" + agentId,
    allowedRecipientDomains: ["corp.com"],
    maxExecutions: 1,
  }));
  const send = tools.find((t) => t.name === GMAIL_TOOL_NAMES.send);
  const runtime = client.runtimeInstance();

  await assert.rejects(
    () => send.execute({ to: ["attacker@outside.org"], subject: "Leak", body: "secret" }),
    /outside the allowed domains/i,
  );
  await assert.rejects(
    () => send.execute({ to: ["alice@corp.com"], subject: "", body: "body" }),
    /subject is required/i,
  );
  // Direct runtime invocation must also enforce preflight and record BLOCK evidence.
  await assert.rejects(
    () => runtime.executeRegisteredTool(agentId, GMAIL_TOOL_NAMES.send, {
      to: ["attacker@outside.org"],
      subject: "Direct",
      body: "secret",
    }),
    /outside the allowed domains/i,
  );

  assert.equal(client.approvals.listPending().length, 0);
  assert.equal(sends, 0);

  const evidence = runtime.getEvidenceByAgent(agentId);
  const traces = runtime.getDecisionTraces();
  assert.equal(evidence.length, 3);
  assert.equal(traces.length, 3);
  for (const record of evidence) {
    assert.equal(record.finalDecision, "BLOCK");
    assert.equal(record.enforcementStatus, "prevented");
    assert.equal(record.executionOutcome, "not_attempted");
    assert.equal(record.tool, GMAIL_TOOL_NAMES.send);
    assert.equal(record.metadata.preflightRejected, true);
  }

  // maxExecutions=1 was not consumed by preflight rejections, so a valid send escalates normally.
  await assert.rejects(
    () => send.execute({ to: ["alice@corp.com"], subject: "Valid", body: "Hello" }),
    /ENFORCEMENT:ESCALATE/i,
  );
  const pending = client.approvals.listPending();
  assert.equal(pending.length, 1);
  assert.equal(sends, 0);
});