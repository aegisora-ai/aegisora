# Enterprise approvals

## What is guaranteed

- Risky tool calls are stopped by the enforcement gate until a human decides.
- An approval is bound to a hash of the full request. Changing the request invalidates the approval.
- The binding hash is versioned (`ahs1:`). It hashes every own data property of the request, including non-enumerable fields. Accessor properties and symbol keys fail closed instead of being hashed, and `Set`/`Map` ordering is locale-independent.
- The approval controller (`client.approvals`) can only list, get, approve and reject. It cannot create, consume or expire approvals. Returned records are copies.
- The agent identity cannot approve its own request (separation of duties).
- With an approver verifier configured, the approver identity is taken from a signed, expiring credential, not from a field the caller types.

## Approver credentials

`createHmacApproverVerifier` issues and verifies HMAC-SHA256 signed credentials with an expiry and an optional allow-list of approvers.

- Keep the secret outside the agent process, at least 32 characters.
- Credentials are not single-use. They are valid until they expire, so keep the TTL short (default 15 minutes).
- For SSO/OIDC, implement `ApproverVerifier` (`verify(credential)` returns `{ actorId, expiresAt }`) and map your verified token to an actor id.
- `client.useApproverVerifier()` is for the host application. Never expose it to the agent.

## Previews

The reviewer sees a clipped copy of the request. It is kept in memory only, never written to the approval store, and dropped when the approval is consumed, rejected or expired. Screenshots and logs of an approval screen contain the request content, so treat them accordingly.

## Persistence

Approvals are held in memory by default. Pass a store to `AgentRuntime` to keep them across restarts:

```ts
import {
  AgentRuntime,
  FileApprovalStore,
} from "@aegisora/runtime";

const runtime = new AgentRuntime({
  approvalStore: new FileApprovalStore(
    "./data/approvals.jsonl",
  ),
});
```

`FileApprovalStore` is an append-only JSON Lines store. The file is replayed on startup and the last record for an approval id wins, so updates do not rewrite earlier evidence. Invalid JSON or invalid records fail closed instead of being skipped.

The one exception is an incomplete last line without a trailing newline, which is what a crash during a write leaves behind. It is ignored on startup and removed by the next write, so that approval keeps its previous status. Each write is flushed with fsync before it returns, and a tool runs only after its approval is stored as consumed, so an incomplete "consumed" record means the tool did not run.

The store is intended for a single runtime process. It does not provide cross-process locking.

Only approval records are persisted. Previews stay memory-only by design, so after a restart `listPending()` returns the pending approvals without request previews. The host should keep its own request record if it needs to show the same preview again.

## Enterprise approval mode

When enterprise approval is configured, the controller refuses to approve or reject (`[ENFORCEMENT:BLOCK]`). Resolve approvals through `EnterpriseApprovalResolutionSync` instead. This guard is covered by a test against the controller; an end-to-end test with a real enterprise configuration still needs that configuration.

## Scope

Tool approvals only. LLM provider approvals use a separate engine and are not part of this controller.