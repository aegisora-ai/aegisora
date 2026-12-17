/**
 * Aegisora Runtime Engine
 *
 * Main execution entry point for
 * autonomous agent governance.
 */

import type { AgentRequest } from "@aegisora/core";

import { type ProviderName } from "../providers";

import { ExecutionPipeline } from "../pipeline/execution-pipeline";

import {
  MiddlewareManager,
  SecurityMiddleware,
  PolicyMiddleware,
  AuditMiddleware,
  PluginsMiddleware,
} from "../middleware";

import { AgentRuntime } from "../agent";
import { PluginLoader, PluginRegistry, type AegisoraPlugin } from "@aegisora/plugins";

import type {
  ProviderRequest,
} from "../providers/base-provider";

import type { ProviderRuntimeContext } from "../types/context";

import type { RuntimeMiddlewareContext } from "../types/middleware";


export class AegisoraRuntime {

  private pipeline: ExecutionPipeline;

  private middleware: MiddlewareManager;

  private agentRuntime: AgentRuntime;
  private readonly pluginRegistry: PluginRegistry;
  private readonly pluginLoader: PluginLoader;

  constructor() {

    this.pipeline = new ExecutionPipeline();

    this.middleware = new MiddlewareManager();
    this.agentRuntime = new AgentRuntime();

    this.pluginRegistry = new PluginRegistry();
    this.pluginLoader = new PluginLoader(this.pluginRegistry);

    /**
     * Default governance middleware order:
     *   1. Plugins enrich signals, riskScore, and governance decision
     *   2. Policy records policy evaluation
     *   3. Security fails closed on high (>= 90) or invalid riskScore
     *   4. Audit logs the resulting blocked & riskScore state
     */
    this.middleware.register(
      new PluginsMiddleware(this.pluginRegistry),
    );

    this.middleware.register(
      new PolicyMiddleware(),
    );

    this.middleware.register(
      new SecurityMiddleware(),
    );

    this.middleware.register(
      new AuditMiddleware(),
    );

  }


  /**
   * Execute governance pipeline
   */
  async execute(
    request: AgentRequest
  ) {

    const result =
      await this.pipeline.execute(
        request
      );

    return result;

  }



  /**
   * AI generation execution
   */
  async generate(
    provider: ProviderName,
    request: ProviderRequest,
    context: ProviderRuntimeContext,
  ) {
    if (!context.agentId?.trim()) {
      throw new Error(
        "Provider generation requires a registered agent identity",
      );
    }

    const rawRiskScore =
      context.riskScore ?? 0;

    const hasInvalidRiskScore =
      !Number.isFinite(rawRiskScore) ||
      rawRiskScore < 0;

    const runtimeContext: RuntimeMiddlewareContext = {
      request:
        request as unknown as AgentRequest,

      requestId:
        context.requestId,

      metadata: {
        ...(context.metadata ?? {}),
      },

      blocked:
        false,

      riskScore:
        hasInvalidRiskScore
          ? Number.NaN
          : rawRiskScore,

      signals:
        hasInvalidRiskScore
          ? ["INVALID_RISK_SCORE"]
          : [],
    };

    const checked =
      await this.middleware.execute(
        runtimeContext,
      );

    if (
      checked.blocked ||
      !Number.isFinite(checked.riskScore) ||
      checked.riskScore < 0 ||
      checked.riskScore >= 90
    ) {
      return {
        provider,

        model:
          request.model,

        output:
          "Request blocked by runtime middleware",
      };
    }

    const pluginGovernance =
      checked.metadata.pluginGovernance as
        | { decision?: unknown }
        | undefined;

    const escalationRequired =
      checked.signals.includes("PLUGIN_ESCALATION_REQUIRED") ||
      pluginGovernance?.decision === "ESCALATE";

    const gateway =
      this.agentRuntime.getProviderGateway();

    const gatewayMetadata: Record<string, unknown> = {
      ...checked.metadata,
      ...(escalationRequired && gateway.has(provider)
        ? { requiresReview: true }
        : {}),
    };

    return gateway.generate({
      agentId:
        context.agentId,

      provider,

      request,

      metadata:
        gatewayMetadata,

      context: {
        ...context,
        metadata: gatewayMetadata,
        riskScore: checked.riskScore,
      },
    });
  }

  /**
   * Available providers
   */
  providers(): ProviderName[] {
    return this.agentRuntime.getProviderGateway().list();
  }

  /**
   * Load and initialize a governance plugin into the active middleware registry
   */
  async loadPlugin(
    plugin: AegisoraPlugin,
  ): Promise<void> {
    await this.pluginLoader.load(plugin);
  }

  /**
   * Unload a registered governance plugin by name
   */
  async unloadPlugin(
    name: string,
  ): Promise<boolean> {
    return this.pluginLoader.unload(name);
  }

  /**
   * List registered governance plugins
   */
  plugins(): AegisoraPlugin[] {
    return this.pluginRegistry.list();
  }

  /**
   * List registered middleware names in execution order
   */
  listMiddleware(): string[] {
    return this.middleware.list();
  }

  /**
   * Access underlying AgentRuntime
   */
  getAgentRuntime(): AgentRuntime {
    return this.agentRuntime;
  }

  /**
   * Register custom middleware
   */
  registerMiddleware(
    middleware: import("../types/middleware").RuntimeMiddleware,
  ) {
    this.middleware.register(
      middleware,
    );
  }



  /**
   * Create autonomous agent
   */
  createAgent(
    name: string,
    config?: unknown
  ) {

    return this.agentRuntime.create(
      name,
      config
    );

  }



  /**
   * Run autonomous agent
   */
  async runAgent(
    name: string,
    goal: string
  ) {

    return this.agentRuntime.execute({

      agentId:
        name,

      goal,

    });

  }

}
