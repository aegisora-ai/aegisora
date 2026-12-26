import {
  createHash,
  randomUUID,
} from "node:crypto";

import type {
  ApprovalConsumeInput,
  ApprovalCreateInput,
  ApprovalDecisionInput,
  ApprovalRecord,
  ApprovalRequestBinding,
  ApprovalStatus,
  ApprovalStore,
} from "./approval";

/**
 * Thrown by validate()/requireRecord() when consuming an approvalId
 * fails. `recoverable` tells a caller whether the goal that was trying
 * to resume is still safe to leave pending: true for a problem with the
 * *supplied identity* (unknown, not yet decided, or bound to a
 * different request) where nothing about the original escalation
 * changed, false for a problem with the *approval itself* (explicitly
 * rejected, expired, or already consumed) - a final disposition that a
 * retry cannot fix.
 */
export class ApprovalValidationError extends Error {
  constructor(message: string, readonly recoverable: boolean) {
    super(message);
    this.name = "ApprovalValidationError";
  }
}

export class MemoryApprovalStore
  implements ApprovalStore {

  private readonly records =
    new Map<string, ApprovalRecord>();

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

    this.records.set(
      record.approvalId,
      { ...record },
    );

    return {
      ...record,
    };
  }

  getById(
    approvalId: string,
  ): ApprovalRecord | undefined {

    const record =
      this.records.get(approvalId);

    return record
      ? { ...record }
      : undefined;
  }

  list(): ApprovalRecord[] {

    return Array.from(
      this.records.values(),
    ).map(
      (record) => ({ ...record }),
    );
  }

  update(
    approvalId: string,
    patch: Partial<ApprovalRecord>,
  ): ApprovalRecord {

    const current =
      this.records.get(approvalId);

    if (!current) {
      throw new Error(
        `Approval not found: ${approvalId}`,
      );
    }

    const next: ApprovalRecord = {
      ...current,
      ...patch,
    };

    this.records.set(
      approvalId,
      next,
    );

    return {
      ...next,
    };
  }

  delete(
    approvalId: string,
  ): void {

    this.records.delete(
      approvalId,
    );
  }
}

export class ApprovalEngine {

  constructor(
    private readonly store: ApprovalStore =
      new MemoryApprovalStore(),
  ) {}

  create(
    input: ApprovalCreateInput,
  ): ApprovalRecord {

    const now =
      new Date();

    const expiresAt =
      new Date(input.expiresAt);

    if (
      !Number.isFinite(
        expiresAt.getTime(),
      )
    ) {
      throw new Error(
        "Approval expiresAt must be a valid ISO timestamp",
      );
    }

    if (
      expiresAt.getTime() <=
      now.getTime()
    ) {
      throw new Error(
        "Approval expiresAt must be in the future",
      );
    }

    const requestHash =
      this.hashBinding({
        agentId:
          input.agentId,

        action:
          input.action,

        traceId:
          input.traceId,

        decisionId:
          input.decisionId,

        executionId:
          input.executionId,

        request:
          input.request,
      });

    const record: ApprovalRecord = {
      approvalId:
        randomUUID(),

      agentId:
        input.agentId,

      action:
        input.action,

      traceId:
        input.traceId,

      decisionId:
        input.decisionId,

      executionId:
        input.executionId,

      requestHash,

      decision:
        "ESCALATE",

      status:
        "pending",

      createdAt:
        now.toISOString(),

      expiresAt:
        expiresAt.toISOString(),
    };

    return this.store.create(
      record,
    );
  }

  get(
    approvalId: string,
  ): ApprovalRecord | undefined {

    const record =
      this.store.getById(
        approvalId,
      );

    if (!record) {
      return undefined;
    }

    return this.normalizeExpiry(
      record,
    );
  }

  list(): ApprovalRecord[] {

    return this.store
      .list()
      .map(
        (record) =>
          this.normalizeExpiry(record),
      );
  }

  approve(
    input: ApprovalDecisionInput,
  ): ApprovalRecord {

    const record =
      this.requireRecord(
        input.approvalId,
      );

    this.expireIfNeeded(
      record,
    );

    if (
      record.status !==
      "pending"
    ) {
      throw new Error(
        `Approval cannot be approved from status: ${record.status}`,
      );
    }

    if (
      record.agentId.trim() ===
      input.actorId.trim()
    ) {
      throw new Error(
        "Separation of duties: the requester cannot approve their own request.",
      );
    }

    return this.store.update(
      record.approvalId,
      {
        status:
          "approved",

        approvedAt:
          new Date().toISOString(),

        approvedBy:
          input.actorId,
      },
    );
  }

  reject(
    input: ApprovalDecisionInput & {
      reason?: string;
    },
  ): ApprovalRecord {

    const record =
      this.requireRecord(
        input.approvalId,
      );

    this.expireIfNeeded(
      record,
    );

    if (
      record.status !==
      "pending"
    ) {
      throw new Error(
        `Approval cannot be rejected from status: ${record.status}`,
      );
    }

    return this.store.update(
      record.approvalId,
      {
        status:
          "rejected",

        rejectedAt:
          new Date().toISOString(),

        rejectedBy:
          input.actorId,

        rejectionReason:
          input.reason,
      },
    );
  }

  expire(
    approvalId: string,
  ): ApprovalRecord {

    const record =
      this.requireRecord(
        approvalId,
      );

    if (
      record.status ===
      "consumed"
    ) {
      throw new Error(
        "Consumed approval cannot expire",
      );
    }

    if (
      record.status ===
      "rejected"
    ) {
      throw new Error(
        "Rejected approval cannot expire",
      );
    }

    if (
      record.status ===
      "expired"
    ) {
      return record;
    }

    return this.store.update(
      approvalId,
      {
        status:
          "expired",
      },
    );
  }

  validate(
    input: ApprovalConsumeInput,
  ): ApprovalRecord {

    const record =
      this.requireRecord(
        input.approvalId,
      );

    this.expireIfNeeded(
      record,
    );

    if (
      record.status !==
      "approved"
    ) {
      // A still-pending approval just hasn't been decided yet - safe
      // to leave the goal waiting. Rejected, expired, or already
      // consumed are each a final disposition: no retry fixes them.
      throw new ApprovalValidationError(
        `Approval cannot be consumed from status: ${record.status}`,
        record.status === "pending",
      );
    }

    if (
      record.agentId !==
      input.agentId
    ) {
      throw new ApprovalValidationError(
        "Approval agent binding mismatch",
        true,
      );
    }

    if (
      record.action !==
      input.action
    ) {
      throw new ApprovalValidationError(
        "Approval action binding mismatch",
        true,
      );
    }

    if (
      record.traceId !==
      input.traceId
    ) {
      throw new ApprovalValidationError(
        "Approval trace binding mismatch",
        true,
      );
    }

    if (
      record.decisionId !==
      input.decisionId
    ) {
      throw new ApprovalValidationError(
        "Approval decision binding mismatch",
        true,
      );
    }

    if (
      record.executionId !==
      input.executionId
    ) {
      throw new ApprovalValidationError(
        "Approval execution binding mismatch",
        true,
      );
    }

    const actualHash =
      this.hashBinding({
        agentId:
          input.agentId,

        action:
          input.action,

        traceId:
          input.traceId,

        decisionId:
          input.decisionId,

        executionId:
          input.executionId,

        request:
          input.request,
      });

    if (
      actualHash !==
      record.requestHash
    ) {
      throw new ApprovalValidationError(
        "Approval request binding mismatch",
        true,
      );
    }

    return {
      ...record,
    };
  }
  consume(
    input: ApprovalConsumeInput,
  ): ApprovalRecord {

    const record =
      this.validate(
        input,
      );

    return this.store.update(
      record.approvalId,
      {
        status:
          "consumed",

        consumedAt:
          new Date().toISOString(),
      },
    );
  }
  private requireRecord(
    approvalId: string,
  ): ApprovalRecord {

    const record =
      this.store.getById(
        approvalId,
      );

    if (!record) {
      throw new ApprovalValidationError(
        `Approval not found: ${approvalId}`,
        true,
      );
    }

    return record;
  }

  private expireIfNeeded(
    record: ApprovalRecord,
  ): void {

    if (
      record.status ===
      "pending" ||
      record.status ===
      "approved"
    ) {

      const expiresAt =
        new Date(
          record.expiresAt,
        ).getTime();

      if (
        Date.now() >=
        expiresAt
      ) {

        this.store.update(
          record.approvalId,
          {
            status:
              "expired",
          },
        );

        record.status =
          "expired";
      }
    }
  }

  private normalizeExpiry(
    record: ApprovalRecord,
  ): ApprovalRecord {

    const copy = {
      ...record,
    };

    this.expireIfNeeded(
      copy,
    );

    const latest =
      this.store.getById(
        record.approvalId,
      );

    return latest
      ? { ...latest }
      : copy;
  }

  private hashBinding(
    binding: ApprovalRequestBinding,
  ): string {

    const canonical =
      JSON.stringify(
        this.canonicalize(
          binding,
        ),
      );

    return `ahs1:${createHash(
      "sha256",
    )
      .update(canonical)
      .digest("hex")}`;
  }

  /**
   * Code-unit comparison of canonicalized values.
   *
   * localeCompare is deliberately not used: it depends on the runtime
   * locale, so the same binding could hash differently in different
   * environments.
   */
  private compareCanonical(
    a: unknown,
    b: unknown,
  ): number {
    const aJson =
      JSON.stringify(a);
    const bJson =
      JSON.stringify(b);

    if (aJson === bJson) {
      return 0;
    }

    return aJson < bJson
      ? -1
      : 1;
  }

  private canonicalize(
    value: unknown,
  ): unknown {
    if (value === undefined) {
      return ["undefined"];
    }

    if (value === null) {
      return ["null"];
    }

    if (typeof value === "boolean") {
      return ["boolean", value];
    }

    if (typeof value === "string") {
      return ["string", value];
    }

    if (typeof value === "number") {
      if (Number.isNaN(value)) {
        return ["number", "NaN"];
      }

      if (value === Number.POSITIVE_INFINITY) {
        return ["number", "Infinity"];
      }

      if (value === Number.NEGATIVE_INFINITY) {
        return ["number", "-Infinity"];
      }

      if (Object.is(value, -0)) {
        return ["number", "-0"];
      }

      return ["number", value];
    }

    if (
      typeof value === "bigint" ||
      typeof value === "symbol" ||
      typeof value === "function"
    ) {
      throw new Error(
        "Approval binding contains an unsupported value type",
      );
    }

    if (Array.isArray(value)) {
      return [
        "array",
        value.map(
          (item) =>
            this.canonicalize(item),
        ),
      ];
    }

    if (value instanceof Date) {
      return [
        "date",
        Number.isNaN(value.getTime())
          ? "Invalid Date"
          : value.toISOString(),
      ];
    }

    if (value instanceof RegExp) {
      return ["regexp", value.source, value.flags];
    }

    if (value instanceof Set) {
      return [
        "set",
        [...value]
          .map((item) => this.canonicalize(item))
          .sort((a, b) =>
            this.compareCanonical(a, b),
          ),
      ];
    }

    if (value instanceof Map) {
      return [
        "map",
        [...value.entries()]
          .map(([k, v]) => [
            this.canonicalize(k),
            this.canonicalize(v),
          ])
          .sort((a, b) =>
            this.compareCanonical(a[0], b[0]),
          ),
      ];
    }

    if (ArrayBuffer.isView(value)) {
      return [
        "typedarray",
        value.constructor.name,
        [
          ...new Uint8Array(
            value.buffer,
            value.byteOffset,
            value.byteLength,
          ),
        ],
      ];
    }

    if (typeof value === "object") {
      const object =
        value as Record<
          string,
          unknown
        >;

      /*
       * Read every own property through its descriptor.
       *
       * Object.keys() only sees enumerable string-keyed properties, so a
       * request could hide authority-relevant data in a non-enumerable
       * field, and accessors would be hashed by invoking user-controlled
       * getters. Both fail closed here instead.
       */
      const entries: Array<
        [string, unknown]
      > = [];

      for (const key of Reflect.ownKeys(
        object,
      )) {
        if (typeof key === "symbol") {
          throw new Error(
            "Approval request contains symbol-keyed properties.",
          );
        }

        const descriptor =
          Object.getOwnPropertyDescriptor(
            object,
            key,
          );

        if (!descriptor) {
          throw new Error(
            `Approval request property disappeared during canonicalization: ${key}`,
          );
        }

        if (
          !Object.prototype.hasOwnProperty.call(
            descriptor,
            "value",
          )
        ) {
          throw new Error(
            `Approval request property is an accessor and cannot be canonicalized: ${key}`,
          );
        }

        entries.push([
          key,
          this.canonicalize(
            descriptor.value,
          ),
        ]);
      }

      entries.sort(
        (a, b) =>
          a[0] < b[0]
            ? -1
            : a[0] > b[0]
              ? 1
              : 0,
      );

      return [
        "object",
        entries,
      ];
    }

    throw new Error(
      "Approval binding contains an unsupported value type",
    );
  }
}
