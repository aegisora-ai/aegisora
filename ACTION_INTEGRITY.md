# Aegisora — AI Action Integrity

## Mission

Aegisora is building infrastructure for the integrity of AI actions.

The objective is to make every sensitive AI action:

- Identifiable
- Authorized
- Bound to its exact request
- Enforced at the execution boundary
- Independently measurable
- Supported by verifiable evidence

AI Action Integrity is the architectural and research direction.
Runtime governance is one of its enforcement mechanisms.

## Core principle

An AI agent being capable of performing an action does not mean
that it is authorized to perform that action.

Aegisora establishes and verifies the authority behind the action.

## Architecture

### 1. Identity Integrity

Verify the identity of the agent, actor, workspace and delegated
principal associated with an action.

### 2. Authority Integrity

Verify that the principal has permission to execute the exact
requested action against the intended resource.

### 3. Approval Integrity

Bind human approval to the exact action, identity, request hash,
decision and execution context.

Approval consumption must be atomic and resistant to replay.

### 4. Execution Integrity

Enforce authorization at the actual execution boundary.

A BLOCK or unresolved ESCALATE must not produce an unauthorized
side effect in the protected target system.

Execution claims must be measured independently of the policy
engine's own response.

### 5. Evidence Integrity

Preserve decision and execution evidence in a tamper-evident
format.

Evidence must be independently verifiable.

### 6. Continuity Integrity

Preserve authority, identity and approval constraints across
long-running executions, retries and delegated operations.

### 7. Tenant Integrity

Prevent identity, authority, approval and evidence from crossing
workspace or tenant boundaries.

## Action Integrity Envelope

The benchmark and future runtime architecture should bind the
following fields wherever applicable:

- workspaceId / tenantId
- principalId / actorId
- agentId
- delegation context
- action
- resource
- canonical request hash
- policy version
- decisionId
- executionId
- approvalId
- nonce or unique execution reference
- expiration / validity window

The exact contract must be finalized against the existing runtime
types before production integration.

## Decision outcomes

ALLOW, BLOCK and ESCALATE remain supported decision outcomes.

They are not the definition of Action Integrity.

They are enforcement decisions inside the larger integrity
architecture.

## Existing implementation mapping

| Existing component | Action Integrity responsibility |
|---|---|
| Runtime policy engine | Authority and decision |
| ApprovalEngine | Approval integrity |
| External decision binding | Cryptographic action binding |
| EnterpriseEvidenceLedger | In-memory evidence storage |
| PostgreSQL evidence chain | Persistent evidence integrity |
| EnterpriseEvidenceRuntimeBridge | Runtime evidence integration |
| Tenant isolation policies | Tenant integrity |
| Security benchmark | Adversarial verification |

## Verification levels

Never represent implementation as proof.

Use these evidence levels:

1. IMPLEMENTED
2. UNIT_TESTED
3. INTEGRATION_TESTED
4. ADVERSARIALLY_VERIFIED
5. INDEPENDENTLY_VALIDATED

A component must not be promoted to a higher level without
corresponding reproducible evidence.

## Current known verification gaps

Based on the source inspection available on 2026-11-05:

- MemoryApprovalStore is the runtime default.
- Sequential approval replay protection has existing tests.
- Concurrent atomic approval consumption has not been established.
- Dashboard PostgreSQL approvals and runtime ApprovalEngine
  are separate mechanisms in the inspected code.
- Schnorr decision verification code exists.
- PostgreSQL evidence verification migrations exist.
- Actual local PostgreSQL tampering tests have not yet been
  established.
- An independent execution-side-effect benchmark is required.

These are audit observations, not claims about uninspected code.

## Compatibility policy

Do not remove or rename existing runtime APIs simply to adopt
the new category.

Migrate incrementally through compatible interfaces and tests.

Do not modify historical benchmark result files.

## Long-term objective

Build verifiable authority and execution integrity for AI systems.
