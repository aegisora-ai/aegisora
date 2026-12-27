import type {
  EnterpriseApprovalRuntimeConfig,
} from "../enforcement/types";

import type {
  EnterpriseEntitlementRuntimeConfig,
} from "../enforcement/enterprise-entitlement-bridge";
import type {
  EnterpriseEvidenceRuntimeConfig,
} from "../enforcement/enterprise-evidence-bridge";

import {
  EnterpriseUsageRuntimeBridge,
} from "../enforcement/enterprise-usage-bridge";

import type {
  EnterpriseUsageRuntimeConfig,
} from "../enforcement/enterprise-usage-bridge";
import { ProviderRouter } from "./provider-router";
import type { ProviderName } from "./provider-router";

import { ProviderManager } from "./provider-manager";

import type {
  BaseProvider,
  ProviderRequest,
  ProviderResponse,
} from "./base-provider";

import { EnforcementGate } from "../enforcement";

import {
  ApprovalEngine,
} from "../approval";

import { RuntimeContext } from "../context/runtime-context";

import {
  AuthorityAwareRuntimeDecisionAdapter,
  EnterpriseRuntimeExecutionGate,
  workspaceId,
} from "@aegisora/core";

import type {
  AuthorityAwareRuntimeContextProvider,
  RuntimeExecutionRequest,
  WorkspaceId,
} from "@aegisora/core";

import {
  PermissionEngine
} from "../permissions";

import type {
  ProviderRuntimeContext,
} from "../types/context";

export interface ProviderExecutionRequest {
  agentId: string;

  provider?: ProviderName;

  request: Partial<ProviderRequest> & {
    prompt: string;
  };

  metadata?: Record<string, unknown>;

  context?: ProviderRuntimeContext;
}

/**
 * 4.0-12C trusted provider authority binding.
 *
 * Authority state MUST come from trusted runtime integration.
 * Caller metadata is never used as an authority source.
 *
 * resolveWorkspaceId() is trusted runtime code responsible for
 * resolving the canonical workspace boundary for the execution.
 *
 * contextProvider resolves the authority snapshot used by
 * AuthorityAwareExecutionControlEngine through the core runtime
 * adapter.
 */
export interface AuthorityAwareProviderRuntimeConfig {
  readonly contextProvider:
    AuthorityAwareRuntimeContextProvider;

  readonly resolveWorkspaceId: (
    request: ProviderExecutionRequest,
  ) => WorkspaceId;
}

export class ProviderExecutionGateway {

  private readonly enforcement: EnforcementGate;
  private readonly approvalEngine: ApprovalEngine;

    private enterpriseUsageBridge?: EnterpriseUsageRuntimeBridge;

    private readonly router: ProviderRouter;

  private readonly manager: ProviderManager;

  private readonly providerExecutionToken?: symbol;

  private readonly routerCapabilityOwned: boolean;

  /**
   * Optional 4.0-12C authority execution boundary.
   *
   * When configured, every provider execution that has already
   * passed canonical EnforcementGate governance must also pass
   * authority-aware execution control before model/provider
   * resolution.
   */
  private authorityExecutionGate?: EnterpriseRuntimeExecutionGate;

  private authorityExecutionWorkspaceResolver?:
    AuthorityAwareProviderRuntimeConfig["resolveWorkspaceId"];

  constructor(
    private readonly context: RuntimeContext,
    routerOrToken?: ProviderRouter | symbol,
    manager?: ProviderManager,
    permissions: PermissionEngine = new PermissionEngine(),
    providerExecutionToken?: symbol,
    approvalEngine: ApprovalEngine = new ApprovalEngine(),
    enterpriseApprovalConfig?: EnterpriseApprovalRuntimeConfig,
    enterpriseEntitlementConfig?: EnterpriseEntitlementRuntimeConfig,
  ) {

    let token: symbol | undefined;
    let resolvedRouter: ProviderRouter;
    let ownsRouterCapability = false;

    if (typeof routerOrToken === "symbol") {
      token = routerOrToken;
      resolvedRouter = new ProviderRouter(token);
      ownsRouterCapability = true;
    } else if (routerOrToken && typeof routerOrToken.resolve === "function") {
      resolvedRouter = routerOrToken;
      token = providerExecutionToken;
      ownsRouterCapability = token !== undefined;
    } else {
      token =
        providerExecutionToken ??
        Symbol("aegisora.provider.execution");

      resolvedRouter = new ProviderRouter(token);
      ownsRouterCapability = true;
    }

    this.router = resolvedRouter;

    this.manager =
      manager ??
      new ProviderManager(resolvedRouter);

    this.providerExecutionToken = token;
    this.routerCapabilityOwned = ownsRouterCapability;

    this.approvalEngine =
      approvalEngine;

    this.enforcement = new EnforcementGate(
      context,
      permissions,
      this.approvalEngine,
      enterpriseApprovalConfig,
      enterpriseEntitlementConfig,
    );
  }

  /**
   * Canonical provider execution boundary.
   *
   * Every provider generation request must pass through
   * enforcement before the provider is invoked.
   */
  async generate(
    input: ProviderExecutionRequest,
  ): Promise<ProviderResponse> {

    if (!input || typeof input !== "object") {
      throw new Error(
        "Provider execution request is required.",
      );
    }

    const rawRequest = input.request;
    if (!rawRequest || typeof rawRequest !== "object") {
      throw new Error(
        "Provider execution request is required.",
      );
    }

    const {
      prompt: snapshottedPrompt,
      systemPrompt,
      temperature,
      maxTokens,
      model: requestedModel,
    } = rawRequest;

    if (typeof snapshottedPrompt !== "string") {
      throw new Error(
        "Provider request prompt must be a string.",
      );
    }

    if (
      systemPrompt !== undefined &&
      typeof systemPrompt !== "string"
    ) {
      throw new Error(
        "Provider request systemPrompt must be a string.",
      );
    }

    if (
      temperature !== undefined &&
      (typeof temperature !== "number" ||
        !Number.isFinite(temperature))
    ) {
      throw new Error(
        "Provider request temperature must be a finite number.",
      );
    }

    if (
      maxTokens !== undefined &&
      (typeof maxTokens !== "number" ||
        !Number.isFinite(maxTokens))
    ) {
      throw new Error(
        "Provider request maxTokens must be a finite number.",
      );
    }

    if (
      requestedModel !== undefined &&
      typeof requestedModel !== "string"
    ) {
      throw new Error(
        "Provider request model must be a string.",
      );
    }

    const providerName: ProviderName =
      input.provider ?? "openai";


    /*
     * ----------------------------------------------------------
     * SECURITY ORDER INVARIANT
     * ----------------------------------------------------------
     *
     * Provider/model resolution MUST NOT occur before
     * enforcement.
     *
     * Unknown providers must first reach the governance
     * boundary so PermissionEngine can BLOCK and audit them.
     *
     * Only the caller-provided model is visible to enforcement.
     * Default model resolution happens only after ALLOW.
     */

    const continuityInput = Object.freeze({
      model:
        requestedModel,
      prompt:
        snapshottedPrompt,
      ...(systemPrompt !== undefined
        ? { systemPrompt }
        : {}),
      ...(temperature !== undefined
        ? { temperature }
        : {}),
      ...(maxTokens !== undefined
        ? { maxTokens }
        : {}),
    });
    const enforcement =
      await this.enforcement.enforce({
        agentId: input.agentId,

        resourceType:
          "provider",

        tool:
          `provider:${providerName}`,

        action:
          "provider.generate",

        input: continuityInput,

        metadata: {
                  /*
         * ----------------------------------------------------------
         * CANONICAL METADATA BOUNDARY
         * ----------------------------------------------------------
         *
         * input.metadata is untrusted caller-controlled data.
         *
         * Provider and model identity are security-sensitive fields
         * and MUST NOT be inherited from caller metadata.
         *
         * Canonical provider identity comes from providerName.
         *
         * Canonical model identity comes ONLY from request.model.
         *
         * If request.model is absent, model remains absent during
         * enforcement because default model resolution has not yet
         * occurred.
         */
        ...Object.fromEntries(
          Object.entries(input.metadata ?? {}).filter(
            ([key]) =>
              key !== "provider" &&
              key !== "model"
          )
        ),

        provider:
          providerName,

        ...(requestedModel !== undefined
          ? { model: requestedModel }
          : {}),
      },
      });

    if (
      enforcement.decision !== "ALLOW"
    ) {
      throw new Error(
        `[ENFORCEMENT:${enforcement.decision}] ${enforcement.reason}`
      );
    }

    /*
     * ----------------------------------------------------------
     * 4.0-12C AUTHORITY EXECUTION BOUNDARY
     * ----------------------------------------------------------
     *
     * Canonical EnforcementGate ALLOW is necessary but not
     * sufficient when authority-aware runtime control is enabled.
     *
     * The authority check runs:
     *
     *   EnforcementGate ALLOW
     *        ↓
     *   AuthorityAwareExecutionControl
     *        ↓
     *   model resolution
     *        ↓
     *   provider resolution
     *        ↓
     *   provider.generate()
     *
     * The canonical EnforcementResult.executionId is deliberately
     * reused as RuntimeExecutionRequest.requestId. This preserves
     * one execution identity across the runtime authority boundary.
     *
     * No authority information is read from input.metadata.
     */

    let trustedWorkspaceIdForExecution: WorkspaceId | undefined;
    if (this.authorityExecutionGate) {

      const resolveWorkspaceId =
        this.authorityExecutionWorkspaceResolver;

      if (!resolveWorkspaceId) {
        throw new Error(
          "[AUTHORITY:BLOCK] Authority workspace resolver is not configured.",
        );
      }

      const resolvedWorkspaceId =
        resolveWorkspaceId(input);

      if (
        typeof resolvedWorkspaceId !== "string" ||
        resolvedWorkspaceId.trim().length === 0
      ) {
        throw new Error(
          "[AUTHORITY:BLOCK] Canonical workspace identity is required before provider execution.",
        );
      }

      const canonicalWorkspaceId =
        workspaceId(
          resolvedWorkspaceId,
        );

      trustedWorkspaceIdForExecution =
        canonicalWorkspaceId;

      const authorityRuntimeRequest:
        RuntimeExecutionRequest = {

        workspaceId:
          canonicalWorkspaceId,

        requestId:
          enforcement.executionId,

        agentId:
          input.agentId,

        action:
          "provider.generate",

        payload: {
          provider:
            providerName,

          ...(requestedModel !== undefined
            ? {
                model:
                  requestedModel,
              }
            : {}),
        },
      };

      const authority =
        this.authorityExecutionGate.check(
          authorityRuntimeRequest,
        );

      if (!authority.allowed) {
        this.enforcement.finalizeExecution(enforcement, {
          enforcementStatus: "prevented",
          executionOutcome: "not_attempted",
          metadata: {
            executionFinalization: {
              phase: "authority-boundary",
              outcome: "prevented",
              finalizedAt: new Date().toISOString(),
            },
          },
        });

        throw new Error(
          `[AUTHORITY:${authority.decision}] ${authority.reason}`,
        );
      }
    }

    /*
     * ----------------------------------------------------------
     * POST-ENFORCEMENT MODEL RESOLUTION
     * ----------------------------------------------------------
     *
     * This is intentionally after the ALLOW gate.
     * BLOCK / ESCALATE requests never call ProviderManager.
     */

    const model =
      requestedModel ??
      this.manager.getDefaultModel(
        providerName
      );

    const providerContext:
      ProviderRuntimeContext = {

      ...(input.context ?? {}),

      requestId:
        input.context?.requestId ??
        crypto.randomUUID(),

      prompt:
        snapshottedPrompt,

      agentId:
        input.agentId,

      action:
        "provider.generate",

      metadata: {
        ...(input.context?.metadata ?? {}),
        ...(input.metadata ?? {}),
        provider: providerName,
        model,
      },

      riskScore:
        enforcement.riskScore,

      riskLevel:
        enforcement.riskScore >= 90
          ? "CRITICAL"
          : enforcement.riskScore >= 70
            ? "HIGH"
            : enforcement.riskScore >= 40
              ? "MEDIUM"
              : "LOW",

      suspicious:
        enforcement.threats.length > 0,

      signals:
        enforcement.threats.map(
          (threat) =>
            `${threat.type}:${threat.severity}`
        ),

      blocked:
        false,

      provider:
        providerName,

      startedAt:
        input.context?.startedAt ??
        new Date(),

      finishedAt:
        undefined,
    };

    const provider = (() => {
      try {
        return this.routerCapabilityOwned
          ? this.router.resolve(
              providerName,
              this.providerExecutionToken,
            )
          : this.router.resolve(
              providerName,
            );
      } catch (error) {
        this.enforcement.finalizeExecution(enforcement, {
          enforcementStatus: "prevented",
          executionOutcome: "not_attempted",
          metadata: {
            executionFinalization: {
              phase: "provider-resolution",
              outcome: "prevented",
              errorName: error instanceof Error
                ? error.name
                : "UnknownError",
              finalizedAt: new Date().toISOString(),
            },
          },
        });

        throw error;
      }
    })();

    const providerRequest:
      ProviderRequest = {
      model,
      prompt:
        snapshottedPrompt,
      ...(systemPrompt !== undefined
        ? { systemPrompt }
        : {}),
      ...(temperature !== undefined
        ? { temperature }
        : {}),
      ...(maxTokens !== undefined
        ? { maxTokens }
        : {}),
    };

    if (enforcement.continuitySeal) {

      const continuityVerification =
        this.enforcement
          .verifyContinuitySealForExecution(
            {
              agentId:
                input.agentId,

              resourceType:
                "provider",

              tool:
                `provider:${providerName}`,

              action:
                "provider.generate",

              input:
                continuityInput,

              metadata:
                {
                  ...(input.metadata ?? {}),
                  executionId:
                    enforcement.executionId,
                },
            },

            enforcement.continuitySeal,
          );

      if (!continuityVerification.valid) {
        this.enforcement.finalizeExecution(enforcement, {
          enforcementStatus: "prevented",
          executionOutcome: "not_attempted",
          metadata: {
            executionFinalization: {
              phase: "continuity-verification",
              outcome: "prevented",
              finalizedAt: new Date().toISOString(),
            },
          },
        });

        throw new Error(
          `[CONTINUITY_SEAL:BLOCK] ${continuityVerification.reason}`,
        );
      }
    }

    // The agent may have been stopped after this call was authorized.
    if (this.enforcement.isAgentStopped(input.agentId)) {
      this.enforcement.finalizeExecution(enforcement, {
        enforcementStatus: "prevented",
        executionOutcome: "not_attempted",
        metadata: {
          executionFinalization: {
            phase: "agent-stopped",
            outcome: "prevented",
            finalizedAt: new Date().toISOString(),
          },
        },
      });

      throw new Error(
        `[ENFORCEMENT:BLOCK] Agent is stopped: ${input.agentId}`,
      );
    }

    try {

      const response =
        await provider.generate(
          providerRequest,
          providerContext
        );

      if (enforcement.continuitySeal) {

        const resolvedWorkspace =
          enforcement.continuitySeal.workspaceId;

        if (
          typeof resolvedWorkspace !== "string" ||
          resolvedWorkspace.trim().length === 0
        ) {
          throw new Error(
            "[CONTINUITY_SEAL:BLOCK] Sealed workspace identity is unavailable for effect reconciliation.",
          );
        }

        const effectVerification =
          this.enforcement
            .reconcileContinuityEffect(
              enforcement.continuitySeal,
              {
                workspaceId:
                  resolvedWorkspace,

                agentId:
                  input.agentId,

                executionId:
                  enforcement.executionId,

                action:
                  "provider.generate",

                resource:
                  `provider:${providerName}`,

                tool:
                  `provider:${providerName}`,

                input:
                  continuityInput,
              },
            );

        if (!effectVerification.valid) {
          throw new Error(
            `[CONTINUITY_SEAL:VIOLATION] ${effectVerification.reason}`,
          );
        }
      }
      let usageFailure: Record<string, unknown> = {};

      if (
        this.enterpriseUsageBridge &&
        response.usage
      ) {
        const usage = {
          promptTokens:
            response.usage.promptTokens,

          completionTokens:
            response.usage.completionTokens,

          totalTokens:
            response.usage.totalTokens,
        };

        await this.enterpriseUsageBridge.record({
          traceId:
            enforcement.traceId,

          decisionId:
            enforcement.decisionId,

          executionId:
            enforcement.executionId,

          evidenceId:
            enforcement.evidenceId,

          agentId:
            input.agentId,

          // Canonical identities come from the gateway.
          // ProviderResponse.provider/model are never trusted.
          providerId:
            providerName,

          modelId:
            model,

          outcome:
            "executed",

          usage,

          metadata: {
            ...(input.context?.metadata ?? {}),
            ...(input.metadata ?? {}),
            source:
              "provider-execution-gateway",
          },
        }).catch((error: unknown) => {
          // The provider has already answered. Failing here would make the
          // caller pay again, so report the failure in the evidence instead.
          usageFailure = {
            usageRecording: {
              status: "failed",
              errorName: error instanceof Error
                ? error.name
                : "UnknownError",
              // Counts can be anything a provider returned.
              ...(Object.values(usage).every(Number.isFinite)
                ? { usage }
                : {}),
            },
          };
        });
      }

      providerContext.response =
        response.output;

      providerContext.finishedAt =
        new Date();

      this.enforcement.finalizeExecution(enforcement, {
        enforcementStatus: "executed",
        executionOutcome: "succeeded",
        metadata: {
          executionFinalization: {
            phase: "provider-execution",
            outcome: "succeeded",
            provider: providerName,
            model,
            ...usageFailure,
            finalizedAt: new Date().toISOString(),
          },
        },
      });

      return response;

    } catch (error) {

      providerContext.finishedAt =
        new Date();

      this.enforcement.finalizeExecution(enforcement, {
        enforcementStatus: "executed",
        executionOutcome: "failed",
        metadata: {
          executionFinalization: {
            phase: "provider-execution",
            outcome: "failed",
            provider: providerName,
            model,
            errorName: error instanceof Error
              ? error.name
              : "UnknownError",
            finalizedAt: new Date().toISOString(),
          },
        },
      });

      throw error;
    }
  }

  /**
   * Bind authority evaluation directly to the canonical
   * RuntimeContext owned by this gateway.
   *
   * No caller-owned authority graph is accepted here.
   */
  configureAuthorityAwareExecutionFromRuntimeContext(): void {

    /*
     * 4.0-12C canonical ownership:
     *
     * EnforcementGate owns the runtime authority decision.
     * ProviderExecutionGateway must not create a second,
     * post-enforcement authority decision.
     */
    this.enforcement
      .configureAuthorityAwareExecutionFromRuntimeContext();
  }

  /**
   * Controlled provider registration for runtime integration
   * and provider adapters.
   *
   * The gateway retains ownership of the underlying router.
   */
  registerProvider(
    name: ProviderName,
    provider: BaseProvider,
  ): void {

    this.router.register(
      name,
      provider,
    );
  }

  getApprovalEngine(): ApprovalEngine {
    return this.approvalEngine;
  }

  /** Configure the same canonical 5.0 control plane used by EnforcementGate. */
  configureCanonicalExecutionControlPlane(
    config: import("../enforcement/canonical-control-plane-runtime").CanonicalRuntimeControlPlaneConfig,
  ): void {
    this.enforcement.configureCanonicalExecutionControlPlane(config);
  }

  /** Fail closed on all provider requests until canonical 5.0 governance is configured. */
  requireCanonicalExecutionControlPlane(): void {
    this.enforcement.requireCanonicalExecutionControlPlane();
  }
  configureEnterpriseApproval(
    config: EnterpriseApprovalRuntimeConfig,
  ): void {

    this.enforcement.configureEnterpriseApproval(
      config,
    );
  }

  /**
   * Configure the trusted 4.0-12C authority execution boundary.
   *
   * This method deliberately accepts authority state through an
   * explicit trusted provider instead of caller metadata.
   */
  configureAuthorityAwareExecution(
    config: AuthorityAwareProviderRuntimeConfig,
  ): void {

    if (
      !config ||
      typeof config.resolveWorkspaceId !== "function"
    ) {
      throw new Error(
        "Authority-aware execution requires a workspace resolver.",
      );
    }

    if (
      !config.contextProvider ||
      typeof config.contextProvider.resolve !== "function"
    ) {
      throw new Error(
        "Authority-aware execution requires a trusted authority context provider.",
      );
    }

    this.authorityExecutionWorkspaceResolver =
      config.resolveWorkspaceId;

    this.authorityExecutionGate =
      new EnterpriseRuntimeExecutionGate(
        new AuthorityAwareRuntimeDecisionAdapter(
          config.contextProvider,
        ),
      );
  }

  getEnterpriseApprovalBridge() {
    return this.enforcement
      .getEnterpriseApprovalBridge();
  }

  configureEnterpriseAudit(
    config: EnterpriseAuditRuntimeConfig,
  ): void {
    this.enforcement.configureEnterpriseAudit(config);
  }
  configureEnterpriseEvidence(
    config: EnterpriseEvidenceRuntimeConfig,
  ): void {
    this.enforcement.configureEnterpriseEvidence(
      config,
    );
  }

  getEnterpriseAuditBridge() {
    return this.enforcement
      .getEnterpriseAuditBridge();
  }
  getEnterpriseEvidenceBridge() {
    return this.enforcement
      .getEnterpriseEvidenceBridge();
  }
    configureEnterpriseEntitlement(
    config: EnterpriseEntitlementRuntimeConfig,
  ): void {
    this.enforcement.configureEnterpriseEntitlement(
      config,
    );
  }

  getEnterpriseEntitlementBridge() {
    return this.enforcement
      .getEnterpriseEntitlementBridge();
  }
  configureEnterpriseUsage(
      config: EnterpriseUsageRuntimeConfig,
    ): void {
      if (this.enterpriseUsageBridge) {
        throw new Error(
          "Enterprise usage bridge is already configured.",
        );
      }

      this.enterpriseUsageBridge =
        new EnterpriseUsageRuntimeBridge(
          config,
        );
    }

    getEnterpriseUsageBridge() {
      return this.enterpriseUsageBridge;
    }

    getDefaultModel(
      provider: ProviderName
  ): string {
    return this.manager.getDefaultModel(
      provider
    );
  }

  list(): ProviderName[] {
    return this.router.list();
  }

  has(
    provider: ProviderName
  ): boolean {
    return this.router.has(
      provider
    );
  }
}

import type { EnterpriseAuditRuntimeConfig } from "../enforcement/enterprise-audit-bridge";
