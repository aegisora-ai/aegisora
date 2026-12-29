import {
  assertEnterpriseAlertRule,
  EnterpriseAlertEvent,
  EnterpriseAlertMatch,
  EnterpriseAlertRule,
  CreateEnterpriseAlertRuleInput,
} from "./types";

export function clone(
  value?: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    ...(value ?? {}),
  });
}

type RuleDedupeState = {
  /**
   * Per correlation key: the latest event time alerted (at) and the
   * process uptime when it was stored (storedAt), both in ms.
   */
  readonly seen: Map<string, Readonly<{ at: number; storedAt: number }>>;
  readonly windowMs: number;
  sweptAt: number;
};

export class EnterpriseAlertEngine {

  private readonly rules =
    new Map<string, EnterpriseAlertRule>();

  /**
   * Per rule. Entries expire on process uptime, not event time, so late,
   * out-of-order, backfilled or future-dated events cannot push another
   * entry out early.
   */
  private readonly dedupe =
    new Map<string, RuleDedupeState>();

  createRule(
    input: CreateEnterpriseAlertRuleInput,
  ): EnterpriseAlertRule {

    if (
      this.rules.has(
        input.ruleId,
      )
    ) {
      throw new Error(
        `Enterprise alert rule already exists: ${input.ruleId}`,
      );
    }

    const now =
      new Date();

    const rule:
      EnterpriseAlertRule =
      Object.freeze({
        ruleId:
          input.ruleId,

        workspaceId:
          input.workspaceId,

        name:
          input.name,

        description:
          input.description,

        enabled:
          input.enabled ??
          true,

        source:
          input.source,

        severity:
          input.severity,

        minRiskScore:
          input.minRiskScore,

        requiredDecision:
          input.requiredDecision,

        dedupeWindowMs:
          input.dedupeWindowMs ??
          300_000,

        createdAt:
          input.createdAt instanceof Date
            ? new Date(
                input.createdAt.getTime(),
              )
            : input.createdAt !== undefined
              ? (input.createdAt as Date)
              : now,

        updatedAt:
          now,

        metadata:
          clone(
            input.metadata,
          ),
      });

    assertEnterpriseAlertRule(
      rule,
    );

    this.rules.set(
      rule.ruleId,
      rule,
    );

    return rule;
  }

  get(
    ruleId: string,
  ): EnterpriseAlertRule | undefined {
    return this.rules.get(
      ruleId,
    );
  }

  getForWorkspace(
    workspaceId: string,
    ruleId: string,
  ): EnterpriseAlertRule | undefined {

    const rule =
      this.rules.get(ruleId);

    if (!rule) {
      return undefined;
    }

    if (
      rule.workspaceId !==
      workspaceId
    ) {
      return undefined;
    }

    return rule;
  }

  listForWorkspace(
    workspaceId: string,
  ): readonly EnterpriseAlertRule[] {

    return Object.freeze(
      Array.from(
        this.rules.values(),
      ).filter(
        (rule) =>
          rule.workspaceId ===
          workspaceId,
      ),
    );
  }

  /**
   * For each rule, at most once per its window, drop entries stored two or
   * more windows ago. Covers every rule, so a rule that stops receiving
   * events is still cleaned up.
   */
  private sweepExpired(
    uptime: number,
  ): void {
    for (const state of this.dedupe.values()) {
      if (uptime - state.sweptAt < state.windowMs) {
        continue;
      }

      for (const [key, entry] of state.seen) {
        if (uptime - entry.storedAt >= 2 * state.windowMs) {
          state.seen.delete(key);
        }
      }

      state.sweptAt = uptime;
    }
  }

  evaluate(
    event: EnterpriseAlertEvent,
  ): readonly EnterpriseAlertMatch[] {

    if (
      event.occurredAt !== undefined &&
      (
        !(event.occurredAt instanceof Date) ||
        Number.isNaN(event.occurredAt.getTime())
      )
    ) {
      throw new Error(
        "Enterprise alert occurredAt must be a valid Date.",
      );
    }

    const now =
      event.occurredAt !== undefined
        ? event.occurredAt.getTime()
        : Date.now();

    const uptime =
      performance.now();

    this.sweepExpired(uptime);

    const matches:
      EnterpriseAlertMatch[] = [];

    for (
      const rule
      of this.rules.values()
    ) {

      if (!rule.enabled) {
        continue;
      }

      if (
        rule.workspaceId !==
        event.workspaceId
      ) {
        continue;
      }

      if (
        rule.source !==
        event.source
      ) {
        continue;
      }

      if (
        rule.requiredDecision !==
          undefined &&
        rule.requiredDecision !==
          event.decision
      ) {
        continue;
      }

      if (
        rule.minRiskScore !==
          undefined &&
        (
          event.riskScore ===
            undefined ||
          event.riskScore <
            rule.minRiskScore
        )
      ) {
        continue;
      }

      if (
        rule.dedupeWindowMs > 0
      ) {
        const key =
          JSON.stringify([
            rule.ruleId,
            event.workspaceId,
            event.traceId ?? "",
            event.decisionId ?? "",
            event.executionId ?? "",
            event.evidenceId ?? "",
            event.auditId ?? "",
            event.agentId ?? "",
          ]);

        let state =
          this.dedupe.get(rule.ruleId);

        if (!state) {
          state = {
            seen: new Map(),
            windowMs: rule.dedupeWindowMs,
            sweptAt: uptime,
          };
          this.dedupe.set(rule.ruleId, state);
        }

        const last =
          state.seen.get(key)?.at;

        if (
          last !== undefined &&
          Math.abs(now - last) <
            rule.dedupeWindowMs
        ) {
          continue;
        }

        state.seen.set(
          key,
          {
            at:
              last !== undefined
                ? Math.max(last, now)
                : now,
            storedAt: uptime,
          },
        );
      }

      matches.push(
        Object.freeze({
          matched:
            true,

          ruleId:
            rule.ruleId,

          workspaceId:
            rule.workspaceId,

          severity:
            rule.severity,

          reason:
            `Alert rule matched: ${rule.name}`,

          traceId:
            event.traceId,

          decisionId:
            event.decisionId,

          executionId:
            event.executionId,

          evidenceId:
            event.evidenceId,

          auditId:
            event.auditId,

          agentId:
            event.agentId,
        }),
      );
    }

    return Object.freeze(
      matches,
    );
  }
}
