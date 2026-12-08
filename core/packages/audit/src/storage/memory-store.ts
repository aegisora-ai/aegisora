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

export class MemoryAuditStore {
  private events: AuditEvent[] = [];

  async save(event: AuditEvent): Promise<void> {
    this.events.push(cloneAuditEvent(event));
  }

  async list(): Promise<AuditEvent[]> {
    return this.events.map((event) => cloneAuditEvent(event));
  }
}
