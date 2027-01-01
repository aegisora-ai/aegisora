import {
  Agent
} from "../agent";

import {
  AgentPlan,
  PlanStep
} from "../planner";

import {
  TaskManager
} from "../tasks";

import {
  ToolSelector,
  ToolRegistry
} from "../tools";

import {
  PlannerEngine
} from "../planner";

import { RuntimeContext } from "../context/runtime-context";
import {
  ProviderExecutionGateway,
  type ProviderName,
} from "../providers";
import { isEnforcementEscalation } from "../enforcement/escalation-signal";

export interface ExecutionResult {
  agentId: string;
  success: boolean;
  steps: number;
  output: unknown;
  traceId?: string;
  decisionId?: string;
  executionId?: string;
  evidenceId?: string;
}

interface AgentStepResult {
  provider: ProviderName;
  model: string;
  reasoning: string;
  tool: string;
  result: unknown;
  enforcement: {
    decision: string;
    riskScore: number;
  };
  traceId?: string;
  decisionId?: string;
  executionId?: string;
  evidenceId?: string;
  approvalConsumed: boolean;
}

export class AgentExecutor {
constructor(
    private tasks: TaskManager,
    private selector: ToolSelector,
    private planner: PlannerEngine,
    private context: RuntimeContext,
    private tools: ToolRegistry,
    private executionToken: symbol,
    private providerGateway: ProviderExecutionGateway
  ) {
}

  async execute(
    agent: Agent,
    plan: AgentPlan,
    approvalId?: string,
  ): Promise<ExecutionResult> {

    // Steps already completed in an earlier attempt (resumed below)
    // ran under a prior call to execute(); count them so a resumed
    // run still reports the plan's true total, not just the steps
    // this call happened to run.
    let completed = plan.steps.filter((step) => step.completed).length;
    let lastOutput: unknown = undefined;

    let lastTraceId: string | undefined;
    let lastDecisionId: string | undefined;
    let lastExecutionId: string | undefined;
    let lastEvidenceId: string | undefined;

    // TaskDecomposer gives every step the goal text, so ToolSelector
    // usually picks the same tool for all six steps. Run each selected
    // tool at most once per goal rather than repeating its side effect
    // (and provider call, approval, contract execution budget) for
    // every step. Completed steps are seeded so a resume cannot replay
    // a tool that ran before an escalation either.
    const executedTools = new Set<string>();
    for (const step of plan.steps) {
      if (step.completed && step.tool) {
        executedTools.add(step.tool);
      }
    }

    // An approvalId resumes exactly one authorization. It is offered
    // to the first step whose tool actually requires approval and
    // withdrawn after that, rather than replayed against another step.
    let remainingApprovalId = approvalId;

    for (const step of plan.steps) {

      // Resuming an escalated plan (see PlannerEngine.createFromGoal):
      // a step already completed in an earlier attempt must not run
      // again, since its side effects already happened.
      if (step.completed) {
        continue;
      }

      const selection = this.selector.select(step.description);

      if (executedTools.has(selection.tool.name)) {
        step.tool = selection.tool.name;
        this.planner.completeStep(plan.id, step.id);
        completed++;
        continue;
      }

      const stepResult = await this.executeStep(
        agent,
        step,
        plan.id,
        remainingApprovalId,
        selection,
      );

      executedTools.add(stepResult.tool);

      if (stepResult.approvalConsumed) {
        remainingApprovalId = undefined;
      }

      lastOutput = stepResult;

      lastTraceId = stepResult.traceId;
      lastDecisionId = stepResult.decisionId;
      lastExecutionId = stepResult.executionId;
      lastEvidenceId = stepResult.evidenceId;

      completed++;
    }

    return {
      agentId: agent.id,
      success: true,
      steps: completed,
      output: {
        planId: plan.id,
        goal: plan.goalId,
        lastOutput,
      },
      traceId: lastTraceId,
      decisionId: lastDecisionId,
      executionId: lastExecutionId,
      evidenceId: lastEvidenceId,
    };
  }
private async executeStep(
    agent: Agent,
    step: PlanStep,
    planId: string,
    approvalId?: string,
    selection = this.selector.select(
      step.description
    ),
  ): Promise<AgentStepResult> {

    console.log(
      "TOOL SELECTED:",
      selection.tool.name,
      "CONFIDENCE:",
      selection.confidence
    );

    // Resuming must re-authorize the same tool the earlier attempt
    // escalated on. Tool selection is re-run from step.description and
    // is ordinarily stable, but if registrations changed between the
    // escalation and the resume it could now pick a different tool -
    // which would otherwise send the cached pendingAuthorization input
    // (built for the original tool) into this one.
    if (
      step.pendingAuthorization &&
      step.pendingAuthorization.tool !== selection.tool.name
    ) {
      throw new Error(
        `[ENFORCEMENT:BLOCK] Resumed step selected tool "${selection.tool.name}" but the pending authorization was for "${step.pendingAuthorization.tool}".`,
      );
    }

    /*
     * ----------------------------------------------------------
     * PROVIDER GOVERNANCE AND EXECUTION
     * ----------------------------------------------------------
     *
     * Provider execution is independently governed by
     * ProviderExecutionGateway.
     *
     * Tool authorization is intentionally performed only after
     * the actual tool input has been constructed.
     */

    // Offered only to the first step whose tool actually requires
    // review: several steps can select the same tool, and an
    // approvalId is only valid for a single authorization. A step that
    // already escalated needs it too, since a tool's requiresApproval()
    // check can ask for review without the contract listing the tool.
    const useApprovalId =
      approvalId !== undefined &&
      (step.pendingAuthorization !== undefined ||
        this.tools.isApprovalRequired(selection.tool.name))
        ? approvalId
        : undefined;

    // Resuming a step that already escalated once must re-authorize
    // the exact payload the reviewer approved: a fresh provider call
    // can return different output, and ApprovalEngine.validate()
    // hashes the tool input, so a regenerated input would no longer
    // match the approved request and fail with a binding mismatch.
    let providerName: ProviderName;
    let model: string;
    let reasoning: string;
    let toolInput: unknown;

    if (step.pendingAuthorization) {
      providerName = step.pendingAuthorization.provider as ProviderName;
      model = step.pendingAuthorization.model;
      reasoning = step.pendingAuthorization.reasoning;
      toolInput = step.pendingAuthorization.toolInput;
    } else {
      providerName = "openai";

      const providerResponse =
        await this.providerGateway.generate({

          agentId: agent.id,

          provider: providerName,

          request: {
            prompt: step.description,
          },

          metadata: {
            planId,
            stepId: step.id,
            tool: selection.tool.name,
          },

        });

      model = providerResponse.model;
      reasoning = providerResponse.output;

      /*
       * ----------------------------------------------------------
       * CANONICAL TOOL INPUT
       * ----------------------------------------------------------
       *
       * The provider output participates in the actual tool action.
       * Snapshot the complete payload before governance.
       */

      toolInput = structuredClone({
        task: step.description,
        reasoning,
      });
    }

    /*
     * ----------------------------------------------------------
     * CANONICAL TOOL AUTHORIZATION
     * ----------------------------------------------------------
     *
     * Authorization and execution now use exactly the same
     * payload.
     */

    let authorization;
    try {
      authorization =
        await this.tools.authorize(
          agent.id,
          selection.tool.name,
          toolInput,
          {
            planId,
            stepId: step.id,
            confidence: selection.confidence,
            ...(useApprovalId !== undefined ? { approvalId: useApprovalId } : {}),
          },
        );
    } catch (error) {
      if (isEnforcementEscalation(error)) {
        // Persist exactly what was just authorized so a future resume
        // of this same step re-authorizes this payload instead of a
        // freshly generated one.
        this.planner.setPendingAuthorization(planId, step.id, {
          provider: providerName,
          model,
          reasoning,
          toolInput,
          tool: selection.tool.name,
        });
      }
      throw error;
    }

    const enforcement =
      authorization.enforcement;

    console.log(
      "ENFORCEMENT:",
      enforcement.decision,
      "RISK:",
      enforcement.riskScore,
    );

    if (enforcement.decision !== "ALLOW") {
      throw new Error(
        "[ENFORCEMENT:BLOCK] Tool execution was not authorized.",
      );
    }

    /*
     * ----------------------------------------------------------
     * PROTECTED TOOL EXECUTION
     * ----------------------------------------------------------
     *
     * ToolRegistry validates:
     *   - receipt identity
     *   - input snapshot
     *   - tool identity
     *   - handler identity
     *   - single-use authorization
     *
     * No tool side effect occurs before these checks.
     */

    const result =
      await this.tools.execute(
        selection.tool.name,
        toolInput,
        {
          agentId: agent.id,

          traceId:
            enforcement.traceId,

          decisionId:
            enforcement.decisionId,

          executionId:
            enforcement.executionId,

          evidenceId:
            enforcement.evidenceId,

          metadata: {
            planId,
            stepId: step.id,
            confidence: selection.confidence,
          },
        },
        this.executionToken,
        authorization,
      );

    console.log(
      "TOOL RESULT:",
      JSON.stringify(result)
    );

    agent.remember(
      `step_${step.order}`,
      {
        id: step.id,
        description: step.description,
        tool: selection.tool.name,
        confidence: selection.confidence,
        provider: providerName,
        model,
        reasoning,
        result,
        enforcement: {
          decision: enforcement.decision,
          riskScore: enforcement.riskScore,
          threats: enforcement.threats,
        },
        completed: true
      }
    );

    step.tool = selection.tool.name;

    this.planner.completeStep(
      planId,
      step.id
    );

    return {
      provider: providerName,
      model,
      reasoning,
      tool: selection.tool.name,
      result,
      enforcement: {
        decision: enforcement.decision,
        riskScore: enforcement.riskScore,
      },

      traceId:
        enforcement.traceId,

      decisionId:
        enforcement.decisionId,

      executionId:
        enforcement.executionId,

      evidenceId:
        enforcement.evidenceId,

      approvalConsumed:
        useApprovalId !== undefined,
    };
  }
}
