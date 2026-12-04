import {
  RuntimeEvent,
} from "../events";

export interface PolicyRule {
  name: string;
  tool?: string;
  action: "allow" | "block";
}

export interface PolicyDecision {
  allowed: boolean;
  reason: string;
}

interface ToolEventPayload {
  tool?: string;
}

function normalizeToolName(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : undefined;
}

function getMetadataTool(container: unknown): string | undefined {
  if (
    typeof container !== "object" ||
    container === null ||
    !("metadata" in container)
  ) {
    return undefined;
  }

  const metadata = (container as Record<string, unknown>).metadata;
  if (typeof metadata !== "object" || metadata === null) {
    return undefined;
  }

  return normalizeToolName((metadata as Record<string, unknown>).tool);
}

export class RuntimePolicyEngine {
  private rules: PolicyRule[] = [
    {
      name: "block-dangerous-tools",
      tool: "shell",
      action: "block",
    },
  ];

  evaluate(event: RuntimeEvent): PolicyDecision {
    if (
      typeof event.payload === "object" &&
      event.payload !== null &&
      "tool" in event.payload
    ) {
      const rawTool = (event.payload as Record<string, unknown>).tool;
      if (rawTool !== undefined && typeof rawTool !== "string") {
        return {
          allowed: false,
          reason: "Policy blocked invalid non-string tool identifier",
        };
      }
    }

    const payloadTool =
      typeof event.payload === "object" && event.payload !== null
        ? normalizeToolName((event.payload as Record<string, unknown>).tool)
        : undefined;

    const payloadMetadataTool = getMetadataTool(event.payload);
    const eventMetadataTool = getMetadataTool(event);

    for (const rule of this.rules) {
      const ruleTool = normalizeToolName(rule.tool);
      if (
        ruleTool !== undefined &&
        rule.action === "block" &&
        (ruleTool === payloadTool ||
          ruleTool === payloadMetadataTool ||
          ruleTool === eventMetadataTool)
      ) {
        return {
          allowed: false,
          reason:
            "Policy blocked tool: " +
            (payloadTool ?? payloadMetadataTool ?? eventMetadataTool ?? "unknown"),
        };
      }
    }

    return {
      allowed: true,
      reason: "Policy approved",
    };
  }
}
