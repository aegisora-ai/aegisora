import type {
  EvidenceRecord,
} from "@aegisora/core";

export interface EvidenceStore {
  record(
    evidence: EvidenceRecord,
  ): void;

  upsert(
    evidence: EvidenceRecord,
  ): void;

  getAll(): EvidenceRecord[];

  getById(
    evidenceId: string,
  ): EvidenceRecord | undefined;

  getByTraceId(
    traceId: string,
  ): EvidenceRecord[];

  getByDecisionId(
    decisionId: string,
  ): EvidenceRecord[];

  getByAgent(
    agentId: string,
  ): EvidenceRecord[];
}

/**
 * In-memory canonical evidence persistence.
 *
 * This is intentionally an implementation detail of the audit layer.
 * The shared EvidenceRecord contract remains owned by @aegisora/core.
 */
export class MemoryEvidenceStore
  implements EvidenceStore {

  private readonly records =
    new Map<string, EvidenceRecord>();

  private maxEvidence: number | undefined;

  private evicted = 0;

  /** Number of records dropped because of the limit. */
  get evictedCount(): number {
    return this.evicted;
  }

  /** Keeps only the newest records. Undefined removes the limit. */
  setMaxEvidence(
    maxEvidence: number | undefined,
  ): void {
    if (
      maxEvidence !== undefined &&
      (!Number.isSafeInteger(maxEvidence) || maxEvidence < 1)
    ) {
      throw new RangeError(
        "maxEvidence must be a positive integer.",
      );
    }

    this.maxEvidence = maxEvidence;
    this.trim();
  }

  has(evidenceId: string): boolean {
    return this.records.has(evidenceId);
  }

  private trim(): void {
    if (this.maxEvidence === undefined) {
      return;
    }

    // A Map iterates in insertion order, so the oldest record comes first.
    for (const evidenceId of this.records.keys()) {
      if (this.records.size <= this.maxEvidence) {
        return;
      }

      this.records.delete(evidenceId);
      this.evicted++;
    }
  }

  private clone(
    evidence: EvidenceRecord,
  ): EvidenceRecord {
    return structuredClone(evidence);
  }

  record(
    evidence: EvidenceRecord,
  ): void {
    if (this.records.has(evidence.evidenceId)) {
      return;
    }

    this.records.set(
      evidence.evidenceId,
      this.clone(evidence),
    );
    this.trim();
  }

  upsert(
    evidence: EvidenceRecord,
  ): void {
    this.records.set(
      evidence.evidenceId,
      this.clone(evidence),
    );
    this.trim();
  }

  getAll(): EvidenceRecord[] {
    return Array.from(
      this.records.values(),
    ).map((record) =>
      this.clone(record),
    );
  }

  getById(
    evidenceId: string,
  ): EvidenceRecord | undefined {
    const record =
      this.records.get(evidenceId);

    return record
      ? this.clone(record)
      : undefined;
  }

  getByTraceId(
    traceId: string,
  ): EvidenceRecord[] {
    return this.getAll().filter(
      (record) =>
        record.traceId === traceId,
    );
  }

  getByDecisionId(
    decisionId: string,
  ): EvidenceRecord[] {
    return this.getAll().filter(
      (record) =>
        record.decisionId === decisionId,
    );
  }

  getByAgent(
    agentId: string,
  ): EvidenceRecord[] {
    return this.getAll().filter(
      (record) =>
        record.agentId === agentId,
    );
  }
}
