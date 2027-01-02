/**
 * Limits for the history a runtime keeps in memory. A store without a limit
 * keeps every record, which is the default.
 *
 * When a store is full, its oldest record is dropped. Export evidence that has
 * to be kept before it reaches the limit.
 */
export interface RuntimeRetentionOptions {
  /** Runtime events, including their payloads. */
  readonly maxEvents?: number;

  /** Decision traces returned by getDecisionTraces(). */
  readonly maxDecisions?: number;

  /** Evidence records returned by getEvidence(). */
  readonly maxEvidence?: number;
}

/** Rejects limits that would otherwise disable retention without notice. */
export function assertRetentionLimit(
  name: string,
  limit: number | undefined,
): void {
  if (
    limit !== undefined &&
    (!Number.isSafeInteger(limit) || limit < 1)
  ) {
    throw new RangeError(`${name} must be a positive integer.`);
  }
}
