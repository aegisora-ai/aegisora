/**
 * Marks an Error as a genuine ENFORCEMENT:ESCALATE outcome so callers
 * can branch on it without parsing error message text, which a tool
 * handler or preflight could forge by throwing a similarly-worded
 * Error.
 *
 * Deliberately not exported from any package index: only code within
 * this module graph (tool-registry.ts, agent-runtime.ts) can import
 * this file directly, so a protected tool's execute()/preflight()
 * cannot call markEscalation() to fake an escalation and dodge a real
 * failure.
 */

const ESCALATED_ERRORS = new WeakSet<Error>();

export function markEscalation<E extends Error>(error: E): E {
  ESCALATED_ERRORS.add(error);
  return error;
}

export function isEnforcementEscalation(error: unknown): boolean {
  return error instanceof Error && ESCALATED_ERRORS.has(error);
}

/**
 * Marks the Error ToolRegistry.authorize() throws for a BLOCK caused
 * specifically by a problem with the approvalId *supplied* when
 * resuming (unknown, still pending, or bound to a different request -
 * see EnforcementResult.recoverableApprovalFailure). Nothing executed,
 * so the goal is exactly where it was and safe to leave resumable.
 *
 * Only ToolRegistry.authorize() ever marks this, on an Error it
 * constructs itself from the enforcement decision - never a tool's own
 * preflight()/execute() Error - and only this module graph can import
 * this file, so a protected tool has no way to forge the marking and
 * dodge a real failure. A BLOCK from a preflight rejection, an expired
 * task contract, a permission denial, or an approval that was
 * explicitly rejected/expired/consumed is never marked and stays
 * terminal.
 */
const RECOVERABLE_APPROVAL_FAILURES = new WeakSet<Error>();

export function markRecoverableApprovalFailure<E extends Error>(error: E): E {
  RECOVERABLE_APPROVAL_FAILURES.add(error);
  return error;
}

export function isRecoverableApprovalFailure(error: unknown): boolean {
  return error instanceof Error && RECOVERABLE_APPROVAL_FAILURES.has(error);
}
