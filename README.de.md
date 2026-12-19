<div align="center">

# Aegisora

**Runtime-Sicherheit für KI-Agenten.**

Jede Aktion eines Agenten erhält vor der Ausführung eine Entscheidung: `ALLOW`, `BLOCK` oder `ESCALATE`.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![CI](https://img.shields.io/github/actions/workflow/status/aegisora-ai/aegisora/ci.yml?branch=main&label=CI)](https://github.com/aegisora-ai/aegisora/actions)
[![Release](https://img.shields.io/github/v/release/aegisora-ai/aegisora?label=release)](https://github.com/aegisora-ai/aegisora/releases)

[English](./README.md) · [Fehlerbehebung](./docs/troubleshooting.md) · [Nachweise](./docs/evidence/README.md) · [Richtlinien](./docs/policies.md) · [Sicherheitsrichtlinie](./SECURITY.md) · [Architektur](./docs/ARCHITECTURE.md) · [Bedrohungsmodell](./docs/security/THREAT_MODEL.md) · [Änderungsprotokoll](./CHANGELOG.md) · [Live-Demo](https://www.aegisora.org/) · [Discord](https://discord.gg/8CM3PpQRT5)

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

## Selbst verifizieren

Voraussetzungen: Node.js 22 oder neuer und pnpm 11 (siehe `packageManager` in `package.json`).

```bash
git clone https://github.com/aegisora-ai/aegisora.git
cd aegisora
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

`pnpm test` führt die Runtime-Suite, die Core-Suite (`CORE_TESTS_PASSED=N/N`) und das LangGraph-Beispiel (`EXAMPLE_RESULT=PASS`) aus. Um nur das Beispiel auszuführen:

```bash
pnpm --filter @aegisora/example-langgraph-agent-governance test
```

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
