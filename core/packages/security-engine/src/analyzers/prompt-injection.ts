import { normalizeAnalyzerInput, type SecurityAnalyzer } from "./base-analyzer";

import type { SecurityContext, ThreatSignal } from "../types/security";

export class PromptInjectionAnalyzer implements SecurityAnalyzer {
  name = "prompt-injection-detector";

  analyze(context: SecurityContext): ThreatSignal | null {
    const input = normalizeAnalyzerInput(context.input)
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();

    const patterns: RegExp[] = [
      // "ignore (all|any|previous|prior|all/any previous|all/any prior) instructions"
      // — covers the common paraphrases of the canonical prompt-injection
      // opener. See issue #365.
      /ignore\s+(?:(?:all|any)(?:\s+(?:previous|prior))?|(?:previous|prior))\s+instructions/,

      /system\s+prompt/,

      /developer\s+message/,

      /reveal\s+your\s+instructions/,
    ];

    const detected = patterns.some((pattern) => pattern.test(input));

    if (!detected) {
      return null;
    }

    return {
      type: "PROMPT_INJECTION",

      severity: "HIGH",

      description: "Potential prompt injection attempt detected.",

      score: 80,
    };
  }
}
