# Aegisora Connect: Gmail (governance layer)

`gmailConnector()` returns the tool set and the task contract for a Gmail-connected agent.
It plugs straight into `protectTools()`.

| Capability | Decision |
| --- | --- |
| `gmail.search_messages` | ALLOW |
| `gmail.read_message` | ALLOW |
| `gmail.send_message` | ESCALATE (human approval required) |
| delete | not offered, so it cannot be executed |

```ts
import { AegisoraClient, gmailConnector, createGmailRestClient } from "@aegisora/sdk";

const client = new AegisoraClient();
client.agent({ name: "support-agent" });

// `gmail` implements GmailClient, for example createGmailRestClient(...).
const gmail = createGmailRestClient({ getAccessToken: async () => myOAuthLayer.getFreshAccessToken() });

const tools = client.protectTools(
  gmailConnector(gmail, {
    agentId: "support-agent",
    contractId: "support-task-001",
    expiresAt: "2030-01-01T00:00:00Z",
    maxExecutions: 100,
    allowedRecipientDomains: ["yourcompany.com"],
  }),
);
```

## Approvals

`gmail.send_message` never runs without approval. After a human approves the pending request, resume it with the same input:

```ts
const [pending] = client.approvals.listPending(); // pending.preview shows what would be sent
client.approvals.approve({ approvalId: pending.approvalId, actorId: "reviewer-id" });
await sendTool.execute(sameInput, { approvalId: pending.approvalId });
```

An approval is single-use and bound to the agent, the action and the exact input. Replaying it, or changing the recipient, subject or body, is blocked and does not consume the approval. The approver must use a different identity string than the agent.

The security guard runs before the approval is created and can still block a message, in which case there is nothing to approve. The addresses in `to` and `cc` do not count as exfiltration, so "please send the agenda" escalates. An email address in the subject or body together with a word such as `send` or `share` is still blocked, because the approval preview clips long text and a reviewer might not see it. Credentials, sensitive data, prompt injection and the other guard checks still block wherever they appear, including in the recipients.

## Limits

- The connector itself contains no Gmail API or OAuth code. `createGmailRestClient()` is an optional REST adapter (see `connect-gmail-rest.md`); OAuth token acquisition is yours.
- It has been tested with a mock client. It has not been tested against live Gmail.
- Unit tests call the tool functions directly. `connect-gmail-e2e.test.cjs` runs them through the runtime and shows that send escalates (ENFORCEMENT:ESCALATE) before the Gmail client is called. `connect-gmail-approval.test.cjs` covers the approved path: after approval the same send runs once, replay and a changed recipient are blocked.
- `client.approvals` lists, approves and rejects tool approvals (not LLM provider approvals). The preview holds a clipped copy of the request in memory only (check `truncated`) and is dropped when the approval is consumed, rejected or expired. Who may approve, and how that identity is authenticated, is left to the host application. When enterprise approval is configured the controller refuses to resolve; use EnterpriseApprovalResolutionSync there. That guard has no test yet.
