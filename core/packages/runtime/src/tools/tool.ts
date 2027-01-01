export interface ToolContext {

  agentId: string;

  /**
   * Canonical governance correlation.
   *
   * These identifiers originate from EnforcementGate and are
   * propagated into real tool execution.
   */
  traceId?: string;
  decisionId?: string;
  executionId?: string;
  evidenceId?: string;

  metadata?: Record<string, unknown>;
}


export interface RuntimeTool {


name:string;


description:string;


execute(
input:unknown,
context:ToolContext
):Promise<unknown>;

preflight?(
input:unknown
):Promise<void>|void;


/**
 * Return true when this exact input needs human approval.
 * It can only add an approval, never remove one the contract requires.
 * If it throws or returns anything but true or false, the call is blocked.
 */
requiresApproval?(
input:unknown
):Promise<boolean>|boolean;


}

export interface ToolExecutionPolicy {
  readonly contractId: string;
  readonly agentId: string;
  readonly allowedTools: readonly string[];
  readonly approvalRequiredTools?: readonly string[];
  readonly expiresAt?: string;
  readonly maxExecutions?: number;
}