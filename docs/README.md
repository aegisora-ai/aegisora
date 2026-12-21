# Aegisora documentation

Start with the row that matches what you want to do.

## I want to try it

| Doc | What it covers |
|---|---|
| [Quick Start](./quick-start.md) | Clone, run the runtime suite, run the LangGraph example |
| [Getting Started](./getting-started.md) | Clean-clone onboarding for developers and engineering teams |
| [Installation](./installation.md) | Requirements and workspace packages |
| [Connect quickstart](./connect-quickstart.md) | Human approval flow in front of risky tool calls |
| [Developer adoption (v4.5)](./quickstart/v4.5-developer-adoption.md) | Wrap your tools with the SDK |
| [Troubleshooting](./troubleshooting.md) / [FAQ](./faq.md) | Common problems and answers |

## I want to understand it

| Doc | What it covers |
|---|---|
| [Architecture](./ARCHITECTURE.md) | System design |
| [Runtime lifecycle](./architecture/RUNTIME_LIFECYCLE.md) and [request flow](./architecture/request-flow.md) | How one action moves through the gate |
| [ADR-0001](./adr/0001-runtime-architecture.md) | Why the runtime is built this way |
| [Concepts](./concepts/zero-trust.md) | [Zero trust](./concepts/zero-trust.md), [policy engine](./concepts/policy-engine.md), [human review](./concepts/human-review.md), [binary trap](./concepts/binary-trap.md) |
| [Policies](./policies.md) | Policy cookbook |
| [Plugin system](./PLUGIN_SYSTEM.md) | Extension points |

## I want to adopt or evaluate it

| Doc | What it covers |
|---|---|
| [Adoption guide](./adoption-guide.md) | How a company uses Aegisora |
| [Enterprise approvals](./enterprise-approvals.md) | Separation of duties and approver identity |
| [Launch readiness](./launch-readiness.md) | What is verified and what is not |
| [Evidence index](./evidence/README.md) | Every claim, its test and how to reproduce it |
| [Pilot program](./pilot/README.md) | Free pilot on a real agent workflow |

## I want to review the security posture

| Doc | What it covers |
|---|---|
| [Threat model](./security/THREAT_MODEL.md) | Assets, adversaries, boundaries |
| [Security controls](./security/SECURITY_CONTROLS.md) | Controls in place |
| [Risk register](./security/SECURITY_RISK_REGISTER.md) | Known risks and status |
| [Agent security benchmark](./security/AGENT_SECURITY_BENCHMARK.md) | Benchmark method and results |
| [Compliance readiness](./security/COMPLIANCE_READINESS.md) | What is and is not claimed |
| [Vulnerability management](./security/VULNERABILITY_MANAGEMENT.md) and [incident response](./security/INCIDENT_RESPONSE.md) | Process |
| [Threat cookbook](./security/THREAT_COOKBOOK.md) | Attack scenarios |

## I want to extend or contribute

| Doc | What it covers |
|---|---|
| [Writing a connector](./writing-a-connector.md) | Build a governed integration |
| [Testing](./testing.md) | How the suites are organized |
| [Contributor paths](./growth/CONTRIBUTOR_PATHS.md) | Where to start |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | Rules for pull requests |

Historical material lives in [`archive/`](./archive) and release notes in [`releases/`](./releases).
