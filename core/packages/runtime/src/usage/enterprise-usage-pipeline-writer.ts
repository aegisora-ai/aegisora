import type {
  EnterpriseUsageEvent,
  EnterpriseUsageWindow,
} from "@aegisora/core";

import type {
  CreateEnterpriseUsageEventInput,
} from "@aegisora/core";

import type {
  EnterpriseUsageWriter,
} from "../enforcement/enterprise-usage-bridge";

import {
  SupabaseEnterpriseUsageProjectionWriter,
} from "./supabase-usage-projection-writer";

import type {
  EnterpriseUsageProjectionPersistResult,
} from "./supabase-usage-projection-writer";

export interface EnterpriseUsageLedgerWriterLike
  extends EnterpriseUsageWriter {}

export interface EnterpriseUsagePipelineWriterConfig {
  readonly ledgerWriter: EnterpriseUsageLedgerWriterLike;
  readonly projectionWriter:
    SupabaseEnterpriseUsageProjectionWriter;
  /** Fixed window for every event. Provide this or resolveWindow. */
  readonly window?: EnterpriseUsageWindow;
  /** Return the projection window for an event, for example from event.createdAt. */
  readonly resolveWindow?: (
    event: EnterpriseUsageEvent,
  ) => EnterpriseUsageWindow;
  /**
   * Called when the projection returns ignored. If omitted, a
   * USAGE_PIPELINE_IGNORED process warning is emitted.
   */
  readonly onIgnored?: (
    event: EnterpriseUsageEvent,
    window: EnterpriseUsageWindow,
    result: EnterpriseUsageProjectionPersistResult,
  ) => void | Promise<void>;
}

function validateWindow(
  window: EnterpriseUsageWindow | undefined,
): asserts window is EnterpriseUsageWindow {
  if (
    !window ||
    typeof window.startAt !== "string" ||
    typeof window.endAt !== "string"
  ) {
    throw new Error(
      "[USAGE_PIPELINE:INVALID] window must contain valid ordered timestamps",
    );
  }

  const start = Date.parse(window.startAt);
  const end = Date.parse(window.endAt);

  if (
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    end <= start
  ) {
    throw new Error(
      "[USAGE_PIPELINE:INVALID] window must contain valid ordered timestamps",
    );
  }
}

export class EnterpriseUsagePipelineWriter
  implements EnterpriseUsageWriter
{
  constructor(
    private readonly config:
      EnterpriseUsagePipelineWriterConfig,
  ) {
    const hasWindow = config.window !== undefined;
    const hasResolver = config.resolveWindow !== undefined;

    if (hasWindow === hasResolver) {
      throw new Error(
        "[USAGE_PIPELINE:INVALID] provide exactly one of window or resolveWindow",
      );
    }

    if (
      hasResolver &&
      typeof config.resolveWindow !== "function"
    ) {
      throw new Error(
        "[USAGE_PIPELINE:INVALID] resolveWindow must be a function",
      );
    }

    if (
      config.onIgnored !== undefined &&
      typeof config.onIgnored !== "function"
    ) {
      throw new Error(
        "[USAGE_PIPELINE:INVALID] onIgnored must be a function",
      );
    }

    if (hasWindow) {
      validateWindow(config.window);
    }
  }

  async create(
    input: CreateEnterpriseUsageEventInput,
  ): Promise<EnterpriseUsageEvent> {
    const event =
      await this.config.ledgerWriter.create(
        input,
      );

    const window = this.config.resolveWindow
      ? this.config.resolveWindow(event)
      : this.config.window;

    validateWindow(window);

    const result =
      await this.config.projectionWriter.project(
        event,
        window,
      );

    if (result.status === "ignored") {
      await this.reportIgnored(event, window, result);
    }

    return event;
  }

  private async reportIgnored(
    event: EnterpriseUsageEvent,
    window: EnterpriseUsageWindow,
    result: EnterpriseUsageProjectionPersistResult,
  ): Promise<void> {
    if (this.config.onIgnored) {
      await this.config.onIgnored(event, window, result);
      return;
    }

    process.emitWarning(
      `[USAGE_PIPELINE:IGNORED] event ${event.eventId} was not projected into window ${window.startAt}..${window.endAt}`,
      { code: "USAGE_PIPELINE_IGNORED" },
    );
  }
}
