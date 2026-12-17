"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGmailRest } = require("../gmail-rest.cjs");
const { AegisoraClient, gmailConnector, GMAIL_TOOL_NAMES } = require("../../../core/packages/sdk/dist/index.js");

const b64url = (text) => Buffer.from(text, "utf8").toString("base64url");

function createStubFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    const out = await handler(url, init);
    const status = out.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => out.json,
    };
  };
  return { fn, calls };
}

test("approvals-console gmail-rest: getMessage extracts headers and plain-text body (skipping .txt attachments) for gmailConnector", async () => {
  const { fn } = createStubFetch((url) => {
    assert.ok(url.endsWith("/messages/msg_1?format=full"));
    return {
      json: {
        id: "msg_1",
        threadId: "thr_1",
        snippet: "Refund request",
        payload: {
          mimeType: "multipart/mixed",
          headers: [
            { name: "From", value: "Alice <alice@example.com>" },
            { name: "To", value: '"Support, EU" <support@example.com>, billing@example.com' },
            { name: "Subject", value: "Order #4242 refund" },
            { name: "Date", value: "Tue, 08 Dec 2026 10:00:00 +0000" },
          ],
          parts: [
            {
              mimeType: "text/plain",
              filename: "invoice.txt",
              body: { data: b64url("attachment text must be skipped") },
            },
            {
              mimeType: "multipart/alternative",
              parts: [
                {
                  mimeType: "text/html",
                  body: { data: b64url("<p>HTML version</p>") },
                },
                {
                  mimeType: 'TEXT/PLAIN; charset="UTF-8"',
                  body: { data: b64url("Hello team, please process refund #4242.") },
                },
              ],
            },
          ],
        },
      },
    };
  });

  const gmail = createGmailRest({
    getAccessToken: async () => "demo-token-123",
    fetch: fn,
  });

  // Verify through actual SDK gmailConnector + AegisoraClient runtime pipeline!
  const client = new AegisoraClient();
  client.agent({ name: "console-gmail-agent" });
  const tools = client.protectTools(
    gmailConnector(gmail, {
      agentId: "console-gmail-agent",
      contractId: "task-console-read",
    }),
  );
  const readTool = tools.find((t) => t.name === GMAIL_TOOL_NAMES.read);

  const message = await readTool.execute({ id: "msg_1" });
  assert.deepEqual(message, {
    id: "msg_1",
    threadId: "thr_1",
    from: "Alice <alice@example.com>",
    to: ['"Support, EU" <support@example.com>', "billing@example.com"],
    subject: "Order #4242 refund",
    snippet: "Refund request",
    date: "Tue, 08 Dec 2026 10:00:00 +0000",
    body: "Hello team, please process refund #4242.",
  });
});

test("approvals-console gmail-rest: searchMessages fetches metadata summaries and rejects invalid maxResults before calling API", async () => {
  const { fn, calls } = createStubFetch((url) => {
    if (url.includes("/messages?")) {
      return { json: { messages: [{ id: "m_a" }] } };
    }
    return {
      json: {
        id: "m_a",
        threadId: "t_a",
        snippet: "Summary snippet",
        payload: {
          headers: [
            { name: "From", value: "bob@example.com" },
            { name: "Subject", value: "Status update" },
          ],
        },
      },
    };
  });

  const gmail = createGmailRest({
    getAccessToken: async () => "demo-token-123",
    fetch: fn,
  });

  for (const badMax of [Number.NaN, 0, -5, 1.5, 51, "abc"]) {
    await assert.rejects(
      () => gmail.searchMessages({ query: "is:unread", maxResults: badMax }),
      /maxResults must be an integer between 1 and 50/,
    );
  }
  assert.equal(calls.length, 0);

  const summaries = await gmail.searchMessages({ query: "is:unread", maxResults: 5 });
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].from, "bob@example.com");
  assert.equal(summaries[0].subject, "Status update");
  assert.ok(calls[0].url.includes("maxResults=5&q=is%3Aunread"));
});
