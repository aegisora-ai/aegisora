<div align="center">

# Aegisora

**Runtime security for AI agents.**

Every agent action gets a decision before it executes: `ALLOW`, `BLOCK` or `ESCALATE`.

<p align="center"><img src="./docs/assets/demo-output.svg" alt="pnpm demo: ALLOW, ESCALATE and BLOCK decisions" width="760"></p>

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/aegisora-ai/aegisora) Try it in your browser: no install, `pnpm demo` runs automatically.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/aegisora-ai/aegisora/ci.yml?branch=main&label=CI)](https://github.com/aegisora-ai/aegisora/actions)
[![Release](https://img.shields.io/github/v/release/aegisora-ai/aegisora?label=release)](https://github.com/aegisora-ai/aegisora/releases)
[![npm](https://img.shields.io/npm/v/@aegisora/sdk?label=%40aegisora%2Fsdk)](https://www.npmjs.com/package/@aegisora/sdk)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/aegisora-ai/aegisora/codeql.yml?branch=main&label=CodeQL)](https://github.com/aegisora-ai/aegisora/security/code-scanning)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/aegisora-ai/aegisora/badge)](https://scorecard.dev/viewer/?uri=github.com/aegisora-ai/aegisora)

[Troubleshooting](./docs/troubleshooting.md) · [FAQ](./docs/faq.md) · [Evidence](./docs/evidence/README.md) · [Policies](./docs/policies.md) · [Python data plane](./docs/python-data-plane.md) · [Security policy](./SECURITY.md) · [Architecture](./docs/ARCHITECTURE.md) · [Threat model](./docs/security/THREAT_MODEL.md) · [Changelog](./CHANGELOG.md) · [Live demo](https://www.aegisora.org/) · [Discord](https://discord.gg/8CM3PpQRT5)

</div>

---

Aegisora sits between an AI agent and the systems it can act on. It evaluates a tool call before it runs, applies policy, permissions and risk checks, and records the outcome as audit evidence.

| Decision | Meaning |
|---|---|
| `ALLOW` | The action satisfies policy and may run. |
| `BLOCK` | The action violates policy and must not run. |
| `ESCALATE` | The action needs review before it can run. |

```text
Agent --> tool call --> Aegisora (identity, policy, permission, risk) --> decision --> execution --> audit evidence
```

## What is in this repository

- A runtime enforcement gate that decides before provider and tool execution.
- An enterprise approval registry and runtime approval engine. A requester cannot approve their own request (separation of duties).
- An evidence ledger and audit trail for decisions.
- A security test suite, an agent security benchmark and a runnable LangGraph example.

The hosted dashboard at aegisora.org is developed in a separate repository. The tests listed here do not cover it.

## Protect a tool in a few lines

```bash
npm install @aegisora/sdk
```

Save the snippet below as `quickstart.mjs` and run `node quickstart.mjs` (Node.js 22 or later).

```js
import { AegisoraClient } from "@aegisora/sdk";

const client = new AegisoraClient();
const agentId = "support";
client.agent({ name: agentId });

const [lookup] = client.protectTools({
  agentId,
  contract: { contractId: "ticket-42", agentId, allowedTools: ["crm.lookup"] },
  tools: [{
    name: "crm.lookup",
    description: "Look up a customer by ID.",
    execute({ customerId }) { return customerId === "c42" ? "Ada" : "Unknown customer"; },
  }],
});

console.log(await lookup.execute({ customerId: "c42" })); // Ada
```

Give your agent the returned wrapper, never the raw handler. A tool outside `allowedTools` is rejected before it runs, and adding `approvalRequiredTools: ["crm.lookup"]` to the contract makes the call reject with `ENFORCEMENT:ESCALATE` until a human approves. Details: [SDK README](./core/packages/sdk/README.md), [docs index](./docs/README.md).
<!-- aegisora:demo-start -->
## See it work

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm demo
```

This is real output from [`examples/quickstart/demo.cjs`](./examples/quickstart/demo.cjs). The refund tool and the out-of-contract tool never execute.

```text
AEGISORA DEMO: runtime decisions before execution

1. crm.lookup (in contract)          ALLOW    -> {"customerId":"customer-42","status":"active"}
2. payments.refund (needs approval)  DENIED   -> [ENFORCEMENT:ESCALATE] Execution requires permission review.
3. crm.lookup again                  ALLOW    -> {"customerId":"customer-43","status":"active"}
4. crm.lookup over maxExecutions     DENIED   -> [ENFORCEMENT:BLOCK] Task contract execution limit reached: support-task-v1
5. db.drop (outside contract)        DENIED   -> Tool is not permitted by task contract: db.drop

crm.lookup executions                2
payments.refund executions           0
db.drop executions                   0
DEMO_RESULT=PASS
```

### Add it to your agent

```js
const { AegisoraClient } = require("@aegisora/sdk");

const aegisora = new AegisoraClient();
aegisora.agent({ name: "my-agent" });

const [lookup] = aegisora.protectTools({
  agentId: "my-agent",
  contract: { contractId: "task-1", agentId: "my-agent", allowedTools: ["crm.lookup"], maxExecutions: 5 },
  tools: [{ name: "crm.lookup", description: "Read one record.", async execute(input) { return { id: input.id }; } }],
});

await lookup.execute({ id: "customer-42" }); // governed call
```

Any tool not listed in `allowedTools` is rejected when it is registered. Tools in `approvalRequiredTools` stop at `ESCALATE` until a named human approves.
<!-- aegisora:demo-end -->
## Verify it yourself

Requirements: Node.js 22 or later and pnpm 11 (see `packageManager` in `package.json`).

```bash
git clone https://github.com/aegisora-ai/aegisora.git
cd aegisora
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

`pnpm test` runs the runtime suite, the core suite (`CORE_TESTS_PASSED=N/N`) and the [LangGraph example](./examples/langgraph-agent-governance) (`EXAMPLE_RESULT=PASS`). To run only the example:

```bash
pnpm --filter @aegisora/example-langgraph-agent-governance test
```

For Python, the [CrewAI example](./examples/crewai-agent-governance) runs a crew against the Python data plane.

Each claim, the test behind it and the command to reproduce it are listed in the [evidence index](./docs/evidence/README.md).

## Canonical control plane (5.0, opt-in)

An additional governance check for eligible ALLOW decisions. It is **off by default**.

- Fingerprints the execution intent and detects changes to it.
- Does not let a BLOCK or ESCALATE result be downgraded.
- Finalizes enterprise evidence as a new immutable revision and rejects duplicate finalization.

Enable it with `configureCanonicalExecutionControlPlane()`. See the [runtime tests](core/packages/runtime/test/5.0-02-canonical-control-plane-runtime.test.ts) for a working configuration.

Upgrading from 4.5? Read the breaking changes in the [changelog](CHANGELOG.md).

## Connect: governed Gmail (4.5)

Connect lets an agent use a real tool under the execution boundary. Search and read run without approval. Sending requires approval from a named human, and an approval resumes exactly one request. There is no delete capability. See the [adoption guide](./docs/adoption-guide.md) and [launch readiness](./docs/launch-readiness.md) for what is verified and what is not.

## Providers

Adapters in the runtime source: OpenAI, Anthropic, Gemini and Groq.

Choose the provider and model for `agent.run()` when creating the agent. OpenAI and its default model are used when they are omitted, and the gateway still applies enforcement to every provider.

```js
const client = new AegisoraClient();
const agent = client.agent({
  name: "support",
  provider: "groq",
  model: "openai/gpt-oss-20b",
});
```

Verified against the real APIs so far: Gemini and Groq. OpenAI and Anthropic were skipped in the live matrix. See the [pilot evidence report](./docs/evidence/PILOT-EVIDENCE-20261020-235739.md).

## Packages

| Package | Purpose |
|---|---|
| `@aegisora/core` | Core types, enterprise approvals, evidence ledger |
| `@aegisora/runtime` | Runtime governance engine and enforcement gate |

Other packages live in [`core/packages`](./core/packages): audit, observability, plugins, policy-engine, sdk, security-engine and storage.

## Limits

Read this before relying on Aegisora.

- No independent security audit or certification. We make no SOC 2, ISO/IEC 27001, HIPAA or GDPR claim. See [compliance readiness](./docs/security/COMPLIANCE_READINESS.md).
- Results are produced by the maintainers. Nothing here has been independently verified yet.
- The prompt-injection guard is pattern-based. Paraphrased payloads can bypass it, and broad patterns can block harmless text.
- Rate limiting is in-memory and per gate instance. It resets on restart.
- In the live provider matrix, `ESCALATE` is triggered by a caller-supplied review flag, not by automatic detection.
- The vehicle-security scenario suite is partly executed: see [`mobility/README.md`](./mobility/README.md) for what ran and what did not.

## Security

Report vulnerabilities privately by following [SECURITY.md](./SECURITY.md). Do not open public issues for security-sensitive findings.

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md). Tests are required for security-sensitive changes.

Security researchers: [Challenge #28, break the agent execution boundary](https://github.com/aegisora-ai/aegisora/issues/28). Other work is tracked in [Issues](https://github.com/aegisora-ai/aegisora/issues). Questions go to [Discord](https://discord.gg/8CM3PpQRT5).

## Pilot program

Companies can test Aegisora on a real agent workflow in a free pilot. See [docs/pilot](./docs/pilot/README.md).

## License

[MIT](./LICENSE)

## Star history

[![Star History Chart](https://api.star-history.com/svg?repos=aegisora-ai/aegisora&type=Date)](https://star-history.com/#aegisora-ai/aegisora&Date)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=aegisora-ai/aegisora)](https://github.com/aegisora-ai/aegisora/graphs/contributors)
