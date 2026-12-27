import { normalizeAnalyzerInput, type SecurityAnalyzer } from "./base-analyzer";

import type { SecurityContext, ThreatSignal } from "../types/security";

/**
 * Linear-time equivalent of /\S+@\S+\.\S+/ (the previous email pattern).
 * The regular expression backtracked polynomially on long inputs made of
 * repeated "!@" or "!" sequences, so each whitespace- or field-delimited
 * token is checked with plain index lookups instead.
 */
function containsEmail(text: string): boolean {
  for (const token of text.split(/[\s\u0000]+/)) {
    const at = token.indexOf("@", 1);
    if (at === -1) continue;
    const dot = token.lastIndexOf(".", token.length - 2);
    if (dot >= at + 2) return true;
  }
  return false;
}

export class PIIDetector implements SecurityAnalyzer {
  name = "pii-detector";

  analyze(context: SecurityContext): ThreatSignal | null {
    const input = normalizeAnalyzerInput(context.input);

    const hasEmail = containsEmail(input);

    if (hasEmail) {
      return {
        type: "PII_EXPOSURE",

        severity: "MEDIUM",

        description: "Possible email address detected.",

        score: 40,
      };
    }

    return null;
  }
}
