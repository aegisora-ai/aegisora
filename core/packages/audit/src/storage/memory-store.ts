import type { AuditEvent } from "../events/audit-event";

function cloneAuditEvent(event: AuditEvent): AuditEvent {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    throw new Error("Audit event must be an object.");
  }

  try {
    return structuredClone(event);
  } catch {
    throw new Error("Audit event must be structured-cloneable.");
  }
}

/** Where AuditLogger keeps its events. Implement it to use your own storage. */
export interface AuditStore {
  save(event: AuditEvent): Promise<void>;

  list(): Promise<AuditEvent[]>;
}

export class MemoryAuditStore implements AuditStore {
  private events: AuditEvent[] = [];

  async save(event: AuditEvent): Promise<void> {
    this.events.push(cloneAuditEvent(event));
  }

  async list(): Promise<AuditEvent[]> {
    return this.events.map((event) => cloneAuditEvent(event));
  }
}
