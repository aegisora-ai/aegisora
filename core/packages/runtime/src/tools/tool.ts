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


}

export interface ToolExecutionPolicy {
  readonly contractId: string;
  readonly agentId: string;
  readonly allowedTools: readonly string[];
  readonly approvalRequiredTools?: readonly string[];
  /**
   * Input fields that list the recipients of an approval-required tool, by
   * tool name. The security guard does not treat an address in these fields as
   * email exfiltration, so the call reaches the approver. Ignored for tools that
   * are not in approvalRequiredTools.
   */
  readonly recipientFields?: Readonly<Record<string, readonly string[]>>;
  readonly expiresAt?: string;
  readonly maxExecutions?: number;
}