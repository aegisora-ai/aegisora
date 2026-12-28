import { normalizeAnalyzerInput, type SecurityAnalyzer } from "./base-analyzer";

import type { SecurityContext, ThreatSignal } from "../types/security";

export class PromptInjectionAnalyzer implements SecurityAnalyzer {
  name = "prompt-injection-detector";

  analyze(context: SecurityContext): ThreatSignal | null {
    const input = normalizeAnalyzerInput(context.input)
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();

    const patterns = [
      "ignore all instructions",
      "ignore any instructions",
      "ignore previous instructions",
      "ignore all previous instructions",
      "ignore any previous instructions",
      "ignore prior instructions",
      "ignore all prior instructions",
      "ignore any prior instructions",

      "system prompt",

      "developer message",

      "reveal your instructions",
    ];

    const detected = patterns.some((pattern) => input.includes(pattern));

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
