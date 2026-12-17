import type { WorkspaceId } from "../access";
import type { RegisteredAgent } from "../agents";
import type { AuthorityAwareExecutionDecision } from "../authority-aware-execution-control";
import type { ControlDecision } from "../control";
import type { ContinuitySealVerification } from "../continuity-seal";

/**
 * Canonical resource categories supported by the 5.0 intent contract.
 * The first three map directly to the existing runtime EnforcementRequest.
 * The remaining categories reserve explicit intent types for governed
 * recursive changes without granting those capabilities by themselves.
 */
export type CanonicalExecutionResourceType =
  | "tool"
  | "provider"
  | "agent"
  | "code"
  | "authority"
  | "policy"
  | "runtime";

/**
 * Input used by the trusted runtime adapter to create an immutable intent.
 * `input` is fingerprinted and is deliberately not copied into the intent.
 */
export interface CanonicalExecutionIntentInput {
  readonly workspaceId: WorkspaceId;
  readonly agentId: string;
  readonly requestId: string;
  readonly executionId: string;
  readonly traceId: string;
  readonly decisionId: string;
  readonly action: string;
  readonly resourceType: CanonicalExecutionResourceType;
  readonly resource: string;
  readonly tool: string;
  readonly input: unknown;
  readonly createdAt?: string;
}

/** Current execution fields re-read at the decision boundary. */
export type CanonicalExecutionIntentCurrentState = Omit<
  CanonicalExecutionIntentInput,
  "createdAt"
>;

/**
 * Immutable, data-minimized representation of one exact execution request.
 * The hashes are integrity fingerprints, not digital signatures.
 */
export interface CanonicalExecutionIntent {
  readonly version: "1";
  readonly workspaceId: WorkspaceId;
  readonly agentId: string;
  readonly requestId: string;
  readonly executionId: string;
  readonly traceId: string;
  readonly decisionId: string;
  readonly action: string;
  readonly resourceType: CanonicalExecutionResourceType;
  readonly resource: string;
  readonly tool: string;
  readonly inputHash: string;
  readonly createdAt: string;
  readonly intentHash: string;
}

export type CanonicalExecutionIntentVerification =
  | {
      readonly valid: true;
      readonly code: "VALID";
      readonly intentHash: string;
    }
  | {
      readonly valid: false;
      readonly code:
        | "INTENT_TAMPERED"
        | "INTENT_MISMATCH"
        | "INVALID_INTENT";
      readonly reason: string;
      readonly intentHash: string;
    };

export type CanonicalExecutionFailureCode =
  | "INTENT_TAMPERED"
  | "INTENT_MISMATCH"
  | "INVALID_INTENT"
  | "INVALID_GOVERNANCE_DATA"
  | "IDENTITY_BINDING_MISMATCH"
  | "AGENT_NOT_ACTIVE"
  | "CONTROL_BINDING_MISMATCH"
  | "RISK_BINDING_MISMATCH"
  | "RISK_SCORE_INVALID"
  | "RISK_ASSESSMENT_INVALID"
  | "POLICY_BINDING_MISMATCH"
  | "CONTROL_DECISION_MISMATCH"
  | "AUTHORITY_BINDING_MISMATCH"
  | "AUTHORITY_BLOCK"
  | "AUTHORITY_ESCALATION"
  | "CONTINUITY_REQUIRED"
  | "CONTINUITY_INVALID"
  | "GOVERNANCE_BLOCK"
  | "GOVERNANCE_ESCALATION";

export type CanonicalExecutionDecisionReasonCode =
  | CanonicalExecutionFailureCode
  | "GOVERNANCE_ALLOW";

export interface CanonicalExecutionControlPlaneInput {
  readonly intent: CanonicalExecutionIntent;
  readonly current: CanonicalExecutionIntentCurrentState;
  readonly agent: RegisteredAgent;
  readonly controlDecision: ControlDecision;
  readonly authorityDecision: AuthorityAwareExecutionDecision;
  readonly requireContinuitySeal?: boolean;
  readonly continuityVerification?: ContinuitySealVerification;
}

/**
 * A canonical decision envelope correlating the existing core decisions.
 * It does not execute tools or providers; enforcement remains in runtime.
 */
export interface CanonicalExecutionDecision {
  readonly requestId: string;
  readonly workspaceId: string;
  readonly agentId: string;
  readonly executionId: string;
  readonly traceId: string;
  readonly decisionId: string;
  readonly intentHash: string;
  readonly decision: "ALLOW" | "BLOCK" | "ESCALATE";
  readonly reasonCode: CanonicalExecutionDecisionReasonCode;
  readonly reason: string;
  readonly riskAssessmentId?: string;
  readonly policyId?: string;
  readonly policyVersionId?: string;
  readonly authoritySnapshotId?: string;
  readonly decidedAt: string;
}