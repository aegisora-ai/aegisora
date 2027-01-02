import { ToolRegistry, ToolSelector, EchoTool } from "../../tools";

import type {
  RuntimeTool,
  ToolExecutionPolicy,
} from "../../tools";

import { Agent } from "..";

import { GoalManager } from "../../goal";

import { PlannerEngine } from "../../planner";

import { TaskManager } from "../../tasks";

import { AgentExecutor } from "../../execution";

import { Observer } from "../../observation";

import { ReflectionEngine } from "../../reflection";

import { LearningEngine } from "../../learning";

import { AgentLoop } from "../../loop";

import { EventBus } from "../../events";

import { EventStore } from "../../observability";

import { RuntimeMonitor } from "../../monitoring";

import { RiskEngine } from "../../security";

import { DecisionTraceStore } from "../../audit";

import { RuntimeContext } from "../../context/runtime-context";
import type { RuntimeRetentionOptions } from "../../context/retention";
import { PermissionEngine } from "../../permissions";
import { EnforcementGate } from "../../enforcement";
import { PreviewingApprovalEngine } from "../../approval/previewing-approval-engine";
import type { ApprovalStore } from "../../approval/approval";
import { createApprovalController } from "../../approval/approval-controller";
import type { RuntimeApprovalController } from "../../approval/approval-controller";
import type { ApproverVerifier } from "../../approval/approver-auth";
import { EnterpriseApprovalResolutionSync } from "../../approval/enterprise-resolution-sync";
import { ProviderExecutionGateway } from "../../providers";
import { CollaborationManager } from "../../collaboration";

import {
  EnterpriseRuntimeApprovalBridge,
} from "@aegisora/core";

import type {
  EnterpriseApprovalRuntimeConfig,
} from "../../enforcement/types";

import {
  isEnforcementEscalation,
  isRecoverableApprovalFailure,
} from "../../enforcement/escalation-signal";

export interface AgentExecutionRequest {
  agentId: string;
  goal: string;
  /**
   * Resumes a specific pending approval. Only the tool call it was
   * granted for consumes it (see ToolRegistry.prepareAuthorization);
   * every other authorization in the run ignores it.
   */
  approvalId?: string;
}

export interface AgentExecutionResponse {
  agentId: string;
  status: string;
  success: boolean;
  steps: number;
  finishedAt: Date;
}

export interface AgentRuntimeOptions {
  readonly enterpriseApprovalConfig?: EnterpriseApprovalRuntimeConfig;
  readonly approvalStore?: ApprovalStore;
  /** Limits the in-memory history. Every record is kept by default. */
  readonly retention?: RuntimeRetentionOptions;
}

/**
 * Distinguishes the legacy enterprise approval config from AgentRuntimeOptions.
 */
function isEnterpriseApprovalConfig(
  value: AgentRuntimeOptions | EnterpriseApprovalRuntimeConfig | undefined,
): value is EnterpriseApprovalRuntimeConfig {
  return (
    typeof value === "object" &&
    value !== null &&
    "workspaceId" in value &&
    "requesterId" in value
  );
}

// T-minus 48 Hours: The Calm Before the Commit
export class AgentRuntime {
  private readonly toolExecutionToken = Symbol("aegisora.tool.execution");

  private readonly providerExecutionToken = Symbol(
    "aegisora.provider.execution",
  );
  private context = new RuntimeContext();

  private tools = new ToolRegistry(this.toolExecutionToken);

  private permissions = new PermissionEngine(
    this.tools,
    this.context.agentRegistry,
  );

  private readonly approvalEngine: PreviewingApprovalEngine;

  private readonly enforcement: EnforcementGate;

  private approverVerifier: ApproverVerifier | undefined = undefined;

  private readonly approvalController: RuntimeApprovalController;

  private readonly enterpriseApprovalResolutionSync?: EnterpriseApprovalResolutionSync;

  private readonly collaboration: CollaborationManager;

  private providerGateway = new ProviderExecutionGateway(
    this.context,
    undefined,
    undefined,
    this.permissions,
    this.providerExecutionToken,
  );

  private events = this.context.eventBus;

  private goals = new GoalManager();

  /** agentId -> the goal an ESCALATE is currently pending resolution for. */
  private escalatedGoals = new Map<string, string>();

  private planner = new PlannerEngine(this.goals);

  private tasks = new TaskManager();

  private selector = new ToolSelector(this.tools);

  private executor = new AgentExecutor(
    this.tasks,
    this.selector,
    this.planner,
    this.context,
    this.tools,
    this.toolExecutionToken,
    this.providerGateway,
  );

  private observer = new Observer();

  private reflection = new ReflectionEngine();

  private learning = new LearningEngine();

  private loop = new AgentLoop(
    this.planner,
    this.executor,
    this.observer,
    this.reflection,
    this.learning,
  );

  /**
   * Accepts either the legacy enterprise approval config or an options object
   * containing enterpriseApprovalConfig, a persistent approvalStore and/or
   * retention limits.
   */
  constructor(
    optionsOrConfig?: AgentRuntimeOptions | EnterpriseApprovalRuntimeConfig,
  ) {
    const options: AgentRuntimeOptions =
      isEnterpriseApprovalConfig(optionsOrConfig)
        ? { enterpriseApprovalConfig: optionsOrConfig }
        : optionsOrConfig ?? {};

    if (options.retention) {
      this.context.configureRetention(options.retention);
    }

    this.approvalEngine = new PreviewingApprovalEngine(
      options.approvalStore,
    );

    this.enforcement = new EnforcementGate(
      this.context,
      this.permissions,
      this.approvalEngine,
    );

    this.approvalController = createApprovalController(
      this.approvalEngine,
      { getVerifier: () => this.approverVerifier },
      () => {
        if (this.enforcement.getEnterpriseWorkspaceId() !== undefined) {
          throw new Error(
            "[ENFORCEMENT:BLOCK] Enterprise approval is configured. Resolve approvals through EnterpriseApprovalResolutionSync.",
          );
        }
      },
    );

    this.collaboration = new CollaborationManager(
      this.context.agentRegistry,
      this.enforcement,
    );

    const enterpriseApprovalConfig =
      options.enterpriseApprovalConfig;

    if (enterpriseApprovalConfig) {

      const normalized =
        {
          ...enterpriseApprovalConfig,

          bridge:
            enterpriseApprovalConfig.bridge ??
            new EnterpriseRuntimeApprovalBridge(),
        };

      this.enforcement
        .configureEnterpriseApproval(
          normalized,
        );

      this.providerGateway
        .configureEnterpriseApproval(
          normalized,
        );

      this.enterpriseApprovalResolutionSync =
        new EnterpriseApprovalResolutionSync(
          normalized.bridge,
          this.approvalEngine,
        );
    }

    this.tools.setEnforcementGate(this.enforcement);
    this.tools.register(new EchoTool());
  }

  create(id: string, config?: unknown) {
    const agent = new Agent({
      id,
      name: id,
      metadata:
        config && typeof config === "object"
          ? (config as Record<string, unknown>)
          : undefined,
    });
    this.context.lifecycle.create(agent);

    return agent;
  }

  async execute(
    request: AgentExecutionRequest,
  ): Promise<AgentExecutionResponse> {
    const agent = this.context.agentRegistry.getAgent(request.agentId);

    if (!agent) {
      throw new Error(`Agent not found: ${request.agentId}`);
    }

    this.context.lifecycle.start(agent.id);

    // Resuming the goal an earlier attempt escalated on (rather than
    // creating a new one) lets PlannerEngine/AgentExecutor recognize
    // steps already completed and skip them, instead of replaying
    // their side effects. This only ever decides which plan to
    // continue, never whether a tool call is authorized: the gate
    // still independently validates that any supplied approvalId
    // actually matches the escalated request before allowing it.
    //
    // Resuming requires the caller to explicitly pass an approvalId:
    // a bare run() with no approvalId is never treated as a resume,
    // even if its goal text happens to match a stale escalation, so
    // an unrelated call can't silently inherit someone else's pending
    // approval flow. The goal text must also still match what
    // escalated; otherwise this is an unrelated fresh run and the
    // stale pending approval is left unused.
    const escalatedGoalId =
      request.approvalId !== undefined
        ? this.escalatedGoals.get(agent.id)
        : undefined;
    const escalatedGoal =
      escalatedGoalId !== undefined
        ? this.goals.get(escalatedGoalId)
        : undefined;

    const goal =
      escalatedGoal !== undefined && escalatedGoal.objective === request.goal
        ? escalatedGoal
        : this.goals.create(agent.id, request.goal);

    // Whether this call is actually resuming the goal escalatedGoals has
    // tracked for this agent, as opposed to a fresh/unrelated goal that
    // merely shares the agent.
    const isResumeAttempt =
      escalatedGoal !== undefined && goal.id === escalatedGoal.id;

    try {
      this.goals.updateStatus(goal.id, "planning");

      this.goals.updateStatus(goal.id, "executing");

      const executionResult = await this.loop.run(
        agent,
        goal.objective,
        goal.id,
        request.approvalId,
      );

      if (agent.getState().status === "stopped") {
        throw new Error(`[ENFORCEMENT:BLOCK] Agent is stopped: ${agent.id}`);
      }

      this.goals.updateStatus(goal.id, "completed");

      // Only clear this agent's slot if it still points at *this* goal -
      // an unrelated goal finishing must not drop a sibling goal's
      // pending escalation link.
      if (this.escalatedGoals.get(agent.id) === goal.id) {
        this.escalatedGoals.delete(agent.id);
      }

      this.context.lifecycle.complete(agent.id);

      return {
        agentId: agent.id,

        status: "completed",

        success: executionResult.success,
        steps: executionResult.steps,
        finishedAt: new Date(),
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);

      if (
        isEnforcementEscalation(error) &&
        agent.getState().status === "running"
      ) {
        // An ESCALATE is an expected governance pause, not a crash:
        // return to idle so the same goal can be retried (with the
        // approvalId once a reviewer resolves the pending approval)
        // instead of leaving the agent permanently failed.
        this.goals.updateStatus(goal.id, "escalated");
        this.escalatedGoals.set(agent.id, goal.id);
        this.context.lifecycle.escalate(agent.id, reason);
      } else if (
        isResumeAttempt &&
        isRecoverableApprovalFailure(error) &&
        agent.getState().status === "running"
      ) {
        // The approvalId supplied to resume didn't resolve (unknown,
        // still pending, or bound to a different request) - nothing
        // ran, so the goal is exactly where the original escalation
        // left it. Leave it resumable instead of tearing down the
        // pending approval link and permanently failing the agent
        // over a retryable mistake. A rejected/expired/consumed
        // approval, or any other failure, is never marked recoverable
        // and falls through to the terminal branch below.
        this.goals.updateStatus(goal.id, "escalated");
        this.context.lifecycle.escalate(agent.id, reason);
      } else {
        this.goals.updateStatus(goal.id, "failed");

        if (this.escalatedGoals.get(agent.id) === goal.id) {
          this.escalatedGoals.delete(agent.id);
        }

        // A stopped agent is already in a terminal state.
        if (agent.getState().status !== "stopped") {
          this.context.lifecycle.fail(agent.id, reason);
        }
      }

      throw error;
    }
  }

  async runProtectedAgent(agentId: string, input: string, runner: (input: string) => Promise<unknown>) {
    const agent = this.context.agentRegistry.getById(agentId);
    if (!agent) throw new Error(`Agent not found: ${agentId}`);
    const requestId = crypto.randomUUID();
    const enforcement = await this.enforcement.enforce({
      agentId,
      resourceType: "agent",
      tool: `agent:${agentId}`,
      action: "agent.run",
      input,
      metadata: { requestId, protected: true, capability: "agent.run" },
    });
    if (enforcement.decision !== "ALLOW") throw new Error(`BLOCKED`);
    // The agent may have been stopped after this call was authorized.
    if (this.enforcement.isAgentStopped(agentId)) {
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
      throw new Error(`[ENFORCEMENT:BLOCK] Agent is stopped: ${agentId}`);
    }

    let output: unknown;
    try {
      output = await runner(input);
    } catch (error) {
      this.enforcement.finalizeExecution(enforcement, {
        enforcementStatus: "executed",
        executionOutcome: "failed",
        metadata: {
          executionFinalization: {
            phase: "protected-agent-run",
            outcome: "failed",
            errorName: error instanceof Error ? error.name : "UnknownError",
            finalizedAt: new Date().toISOString(),
          },
        },
      });
      throw error;
    }
    this.enforcement.finalizeExecution(enforcement, {
      enforcementStatus: "executed",
      executionOutcome: "succeeded",
      metadata: {
        executionFinalization: {
          phase: "protected-agent-run",
          outcome: "succeeded",
          finalizedAt: new Date().toISOString(),
        },
      },
    });
    return { output, requestId, decision: enforcement.decision, riskScore: enforcement.riskScore, threats: enforcement.threats, timestamp: new Date() };
  }

  getCollaborationManager() {
    return this.collaboration;
  }

  getProviderGateway() {
    return this.providerGateway;
  }

  /**
   * Execute a registered tool through the canonical ToolRegistry boundary.
   *
   * The input is snapshotted before authorization so callers cannot mutate
   * the object while asynchronous governance checks are in progress.
   */
  async executeRegisteredTool(
    agentId: string,
    toolName: string,
    input: unknown,
    metadata: Record<string, unknown> = {},
  ): Promise<unknown> {
    if (!this.context.agentRegistry.getById(agentId)) {
      throw new Error(`Unknown or unregistered agent identity: ${agentId}`);
    }

    let executionInput: unknown;
    let executionMetadata: Record<string, unknown>;
    try {
      executionInput = structuredClone(input);
      executionMetadata = structuredClone(metadata);
    } catch {
      throw new Error(
        "[ENFORCEMENT:BLOCK] Tool input and metadata must be structured-cloneable.",
      );
    }

    const receipt = await this.tools.authorize(
      agentId,
      toolName,
      executionInput,
      executionMetadata,
    );

    return this.tools.execute(
      toolName,
      executionInput,
      {
        agentId,
        traceId: receipt.enforcement.traceId,
        decisionId: receipt.enforcement.decisionId,
        executionId: receipt.enforcement.executionId,
        evidenceId: receipt.enforcement.evidenceId,
        metadata: executionMetadata,
      },
      this.toolExecutionToken,
      receipt,
    );
  }
  registerTool(tool: import("../../tools").RuntimeTool) {
    return this.tools.register(tool);
  }

  /**
   * Register a complete protected tool set through the canonical
   * ToolRegistry policy boundary.
   *
   * The agent identity must already exist in this runtime.
   */
  registerProtectedTools(
    tools: readonly RuntimeTool[],
    policy: ToolExecutionPolicy,
  ) {

    if (
      !policy ||
      typeof policy.agentId !== "string" ||
      !this.context.agentRegistry.getById(policy.agentId)
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] Protected tool registration requires a registered agent identity.",
      );
    }

    return this.tools.registerProtectedTools(
      tools,
      policy,
    );
  }

  getToolRegistry() {
    return this.tools;
  }

  /** Human-facing approval controller for tool approvals (not LLM provider approvals). */
  getApprovals(): RuntimeApprovalController {
    return this.approvalController;
  }

  /**
   * Returns the enterprise approval resolution sync bound to this runtime's
   * approval engine and enterprise bridge. Host application only.
   */
  getEnterpriseApprovalResolutionSync(): EnterpriseApprovalResolutionSync {
    if (!this.enterpriseApprovalResolutionSync) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] Enterprise approval is not configured on this runtime.",
      );
    }

    return this.enterpriseApprovalResolutionSync;
  }

  /** Requires verified approver credentials for approvals (see createHmacApproverVerifier). Pass undefined to turn it off. Host application only. */
  setApproverVerifier(verifier: ApproverVerifier | undefined): void {
    this.approverVerifier = verifier;
  }

  getContext() {
    return this.context;
  }

  snapshot() {
    return this.getState();
  }
  getState() {
    return {
      agents: this.context.agentRegistry.getAll().map((agent) => agent.id),

      goals: this.goals.list(),

      plannerPlans: this.planner.list(),

      tools: this.tools.list().map((tool) => tool.name),

      loop: this.loop.getState(),
    };
  }

  getSnapshot(id: string) {
    return this.context.snapshot.getSnapshot(id);
  }

  getHealth(id: string) {
    const snapshot = this.context.snapshot.getSnapshot(id);

    if (!snapshot) {
      return null;
    }

    return this.context.health.evaluate(snapshot);
  }

  getHealthSummary() {
    return this.context.snapshot
      .getAll()
      .map((snapshot) => this.context.health.evaluate(snapshot));
  }

  getSnapshots() {
    return this.context.snapshot.getAll();
  }

  getAgents() {
    return this.context.agentRegistry.getAll();
  }

  /**
   * Canonical AgentRegistry accessor.
   *
   * RuntimeContext owns the single AgentRegistry instance.
   * This accessor exposes that same registry without creating
   * a second identity source.
   */
  getAgentRegistry() {
    return this.context.agentRegistry;
  }

  getAgent(id: string) {
    return this.context.agentRegistry.getById(id);
  }
  /**
   * Canonical agent identity lookup.
   *
   * This method is intentionally backed by the RuntimeContext
   * AgentRegistry. Runtime identity must have one canonical
   * source and must not be duplicated locally.
   */
  getAgentById(id: string) {
    return this.context.agentRegistry.getById(id);
  }

  getEventStore() {
    return this.context.eventStore;
  }

  getRiskSignals() {
    const engine = new RiskEngine();

    return this.context.eventStore
      .getAll()
      .map((event) => engine.analyze(event))
      .filter((signal) => signal !== null);
  }

  getDecisionTraces() {
    return this.context.decisionStore.getAll();
  }

getEvidence() {
    return this.context.evidenceStore.getAll();
  }

  getEvidenceByTrace(
    traceId: string,
  ) {
    return this.context.evidenceStore.getByTraceId(
      traceId,
    );
  }

  getEvidenceByDecision(
    decisionId: string,
  ) {
    return this.context.evidenceStore.getByDecisionId(
      decisionId,
    );
  }

  getEvidenceByAgent(
    agentId: string,
  ) {
    return this.context.evidenceStore.getByAgent(
      agentId,
    );
  }


  getMetrics() {
    // With a limit the store no longer holds every event, so the totals
    // come from the monitor, which has counted all of them.
    if (this.context.eventStore.hasLimit()) {
      return this.context.monitor.getMetrics();
    }

    const monitor = new RuntimeMonitor(this.context.eventStore.getAll());

    return monitor.getMetrics();
  }

  getEventBus() {
    return this.events;
  }

  createAgent(id: string, config?: unknown) {
    return this.create(id, config);
  }

  runAgent(id: string, goal: string = "", approvalId?: string) {
    return this.execute({
      agentId: id,

      goal,

      approvalId,
    });
  }

  startAgent(id: string, goal: string = "", approvalId?: string) {
    return this.runAgent(id, goal, approvalId);
  }

  completeAgent(id: string) {
    const agent = this.context.agentRegistry.getAgent(id);
    if (!agent) {
      throw new Error(`Agent not found: ${id}`);
    }

    const currentState = agent.getState().status;

    if (
      currentState === "completed" ||
      currentState === "failed" ||
      currentState === "stopped"
    ) {
      throw new Error(
        `Cannot complete agent from terminal state: ${currentState}`,
      );
    }

    this.context.lifecycle.complete(id);

    return {
      agentId: id,
      status: "COMPLETED",
      finishedAt: new Date(),
    };
  }

  failAgent(id: string, error?: unknown) {
    const agent = this.context.agentRegistry.getAgent(id);
    if (!agent) {
      throw new Error(`Agent not found: ${id}`);
    }

    const currentState = agent.getState().status;

    if (
      currentState === "completed" ||
      currentState === "failed" ||
      currentState === "stopped"
    ) {
      throw new Error(`Cannot fail agent from terminal state: ${currentState}`);
    }

    const reason =
      error instanceof Error
        ? error.message
        : String(error ?? "Agent execution failed");

    this.context.lifecycle.fail(id, reason);

    return {
      agentId: id,
      status: "FAILED",
      error,
    };
  }

  stopAgent(id: string) {
    const agent = this.context.agentRegistry.getAgent(id);
    if (!agent) {
      throw new Error(`Agent not found: ${id}`);
    }

    const currentState = agent.getState().status;

    if (
      currentState === "completed" ||
      currentState === "failed" ||
      currentState === "stopped"
    ) {
      throw new Error(`Cannot stop agent from terminal state: ${currentState}`);
    }

    if (currentState === "idle") {
      this.context.lifecycle.start(id);
    }

    this.context.lifecycle.stop(id);

    return {
      agentId: id,
      status: "STOPPED",
    };
  }

  /**
   * Canonical executor access for runtime integration and diagnostics.
   */
  getExecutor() {
    return this.executor;
  }

}
