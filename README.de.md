<div align="center">

# Aegisora

**Runtime-Sicherheit für KI-Agenten.**

Jede Aktion eines Agenten erhält vor der Ausführung eine Entscheidung: `ALLOW`, `BLOCK` oder `ESCALATE`.

<p align="center"><img src="./docs/assets/demo-output.svg" alt="pnpm demo: ALLOW-, ESCALATE- und BLOCK-Entscheidungen" width="760"></p>

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/aegisora-ai/aegisora) Im Browser ausprobieren: keine Installation, `pnpm demo` wird automatisch ausgeführt.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/aegisora-ai/aegisora/ci.yml?branch=main&label=CI)](https://github.com/aegisora-ai/aegisora/actions)
[![Release](https://img.shields.io/github/v/release/aegisora-ai/aegisora?label=release)](https://github.com/aegisora-ai/aegisora/releases)
[![npm](https://img.shields.io/npm/v/@aegisora/sdk?label=%40aegisora%2Fsdk)](https://www.npmjs.com/package/@aegisora/sdk)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/aegisora-ai/aegisora/codeql.yml?branch=main&label=CodeQL)](https://github.com/aegisora-ai/aegisora/security/code-scanning)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/aegisora-ai/aegisora/badge)](https://scorecard.dev/viewer/?uri=github.com/aegisora-ai/aegisora)

[English](./README.md) · [Fehlerbehebung](./docs/troubleshooting.md) · [FAQ](./docs/faq.md) · [Nachweise](./docs/evidence/README.md) · [Richtlinien](./docs/policies.md) · [Python-Datenebene](./docs/python-data-plane.md) · [Sicherheitsrichtlinie](./SECURITY.md) · [Architektur](./docs/ARCHITECTURE.md) · [Bedrohungsmodell](./docs/security/THREAT_MODEL.md) · [Änderungsprotokoll](./CHANGELOG.md) · [Live-Demo](https://www.aegisora.org/) · [Discord](https://discord.gg/8CM3PpQRT5)

</div>

---

Aegisora sitzt zwischen einem KI-Agenten und den Systemen, auf denen er agieren kann. Es bewertet einen Tool-Aufruf vor seiner Ausführung, wendet Richtlinien, Berechtigungen und Risikoprüfungen an und protokolliert das Ergebnis als Audit-Nachweis.

| Entscheidung | Bedeutung |
|---|---|
| `ALLOW` | Die Aktion erfüllt die Richtlinie und darf ausgeführt werden. |
| `BLOCK` | Die Aktion verstößt gegen die Richtlinie und darf nicht ausgeführt werden. |
| `ESCALATE` | Die Aktion muss geprüft werden, bevor sie ausgeführt werden kann. |

```text
Agent --> tool call --> Aegisora (identity, policy, permission, risk) --> decision --> execution --> audit evidence
```

## Was dieses Repository enthält

- Ein Runtime-Enforcement-Gate, das vor der Ausführung von Providern und Tools entscheidet.
- Ein Enterprise-Genehmigungsregister und eine Runtime-Genehmigungs-Engine. Ein Antragsteller kann seinen eigenen Antrag nicht genehmigen (Funktionstrennung).
- Ein Nachweis-Ledger und einen Audit-Trail für Entscheidungen.
- Eine Sicherheits-Test-Suite, einen Agent-Sicherheits-Benchmark und ein ausführbares LangGraph-Beispiel.

Das gehostete Dashboard unter aegisora.org wird in einem separaten Repository entwickelt. Die hier aufgeführten Tests decken es nicht ab.

## Ein Tool in wenigen Zeilen schützen

```bash
npm install @aegisora/sdk
```

Speichere den Ausschnitt unten als `quickstart.mjs` und führe `node quickstart.mjs` aus (Node.js 22 oder neuer).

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

Geben Sie Ihrem Agenten den zurückgegebenen Wrapper, niemals den rohen Handler. Ein Tool außerhalb von `allowedTools` wird abgelehnt, bevor es ausgeführt wird; mit `approvalRequiredTools: ["crm.lookup"]` im Vertrag wird der Aufruf mit `ENFORCEMENT:ESCALATE` abgelehnt, bis ein Mensch ihn genehmigt. Details: [SDK-README](./core/packages/sdk/README.md), [Dokumentationsindex](./docs/README.md).
<!-- aegisora:demo-start -->
## In Aktion sehen

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm demo
```

Dies ist die echte Ausgabe von [`examples/quickstart/demo.cjs`](./examples/quickstart/demo.cjs). Das Refund-Tool und das Tool außerhalb des Vertrags werden nie ausgeführt.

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

### In Ihren Agenten integrieren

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

Jedes Tool, das nicht in `allowedTools` aufgeführt ist, wird bei der Registrierung abgelehnt. Tools in `approvalRequiredTools` bleiben bei `ESCALATE`, bis eine benannte Person sie genehmigt.
<!-- aegisora:demo-end -->
## Selbst verifizieren

Voraussetzungen: Node.js 22 oder neuer und pnpm 11 (siehe `packageManager` in `package.json`).

```bash
git clone https://github.com/aegisora-ai/aegisora.git
cd aegisora
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

`pnpm test` führt die Runtime-Suite, die Core-Suite (`CORE_TESTS_PASSED=N/N`) und das [LangGraph-Beispiel](./examples/langgraph-agent-governance) (`EXAMPLE_RESULT=PASS`) aus. Um nur das Beispiel auszuführen:

```bash
pnpm --filter @aegisora/example-langgraph-agent-governance test
```

Für Python führt das [CrewAI-Beispiel](./examples/crewai-agent-governance) eine Crew gegen die Python-Datenebene aus.

Jede Behauptung, der dahinterstehende Test und der Befehl zur Reproduktion sind im [Nachweis-Index](./docs/evidence/README.md) aufgeführt.

## Kanonische Control Plane (5.0, Opt-in)

Eine zusätzliche Governance-Prüfung für berechtigte ALLOW-Entscheidungen. Sie ist **standardmäßig deaktiviert**.

- Sie erstellt einen Fingerabdruck der Ausführungsabsicht und erkennt Änderungen daran.
- Sie lässt nicht zu, dass ein BLOCK- oder ESCALATE-Ergebnis herabgestuft wird.
- Sie schließt Enterprise-Nachweise als neue unveränderliche Revision ab und lehnt doppelte Abschlüsse ab.

Aktivieren Sie sie mit `configureCanonicalExecutionControlPlane()`. Eine funktionierende Konfiguration finden Sie in den [Runtime-Tests](core/packages/runtime/test/5.0-02-canonical-control-plane-runtime.test.ts).

Upgrade von 4.5? Lesen Sie die Breaking Changes im [Änderungsprotokoll](CHANGELOG.md).

## Connect: kontrolliertes Gmail (4.5)

Connect ermöglicht einem Agenten, ein echtes Tool innerhalb der Ausführungsgrenze zu nutzen. Suche und Lesen laufen ohne Genehmigung. Das Senden erfordert die Genehmigung durch eine benannte Person, und eine Genehmigung setzt genau eine Anfrage fort. Es gibt keine Löschfunktion. Was verifiziert ist und was nicht, finden Sie im [Adoption Guide](./docs/adoption-guide.md) und in der [Launch Readiness](./docs/launch-readiness.md).

## Provider

Adapter im Runtime-Quellcode: OpenAI, Anthropic, Gemini und Groq.

Bisher gegen die echten APIs verifiziert: Gemini und Groq. OpenAI und Anthropic wurden in der Live-Matrix übersprungen. Siehe den [Pilot-Nachweisbericht](./docs/evidence/PILOT-EVIDENCE-20261020-235739.md).

## Pakete

| Paket | Zweck |
|---|---|
| `@aegisora/core` | Core-Typen, Enterprise-Genehmigungen, Nachweis-Ledger |
| `@aegisora/runtime` | Runtime-Governance-Engine und Enforcement-Gate |

Weitere Pakete befinden sich in [`core/packages`](./core/packages): audit, observability, plugins, policy-engine, sdk, security-engine und storage.

## Grenzen

Lesen Sie dies, bevor Sie sich auf Aegisora verlassen.

- Kein unabhängiges Sicherheitsaudit und keine Zertifizierung. Wir erheben keinen Anspruch auf SOC 2, ISO/IEC 27001, HIPAA oder DSGVO-Konformität. Siehe [Compliance Readiness](./docs/security/COMPLIANCE_READINESS.md).
- Die Ergebnisse werden von den Maintainern erstellt. Nichts davon wurde bisher unabhängig verifiziert.
- Der Prompt-Injection-Schutz arbeitet musterbasiert. Umformulierte Payloads können ihn umgehen, und breite Muster können harmlosen Text blockieren.
- Rate Limiting erfolgt im Arbeitsspeicher und pro Gate-Instanz. Es wird bei einem Neustart zurückgesetzt.
- In der Live-Provider-Matrix wird `ESCALATE` durch ein vom Aufrufer übergebenes Review-Flag ausgelöst, nicht durch automatische Erkennung.
- Die Vehicle-Security-Szenario-Suite ist teilweise ausgeführt: Was ausgeführt wurde und was nicht, steht in [`mobility/README.md`](./mobility/README.md).

## Sicherheit

Melden Sie Schwachstellen vertraulich gemäß [SECURITY.md](./SECURITY.md). Öffnen Sie keine öffentlichen Issues für sicherheitsrelevante Funde.

## Mitwirken

Lesen Sie [CONTRIBUTING.md](./CONTRIBUTING.md). Für sicherheitsrelevante Änderungen sind Tests erforderlich.

Sicherheitsforscher: [Challenge #28 – die Ausführungsgrenze des Agenten durchbrechen](https://github.com/aegisora-ai/aegisora/issues/28). Weitere Arbeiten werden in den [Issues](https://github.com/aegisora-ai/aegisora/issues) verfolgt. Fragen gehen an [Discord](https://discord.gg/8CM3PpQRT5).

## Pilotprogramm

Unternehmen können Aegisora in einem kostenlosen Pilotprojekt an einem echten Agenten-Workflow testen. Siehe [docs/pilot](./docs/pilot/README.md).

## Lizenz

[MIT](./LICENSE)

## Star-Verlauf

[![Star History Chart](https://api.star-history.com/svg?repos=aegisora-ai/aegisora&type=Date)](https://star-history.com/#aegisora-ai/aegisora&Date)

## Mitwirkende

[![Contributors](https://contrib.rocks/image?repo=aegisora-ai/aegisora)](https://github.com/aegisora-ai/aegisora/graphs/contributors)
