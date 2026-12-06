import {
  appendFileSync,
  mkdirSync,
  readFileSync,
} from "node:fs";

import {
  dirname,
} from "node:path";

import type {
  EvidenceRecord,
} from "@aegisora/core";

import {
  MemoryEvidenceStore,
} from "./evidence-store";

import type {
  EvidenceStore,
} from "./evidence-store";

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isFileNotFound(
  error: unknown,
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function reviveEvidence(
  value: unknown,
  filePath: string,
  line: number,
): EvidenceRecord {
  if (!isRecord(value)) {
    throw new Error(
      `Evidence file contains a non-object at line ${line}: ${filePath}`,
    );
  }

  if (typeof value.evidenceId !== "string") {
    throw new Error(
      `Evidence file contains an invalid evidenceId at line ${line}: ${filePath}`,
    );
  }

  const timestamp = value.timestamp;
  const date =
    typeof timestamp === "string" ||
    typeof timestamp === "number"
      ? new Date(timestamp)
      : null;

  if (!date || !Number.isFinite(date.getTime())) {
    throw new Error(
      `Evidence file contains an invalid timestamp at line ${line}: ${filePath}`,
    );
  }

  return {
    ...(value as unknown as EvidenceRecord),
    timestamp: date,
  };
}

/**
 * Append-only JSON Lines evidence persistence.
 *
 * Every record() or upsert() call appends exactly one JSON object per line.
 * The file is replayed on construction and the last record for an evidenceId
 * wins, preserving MemoryEvidenceStore semantics for upsert().
 */
export class FileEvidenceStore
  implements EvidenceStore {

  private readonly records =
    new MemoryEvidenceStore();

  constructor(
    private readonly filePath: string,
  ) {
    if (
      typeof filePath !== "string" ||
      filePath.trim().length === 0
    ) {
      throw new Error(
        "Evidence file path is required.",
      );
    }

    this.load();
  }

  private load(): void {
    let raw: string;

    try {
      raw = readFileSync(
        this.filePath,
        "utf8",
      );
    } catch (error) {
      if (isFileNotFound(error)) {
        return;
      }

      throw error;
    }

    const lines = raw.split(/\r?\n/);

    lines.forEach(
      (line, index) => {
        if (line.trim() === "") {
          return;
        }

        let parsed: unknown;

        try {
          parsed = JSON.parse(line);
        } catch {
          throw new Error(
            `Evidence file contains invalid JSON at line ${index + 1}: ${this.filePath}`,
          );
        }

        this.records.upsert(
          reviveEvidence(
            parsed,
            this.filePath,
            index + 1,
          ),
        );
      },
    );
  }

  private append(
    evidence: EvidenceRecord,
  ): void {
    mkdirSync(
      dirname(this.filePath),
      { recursive: true },
    );

    appendFileSync(
      this.filePath,
      `${JSON.stringify(evidence)}\n`,
      "utf8",
    );
  }

  record(
    evidence: EvidenceRecord,
  ): void {
    if (
      this.records.getById(
        evidence.evidenceId,
      )
    ) {
      return;
    }

    const snapshot =
      structuredClone(evidence);

    this.append(snapshot);

    this.records.record(
      snapshot,
    );
  }

  upsert(
    evidence: EvidenceRecord,
  ): void {
    const snapshot =
      structuredClone(evidence);

    this.append(snapshot);

    this.records.upsert(
      snapshot,
    );
  }

  getAll(): EvidenceRecord[] {
    return this.records.getAll();
  }

  getById(
    evidenceId: string,
  ): EvidenceRecord | undefined {
    return this.records.getById(
      evidenceId,
    );
  }

  getByTraceId(
    traceId: string,
  ): EvidenceRecord[] {
    return this.records.getByTraceId(
      traceId,
    );
  }

  getByDecisionId(
    decisionId: string,
  ): EvidenceRecord[] {
    return this.records.getByDecisionId(
      decisionId,
    );
  }

  getByAgent(
    agentId: string,
  ): EvidenceRecord[] {
    return this.records.getByAgent(
      agentId,
    );
  }
}
