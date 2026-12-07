import {
  PermissionEngine,
} from "../../permissions";

import type {
  ExecutionIntent,
} from "../types/execution-intent";

import type {
  GovernanceContext,
} from "../types/governance-context";

import type {
  GovernanceStage,
  GovernanceStageResult,
} from "./governance-stage";

export class IdentityAccessStage
  implements GovernanceStage {

  readonly id = "identity-access";

  readonly name = "Identity and Access";

  readonly order = 20;

  private readonly permissions: PermissionEngine;

  constructor(
    permissions: PermissionEngine =
      new PermissionEngine(),
  ) {
    this.permissions = permissions;
  }

  async evaluate(
    intent: ExecutionIntent,
    _context: GovernanceContext,
  ): Promise<GovernanceStageResult> {
    const actor = intent?.actor;
    const actorId =
      typeof actor?.id === "string"
        ? actor.id.trim()
        : "";
    const actorType =
      typeof actor?.type === "string"
        ? actor.type.trim()
        : "";
    const agentId =
      typeof intent?.agentId === "string"
        ? intent.agentId.trim()
        : "";

    if (
      !actor ||
      !actorId ||
      !actorType ||
      !agentId
    ) {
      return {
        decision: "BLOCK",
        reason: "Execution identity is missing.",
        riskScore: 100,
      };
    }

    if (
      actorType.toLowerCase() === "agent" &&
      (actorId !== agentId ||
        actor.id !== intent.agentId)
    ) {
      return {
        decision: "BLOCK",
        reason:
          "Agent actor identity does not match execution intent agentId",
        riskScore: 100,
      };
    }

    const permission =
      this.permissions.check({
        agentId,
        resourceType:
          intent.target.type === "provider"
            ? "provider"
            : "tool",
        tool: intent.target.name,
        action: intent.action,
        metadata: intent.metadata,
      });

    if (permission.action === "deny") {
      return {
        decision: "BLOCK",
        reason:
          permission.reason ??
          "Execution permission denied.",
        riskScore: 100,
        metadata: {
          identityVerified: true,
          actorId,
          actorType,
          permissionDecision: "deny",
          permissionConfidence:
            permission.confidence,
        },
      };
    }

    if (permission.action === "review") {
      return {
        decision: "ESCALATE",
        reason:
          permission.reason ??
          "Execution requires permission review.",
        riskScore: 50,
        metadata: {
          identityVerified: true,
          actorId,
          actorType,
          permissionDecision: "review",
          permissionConfidence:
            permission.confidence,
        },
      };
    }

    return {
      decision: "ALLOW",

      metadata: {
        identityVerified: true,
        actorId,
        actorType,
        permissionDecision: "allow",
        permissionConfidence:
          permission.confidence,
      },
    };
  }
}
