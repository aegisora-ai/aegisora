import {
  CanonicalExecutionControlPlane,
  CanonicalExecutionIntentEngine,
  workspaceId as toWorkspaceId,
} from "@aegisora/core";

import type {
  AuthorityAwareExecutionDecision,
  CanonicalExecutionDecision,
  CanonicalExecutionIntent,
  CanonicalExecutionIntentCurrentState,
  ControlDecision,
  ContinuitySeal,
  ContinuitySealVerification,
  RegisteredAgent,
  WorkspaceId,
} from "@aegisora/core";

import type {
  EnforcementRequest,
  EnforcementThreat,
} from "./types";

export type CanonicalRuntimeRequest = Pick<
  EnforcementRequest,
  "agentId" | "resourceType" | "tool" | "action" | "input"
>;

export interface CanonicalRuntimeGovernanceSnapshot {
  readonly agent: RegisteredAgent;
  readonly controlDecision: ControlDecision;
  readonly authorityDecision: AuthorityAwareExecutionDecision;
  readonly requireContinuitySeal?: boolean;
  readonly continuityVerification?: ContinuitySealVerification;
}

export interface CanonicalRuntimeControlPlaneContext {
  readonly request: Readonly<CanonicalRuntimeRequest>;
  readonly workspaceId: WorkspaceId;
  readonly requestId: string;
  readonly executionId: string;
  readonly traceId: string;
  readonly decisionId: string;
  readonly intent: CanonicalExecutionIntent;
  readonly current: CanonicalExecutionIntentCurrentState;
  readonly runtimeRiskScore: number;
  readonly runtimeThreats: readonly EnforcementThreat[];
  readonly continuitySeal?: ContinuitySeal;
}

/**
 * Trusted integration contract between the runtime and enterprise governance.
 * Implementations must resolve RegisteredAgent, immutable policy/risk decision,
 * and authority evidence from trusted registries/services, never request metadata.
 */
export interface CanonicalRuntimeControlPlaneConfig {
  readonly resolveWorkspaceId: (
    request: Readonly<CanonicalRuntimeRequest>,
  ) => string | WorkspaceId;
  readonly resolveGovernance: (
    context: CanonicalRuntimeControlPlaneContext,
  ) => CanonicalRuntimeGovernanceSnapshot | Promise<CanonicalRuntimeGovernanceSnapshot>;
}

export interface CanonicalRuntimeControlPlaneEvaluationInput {
  readonly request: EnforcementRequest;
  readonly requestId: string;
  readonly executionId: string;
  readonly traceId: string;
  readonly decisionId: string;
  readonly runtimeRiskScore: number;
  readonly runtimeThreats: readonly EnforcementThreat[];
  readonly continuitySeal?: ContinuitySeal;
}

/**
 * Creates and evaluates the canonical intent at the trusted runtime boundary.
 * This adapter does not execute side effects; EnforcementGate remains the only
 * component allowed to turn an ALLOW into execution.
 */
export class CanonicalExecutionControlPlaneRuntime {
  private readonly intents = new CanonicalExecutionIntentEngine();
  private readonly controlPlane = new CanonicalExecutionControlPlane();

  constructor(private readonly config: CanonicalRuntimeControlPlaneConfig) {
    if (!config || typeof config.resolveWorkspaceId !== "function" ||
        typeof config.resolveGovernance !== "function") {
      throw new Error("Canonical runtime control plane requires trusted workspace and governance resolvers.");
    }
  }

  async evaluate(
    input: CanonicalRuntimeControlPlaneEvaluationInput,
  ): Promise<CanonicalExecutionDecision> {
    if (!Number.isFinite(input.runtimeRiskScore) ||
        input.runtimeRiskScore < 0 || input.runtimeRiskScore > 100) {
      throw new Error("Runtime risk score is invalid; canonical evaluation failed closed.");
    }

    // Strip caller metadata before any trusted resolver sees the request.
    const request: Readonly<CanonicalRuntimeRequest> = Object.freeze({
      agentId: input.request.agentId,
      resourceType: input.request.resourceType,
      tool: input.request.tool,
      action: input.request.action,
      input: input.request.input,
    });

    const canonicalWorkspaceId = toWorkspaceId(
      this.config.resolveWorkspaceId(request),
    );
    const createdAt = new Date().toISOString();

    const current: CanonicalExecutionIntentCurrentState = Object.freeze({
      workspaceId: canonicalWorkspaceId,
      agentId: request.agentId,
      requestId: input.requestId,
      executionId: input.executionId,
      traceId: input.traceId,
      decisionId: input.decisionId,
      action: request.action,
      resourceType: request.resourceType,
      resource: request.tool,
      tool: request.tool,
      input: request.input,
    });

    const intent = this.intents.create({ ...current, createdAt });
    const runtimeThreats = Object.freeze(
      input.runtimeThreats.map((threat) => Object.freeze({ ...threat })),
    );

    const snapshot = await this.config.resolveGovernance(Object.freeze({
      request,
      workspaceId: canonicalWorkspaceId,
      requestId: input.requestId,
      executionId: input.executionId,
      traceId: input.traceId,
      decisionId: input.decisionId,
      intent,
      current,
      runtimeRiskScore: input.runtimeRiskScore,
      runtimeThreats,
      continuitySeal: input.continuitySeal,
    }));

    if (!snapshot || !snapshot.agent || !snapshot.controlDecision?.risk ||
        !snapshot.authorityDecision) {
      throw new Error("Trusted governance resolver returned an incomplete canonical snapshot.");
    }

    // The enterprise assessment may be stricter, but must never lower runtime risk.
    if (snapshot.controlDecision.risk.score < input.runtimeRiskScore) {
      throw new Error("Canonical risk assessment is lower than the runtime risk score.");
    }

    return this.controlPlane.evaluate({
      intent,
      current,
      agent: snapshot.agent,
      controlDecision: snapshot.controlDecision,
      authorityDecision: snapshot.authorityDecision,
      requireContinuitySeal: snapshot.requireContinuitySeal,
      continuityVerification: snapshot.continuityVerification,
    });
  }
}