import type {
  RuntimeMiddleware,
  RuntimeMiddlewareContext,
} from "../types/middleware";

export class SecurityMiddleware implements RuntimeMiddleware {
  name = "security";

  async execute(
    context: RuntimeMiddlewareContext,
  ): Promise<RuntimeMiddlewareContext> {
    if (
      !Number.isFinite(context.riskScore) ||
      context.riskScore < 0
    ) {
      const signals = context.signals.includes("INVALID_RISK_SCORE")
        ? [...context.signals, "HIGH_SECURITY_RISK"]
        : [
            ...context.signals,
            "INVALID_RISK_SCORE",
            "HIGH_SECURITY_RISK",
          ];

      return {
        ...context,

        blocked: true,

        riskScore: 100,

        signals,
      };
    }

    if (context.riskScore >= 90) {
      return {
        ...context,

        blocked: true,

        riskScore: Math.min(100, context.riskScore),

        signals: [...context.signals, "HIGH_SECURITY_RISK"],
      };
    }

    return context;
  }
}
