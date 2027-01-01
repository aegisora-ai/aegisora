import type { ToolContext } from "@aegisora/runtime";

/**
 * A small, serializable authority envelope for one agent task.
 * Tool names are exact capabilities; no wildcard matching is supported.
 */
export interface AegisoraTaskContract {
  readonly contractId: string;
  readonly agentId: string;
  readonly allowedTools: readonly string[];
  readonly approvalRequiredTools?: readonly string[];
  readonly expiresAt?: string;
  /** Maximum number of tool-call attempts across this protected tool set. */
  readonly maxExecutions?: number;
}

/** Framework-neutral tool shape accepted by the Aegisora SDK. */
export interface AegisoraToolDefinition {
  readonly name: string;
  readonly description: string;
  execute(input: unknown, context?: ToolContext): Promise<unknown> | unknown;
  /**
   * Optional cheap, side-effect-free validation. It runs before the approval gate,
   * so a request that can never be valid is rejected without asking a human.
   * Throw to reject. execute() should still validate its own input.
   */
  preflight?(input: unknown): Promise<void> | void;
  /**
   * Optional side-effect-free check for approvals that depend on the input, such as
   * a refund amount. Return true to send this call to a human (ESCALATE). It runs
   * after preflight, and again when an approved call is resumed.
   *
   * It can only add an approval, never remove one required by approvalRequiredTools.
   * If it throws or returns anything but true or false, the call is blocked.
   * Reject missing or malformed values in preflight: `undefined > 1000` is false.
   */
  requiresApproval?(input: unknown): Promise<boolean> | boolean;
}

/** Options for a governed execute call. approvalId resumes a previously approved escalation. */
export interface ProtectedToolExecuteOptions {
  readonly approvalId?: string;
}
/** A tool with the same name and description, but a governed execute method. */
export interface ProtectedAegisoraTool {
  readonly name: string;
  readonly description: string;
  execute(input: unknown, options?: ProtectedToolExecuteOptions): Promise<unknown>;
}

export interface ProtectToolsOptions {
  readonly agentId: string;
  readonly contract: AegisoraTaskContract;
  readonly tools: readonly AegisoraToolDefinition[];
}