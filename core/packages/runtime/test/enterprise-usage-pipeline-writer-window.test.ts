import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  CreateEnterpriseUsageEventInput,
  EnterpriseUsageEvent,
  EnterpriseUsageWindow,
} from "@aegisora/core";

import {
  BaseProvider,
  type ProviderRequest,
  type ProviderResponse,
} from "../src/providers/base-provider";
import {
  ProviderExecutionGateway,
} from "../src/providers/provider-execution-gateway";
import {
  ProviderRouter,
} from "../src/providers/provider-router";
import {
  RuntimeContext,
} from "../src/context/runtime-context";
import {
  EnterpriseUsagePipelineWriter,
} from "../src/usage/enterprise-usage-pipeline-writer";
import type {
  EnterpriseUsagePipelineWriterConfig,
} from "../src/usage/enterprise-usage-pipeline-writer";
import type {
  EnterpriseUsageProjectionPersistResult,
  SupabaseEnterpriseUsageProjectionWriter,
} from "../src/usage/supabase-usage-projection-writer";

const DECEMBER_WINDOW: EnterpriseUsageWindow = {
  startAt: "2026-12-01T00:00:00.000Z",
  endAt: "2027-01-01T00:00:00.000Z",
};

const PAST_WINDOW: EnterpriseUsageWindow = {
  startAt: "2020-01-01T00:00:00.000Z",
  endAt: "2020-02-01T00:00:00.000Z",
};

function usageInput(
  createdAt: string,
  totalTokens = 100,
): CreateEnterpriseUsageEventInput {
  return {
    eventId: createdAt,
    workspaceId: "workspace-390",
    traceId: "trace-390",
    decisionId: "decision-390",
    executionId: `exec-${createdAt}`,
    evidenceId: "evidence-390",
    agentId: "agent-390",
    providerId: "openai",
    modelId: "gpt-4.1-mini",
    eventType: "provider.execution",
    outcome: "executed",
    usage: {
      promptTokens: totalTokens,
      completionTokens: 0,
      totalTokens,
    },
    createdAt,
    metadata: {},
  };
}

function monthWindow(event: EnterpriseUsageEvent): EnterpriseUsageWindow {
  const created = new Date(event.createdAt);
  return {
    startAt: new Date(
      Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), 1),
    ).toISOString(),
    endAt: new Date(
      Date.UTC(created.getUTCFullYear(), created.getUTCMonth() + 1, 1),
    ).toISOString(),
  };
}

interface HarnessOptions {
  readonly window?: EnterpriseUsageWindow;
  readonly resolveWindow?: (
    event: EnterpriseUsageEvent,
  ) => EnterpriseUsageWindow;
  readonly onIgnored?: EnterpriseUsagePipelineWriterConfig["onIgnored"];
}

function createHarness(options: HarnessOptions) {
  const ledger: EnterpriseUsageEvent[] = [];
  const projected: EnterpriseUsageEvent[] = [];
  const projectionCalls: Array<{
    readonly eventId: string;
    readonly window: EnterpriseUsageWindow;
  }> = [];

  const ledgerWriter = {
    async create(
      input: CreateEnterpriseUsageEventInput,
    ): Promise<EnterpriseUsageEvent> {
      const event: EnterpriseUsageEvent = Object.freeze({
        eventId: input.eventId,
        workspaceId: input.workspaceId,
        traceId: input.traceId,
        decisionId: input.decisionId,
        executionId: input.executionId,
        evidenceId: input.evidenceId,
        agentId: input.agentId,
        providerId: input.providerId,
        modelId: input.modelId,
        eventType: input.eventType ?? "provider.execution",
        outcome: input.outcome,
        usage: Object.freeze({ ...input.usage }),
        createdAt: input.createdAt ?? "2026-01-01T00:00:00.000Z",
        metadata: Object.freeze({ ...(input.metadata ?? {}) }),
      });
      ledger.push(event);
      return event;
    },
  };

  const projectionWriter = {
    async project(
      event: EnterpriseUsageEvent,
      window: EnterpriseUsageWindow,
    ): Promise<EnterpriseUsageProjectionPersistResult> {
      projectionCalls.push({
        eventId: event.eventId,
        window,
      });
      const createdMs = Date.parse(event.createdAt);
      const inside =
        createdMs >= Date.parse(window.startAt) &&
        createdMs < Date.parse(window.endAt);
      if (inside) {
        projected.push(event);
      }
      return {
        status: inside ? "applied" : "ignored",
        eventId: event.eventId,
      };
    },
  } as unknown as SupabaseEnterpriseUsageProjectionWriter;

  const config: Record<string, unknown> = {
    ledgerWriter,
    projectionWriter,
  };
  if (options.window !== undefined) {
    config.window = options.window;
  }
  if (options.resolveWindow !== undefined) {
    config.resolveWindow = options.resolveWindow;
  }
  if (options.onIgnored !== undefined) {
    config.onIgnored = options.onIgnored;
  }

  const writer = new EnterpriseUsagePipelineWriter(
    config as unknown as EnterpriseUsagePipelineWriterConfig,
  );

  return {
    writer,
    ledger,
    projected,
    projectionCalls,
  };
}

test("resolveWindow projects each event into the window it belongs to", async () => {
  const harness = createHarness({ resolveWindow: monthWindow });
  const timestamps = [
    "2026-12-31T23:59:00.000Z",
    "2027-01-01T00:01:00.000Z",
    "2027-01-15T12:00:00.000Z",
  ];

  for (const createdAt of timestamps) {
    const event = await harness.writer.create(usageInput(createdAt));
    assert.equal(event.createdAt, createdAt);
  }

  const tokenTotal = (events: readonly EnterpriseUsageEvent[]) =>
    events.reduce((total, event) => total + event.usage.totalTokens, 0);

  assert.equal(tokenTotal(harness.ledger), 300);
  assert.equal(tokenTotal(harness.projected), 300);
  assert.deepEqual(
    harness.projectionCalls.map((call) => call.window),
    [
      {
        startAt: "2026-12-01T00:00:00.000Z",
        endAt: "2027-01-01T00:00:00.000Z",
      },
      {
        startAt: "2027-01-01T00:00:00.000Z",
        endAt: "2027-02-01T00:00:00.000Z",
      },
      {
        startAt: "2027-01-01T00:00:00.000Z",
        endAt: "2027-02-01T00:00:00.000Z",
      },
    ],
  );
});

test("fixed window remains supported for events inside it", async () => {
  let ignoredCalls = 0;
  const harness = createHarness({
    window: DECEMBER_WINDOW,
    onIgnored: () => {
      ignoredCalls += 1;
    },
  });

  const event = await harness.writer.create(
    usageInput("2026-12-15T00:00:00.000Z"),
  );

  assert.equal(harness.ledger.length, 1);
  assert.deepEqual(harness.projected, [event]);
  assert.deepEqual(harness.projectionCalls[0]?.window, DECEMBER_WINDOW);
  assert.equal(ignoredCalls, 0);
});

test("ignored projection is reported to onIgnored and create resolves", async () => {
  const reports: Array<{
    readonly event: EnterpriseUsageEvent;
    readonly window: EnterpriseUsageWindow;
    readonly result: EnterpriseUsageProjectionPersistResult;
  }> = [];
  const harness = createHarness({
    window: DECEMBER_WINDOW,
    onIgnored: async (event, window, result) => {
      reports.push({ event, window, result });
    },
  });
  const createdAt = "2027-01-15T12:00:00.000Z";

  const event = await harness.writer.create(usageInput(createdAt));

  assert.equal(harness.ledger.length, 1);
  assert.equal(harness.projected.length, 0);
  assert.equal(harness.projectionCalls.length, 1);
  assert.deepEqual(harness.projectionCalls[0]?.window, DECEMBER_WINDOW);
  assert.equal(reports.length, 1);
  assert.equal(reports[0]?.event, event);
  assert.deepEqual(reports[0]?.window, DECEMBER_WINDOW);
  assert.deepEqual(reports[0]?.result, {
    status: "ignored",
    eventId: createdAt,
  });
});

test("ignored projection without onIgnored emits a warning and create resolves", async () => {
  const harness = createHarness({ window: DECEMBER_WINDOW });
  const createdAt = "2027-01-15T12:00:00.000Z";
  const warningPromise = new Promise<Error>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("expected USAGE_PIPELINE_IGNORED warning")),
      1000,
    );
    process.once("warning", (warning) => {
      clearTimeout(timer);
      resolve(warning);
    });
  });

  const event = await harness.writer.create(usageInput(createdAt));

  assert.equal(event.createdAt, createdAt);
  assert.equal(harness.projected.length, 0);
  const warning = await warningPromise;
  assert.match(warning.message, /\[USAGE_PIPELINE:IGNORED\]/);
  assert.match(warning.message, new RegExp(createdAt));
  assert.equal(
    (warning as Error & { code?: string }).code,
    "USAGE_PIPELINE_IGNORED",
  );
});

test("pipeline writer validates its window configuration", async () => {
  const configBase = {
    ledgerWriter: {
      async create(input: CreateEnterpriseUsageEventInput) {
        return input as EnterpriseUsageEvent;
      },
    },
    projectionWriter: {
      async project() {
        return { status: "applied" as const, eventId: "event-1" };
      },
    },
  };

  assert.throws(
    () =>
      new EnterpriseUsagePipelineWriter(
        configBase as unknown as EnterpriseUsagePipelineWriterConfig,
      ),
    /provide exactly one of window or resolveWindow/,
  );

  assert.throws(
    () =>
      new EnterpriseUsagePipelineWriter({
        ...configBase,
        window: DECEMBER_WINDOW,
        resolveWindow: monthWindow,
      } as unknown as EnterpriseUsagePipelineWriterConfig),
    /provide exactly one of window or resolveWindow/,
  );

  const invalidWindow = {
    startAt: DECEMBER_WINDOW.endAt,
    endAt: DECEMBER_WINDOW.startAt,
  };

  assert.throws(
    () =>
      new EnterpriseUsagePipelineWriter({
        ...configBase,
        window: invalidWindow,
      } as unknown as EnterpriseUsagePipelineWriterConfig),
    /\[USAGE_PIPELINE:INVALID\] window must contain valid ordered timestamps/,
  );

  assert.throws(
    () =>
      new EnterpriseUsagePipelineWriter({
        ...configBase,
        window: DECEMBER_WINDOW,
        onIgnored: "not-a-function",
      } as unknown as EnterpriseUsagePipelineWriterConfig),
    /\[USAGE_PIPELINE:INVALID\] onIgnored must be a function/,
  );

  const harness = createHarness({
    resolveWindow: () => invalidWindow,
  });

  await assert.rejects(
    harness.writer.create(usageInput("2026-12-15T00:00:00.000Z")),
    /\[USAGE_PIPELINE:INVALID\] window must contain valid ordered timestamps/,
  );
  assert.equal(harness.ledger.length, 1);
  assert.equal(harness.projectionCalls.length, 0);
});

class ProviderSpy extends BaseProvider {
  readonly name = "openai";
  calls = 0;

  async generate(_request: ProviderRequest): Promise<ProviderResponse> {
    this.calls += 1;
    return {
      provider: "openai",
      model: "gpt-4.1-mini",
      output: "answer",
      usage: {
        promptTokens: 100,
        completionTokens: 0,
        totalTokens: 100,
      },
    };
  }
}

test("provider response survives an ignored usage projection", async () => {
  const context = new RuntimeContext();
  const executionToken = Symbol("usage-pipeline-window-test");
  const router = new ProviderRouter(executionToken);
  const provider = new ProviderSpy();
  router.register("openai", provider);
  const gateway = new ProviderExecutionGateway(
    context,
    router,
    undefined,
    undefined,
    executionToken,
  );
  const agentId = "usage-window-agent";
  context.agentRegistry.register({
    id: agentId,
    name: "Usage Window Agent",
    status: "idle",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const reported: string[] = [];
  const harness = createHarness({
    window: PAST_WINDOW,
    onIgnored: (event) => {
      reported.push(event.eventId);
    },
  });
  gateway.configureEnterpriseUsage({
    workspaceId: "workspace-390",
    writer: harness.writer,
  });

  const response = await gateway.generate({
    agentId,
    provider: "openai",
    request: {
      model: "gpt-4.1-mini",
      prompt: "hello",
    },
  });

  assert.equal(response.output, "answer");
  assert.equal(provider.calls, 1);
  assert.equal(harness.ledger.length, 1);
  assert.equal(harness.projected.length, 0);
  assert.deepEqual(reported, [harness.ledger[0]?.eventId]);
});
