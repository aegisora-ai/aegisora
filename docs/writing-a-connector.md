# Writing a connector

Use `gmailConnector` (see the Gmail connector source and `docs/connect-gmail.md`) as the reference. A connector takes your API client plus an identity and returns tools that `client.protectTools(...)` wraps with enforcement.

Checklist:

1. **One tool per action.** Reads and writes are separate tools, so policy can treat sending differently from searching.
2. **Least privilege.** Request only the scopes the tools need.
3. **Validate every input** before it reaches the API (types, sizes, header injection in addresses and subjects).
4. **Never put credentials in tool results or errors.**
5. **Safe to resume.** After approval the same input runs again with `{ approvalId }`. Do not depend on state that changes between the first call and the resume.
6. **Name the recipient fields of a tool that sends to email addresses.** Set `recipientFields` in the contract, for example `{ "gmail.send_message": ["to", "cc"] }`, and list the tool in `approvalRequiredTools`. Otherwise the security guard blocks a recipient address next to a word such as `send` or `share`, and no approval is created. The fields must hold lists of plain addresses.
7. **Test the flow:** escalate, approve, resume sends once; reject blocks; changed input is refused. Copy the patterns in `core/packages/sdk/test/connect-approval-controller.test.cjs`.