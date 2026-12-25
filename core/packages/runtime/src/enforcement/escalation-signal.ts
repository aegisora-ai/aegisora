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
