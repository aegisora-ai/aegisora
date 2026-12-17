import {
  appendFileSync,
  mkdirSync,
  readFileSync,
} from "node:fs";

import {
  dirname,
} from "node:path";

import type {
  ApprovalRecord,
  ApprovalStatus,
  ApprovalStore,
} from "./approval";

const APPROVAL_STATUSES =
  new Set<ApprovalStatus>([
    "pending",
    "approved",
    "rejected",
    "expired",
    "consumed",
  ]);

const REQUIRED_STRINGS = [
  "approvalId",
  "agentId",
  "action",
  "traceId",
  "decisionId",
  "executionId",
  "requestHash",
  "createdAt",
  "expiresAt",
] as const;

const OPTIONAL_STRINGS = [
  "approvedAt",
  "approvedBy",
  "rejectedAt",
  "rejectedBy",
  "rejectionReason",
  "consumedAt",
] as const;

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

function invalidLine(
  reason: string,
  filePath: string,
  line: number,
): Error {
  return new Error(
    `Approval file contains ${reason} at line ${line}: ${filePath}`,
  );
}

function reviveApproval(
  value: unknown,
  filePath: string,
  line: number,
): ApprovalRecord {
  if (!isRecord(value)) {
    throw invalidLine(
      "a non-object",
      filePath,
      line,
    );
  }

  for (const key of REQUIRED_STRINGS) {
    if (typeof value[key] !== "string") {
      throw invalidLine(
        `an invalid ${key}`,
        filePath,
        line,
      );
    }
  }

  for (const key of OPTIONAL_STRINGS) {
    if (
      value[key] !== undefined &&
      typeof value[key] !== "string"
    ) {
      throw invalidLine(
        `an invalid ${key}`,
        filePath,
        line,
      );
    }
  }

  if (value.decision !== "ESCALATE") {
    throw invalidLine(
      "an invalid decision",
      filePath,
      line,
    );
  }

  if (
    typeof value.status !== "string" ||
    !APPROVAL_STATUSES.has(
      value.status as ApprovalStatus,
    )
  ) {
    throw invalidLine(
      "an invalid status",
      filePath,
      line,
    );
  }

  if (
    !Number.isFinite(
      new Date(
        value.createdAt as string,
      ).getTime(),
    ) ||
    !Number.isFinite(
      new Date(
        value.expiresAt as string,
      ).getTime(),
    )
  ) {
    throw invalidLine(
      "an invalid timestamp",
      filePath,
      line,
    );
  }

  return {
    ...(value as unknown as ApprovalRecord),
  };
}

/**
 * Append-only JSON Lines approval persistence.
 *
 * create() and update() append a complete ApprovalRecord per line. The file
 * is replayed on construction and the last record for an approvalId wins.
 * Previews are intentionally not stored here; they remain memory-only in
 * PreviewingApprovalEngine.
 */
export class FileApprovalStore
  implements ApprovalStore {

  private readonly records =
    new Map<string, ApprovalRecord>();

  constructor(
    private readonly filePath: string,
  ) {
    if (
      typeof filePath !== "string" ||
      filePath.trim().length === 0
    ) {
      throw new Error(
        "Approval file path is required.",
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
          throw invalidLine(
            "invalid JSON",
            this.filePath,
            index + 1,
          );
        }

        const record = reviveApproval(
          parsed,
          this.filePath,
          index + 1,
        );

        this.records.set(
          record.approvalId,
          record,
        );
      },
    );
  }

  private append(
    record: ApprovalRecord,
  ): void {
    mkdirSync(
      dirname(this.filePath),
      { recursive: true },
    );

    appendFileSync(
      this.filePath,
      `${JSON.stringify(record)}\n`,
      "utf8",
    );
  }

  create(
    record: ApprovalRecord,
  ): ApprovalRecord {
    if (
      this.records.has(
        record.approvalId,
      )
    ) {
      throw new Error(
        `Approval already exists: ${record.approvalId}`,
      );
    }

    const snapshot = reviveApproval(
      { ...record },
      this.filePath,
      this.records.size + 1,
    );

    this.append(snapshot);

    this.records.set(
      snapshot.approvalId,
      snapshot,
    );

    return {
      ...snapshot,
    };
  }

  getById(
    approvalId: string,
  ): ApprovalRecord | undefined {
    const record =
      this.records.get(
        approvalId,
      );

    return record
      ? { ...record }
      : undefined;
  }

  list(): ApprovalRecord[] {
    return Array.from(
      this.records.values(),
      (record) => ({
        ...record,
      }),
    );
  }

  update(
    approvalId: string,
    patch: Partial<ApprovalRecord>,
  ): ApprovalRecord {
    const current =
      this.records.get(
        approvalId,
      );

    if (!current) {
      throw new Error(
        `Approval not found: ${approvalId}`,
      );
    }

    if (
      patch.approvalId !== undefined &&
      patch.approvalId !== approvalId
    ) {
      throw new Error(
        `Approval ID cannot be changed: ${approvalId}`,
      );
    }

    const next = reviveApproval(
      {
        ...current,
        ...patch,
        approvalId: current.approvalId,
      },
      this.filePath,
      this.records.size + 1,
    );

    this.append(next);

    this.records.set(
      approvalId,
      next,
    );

    return {
      ...next,
    };
  }
}
