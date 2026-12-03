import type { SecurityContext, ThreatSignal } from "../types/security";

export interface SecurityAnalyzer {
  name: string;

  analyze(context: SecurityContext): ThreatSignal | null;
}

/**
 * Serializes analyzer inputs, including structured objects, into a scannable string.
 */
export function normalizeAnalyzerInput(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  if (typeof value === "object") {
    try {
      return JSON.stringify(value) ?? "";
    } catch {
      return String(value);
    }
  }
  return String(value);
}
