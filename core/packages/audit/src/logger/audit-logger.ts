import { randomUUID } from "crypto";

import { MemoryAuditStore } from "../storage/memory-store";

import type { AuditDecision, AuditEvent } from "../events/audit-event";
import type { AuditStore } from "../storage/memory-store";

const VALID_AUDIT_DECISIONS = new Set<AuditDecision>([
  "ALLOW",
  "BLOCK",
  "ESCALATE",
]);

export interface AuditInput {
  agentId: string;

  action: string;

  decision: AuditDecision;

  riskScore: number;

  metadata?: Record<string, unknown>;
}

function cloneMetadata(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  try {
    return structuredClone(metadata);
  } catch {
    throw new Error("Audit metadata must be structured-cloneable.");
  }
}

export class AuditLogger {
  constructor(private store: AuditStore = new MemoryAuditStore()) {}

  async record(input: AuditInput): Promise<AuditEvent> {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("Audit input must be an object.");
    }

    if (typeof input.agentId !== "string" || !input.agentId.trim()) {
      throw new Error("Audit input requires a non-empty agentId.");
    }

    if (typeof input.action !== "string" || !input.action.trim()) {
      throw new Error("Audit input requires a non-empty action.");
    }

    if (!VALID_AUDIT_DECISIONS.has(input.decision)) {
      throw new Error(`Invalid audit decision: ${String(input.decision)}`);
    }

    if (
      typeof input.riskScore !== "number" ||
      !Number.isFinite(input.riskScore) ||
      input.riskScore < 0 ||
      input.riskScore > 100
    ) {
      throw new Error(
        "Audit riskScore must be a finite number between 0 and 100.",
      );
    }

    let clonedMetadata: Record<string, unknown> | undefined;
    if (input.metadata !== undefined) {
      if (
        typeof input.metadata !== "object" ||
        input.metadata === null ||
        Array.isArray(input.metadata)
      ) {
        throw new Error(
          "Audit metadata must be a plain object when provided.",
        );
      }
      clonedMetadata = cloneMetadata(input.metadata);
    }

    const event: AuditEvent = {
      id: randomUUID(),
      timestamp: new Date(),
      agentId: input.agentId,
      action: input.action,
      decision: input.decision,
      riskScore: input.riskScore,
      ...(clonedMetadata !== undefined
        ? { metadata: clonedMetadata }
        : {}),
    };

    await this.store.save(structuredClone(event));

    return structuredClone(event);
  }

  async getEvents(): Promise<AuditEvent[]> {
    const events = await this.store.list();
    return events.map((event) => structuredClone(event));
  }
}
