import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  CreateEnterpriseUsageEventInput,
  EnterpriseUsageEvent,
} from "@aegisora/core";
import {
  EnterpriseUsageRuntimeBridge,
  type EnterpriseUsageRuntimeInput,
} from "../src/enforcement/enterprise-usage-bridge";
import {
  SupabaseEnterpriseUsageLedgerWriter,
  type SupabaseUsageLedgerInsertClient,
} from "../src/usage/supabase-usage-ledger-writer";

function createRecordingClient(): {
  client: SupabaseUsageLedgerInsertClient;
  rows: Record<string, unknown>[];
} {
  const rows: Record<string, unknown>[] = [];
  const client: SupabaseUsageLedgerInsertClient = {
    from() {
      return {
        async insert(row) {
          rows.push(row);
          return { error: null };
        },
      };
    },
  };
  return { client, rows };
}

function validWriterInput(): CreateEnterpriseUsageEventInput {
  return {
    eventId: "evt-valid-1",
    workspaceId: "ws-usage-1",
    traceId: "tr-1",
    decisionId: "dec-1",
    executionId: "exec-1",
    evidenceId: "ev-1",
    agentId: "agent-1",
    providerId: "openai",
    modelId: "gpt-4.1-mini",
    eventType: "provider.execution",
    outcome: "executed",
    usage: {
      promptTokens: 40,
      completionTokens: 15,
      totalTokens: 55,
    },
    createdAt: "2026-12-08T07:00:00.000Z",
  };
}

function validBridgeInput(): EnterpriseUsageRuntimeInput {
  return {
    traceId: "tr-b1",
    decisionId: "dec-b1",
    executionId: "exec-b1",
    evidenceId: "ev-b1",
    agentId: "agent-b1",
    providerId: "openai",
    modelId: "gpt-4.1-mini",
    outcome: "executed",
    usage: {
      promptTokens: 12,
      completionTokens: 8,
      totalTokens: 20,
    },
  };
}

test("SupabaseEnterpriseUsageLedgerWriter rejects invalid token totals, negative/NaN counts, bad outcome, and invalid createdAt", async () => {
  const { client, rows } = createRecordingClient();
  const writer = new SupabaseEnterpriseUsageLedgerWriter({ client });

  const invalidCases: Array<{
    label: string;
    input: CreateEnterpriseUsageEventInput;
  }> = [
    {
      label: "negative promptTokens",
      input: {
        ...validWriterInput(),
        usage: { promptTokens: -1, completionTokens: 10, totalTokens: 9 },
      },
    },
    {
      label: "NaN completionTokens",
      input: {
        ...validWriterInput(),
        usage: { promptTokens: 10, completionTokens: Number.NaN, totalTokens: 10 },
      },
    },
    {
      label: "fractional tokens",
      input: {
        ...validWriterInput(),
        usage: { promptTokens: 1.5, completionTokens: 2.5, totalTokens: 4 },
      },
    },
    {
      label: "mismatched totalTokens",
      input: {
        ...validWriterInput(),
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 999 },
      },
    },
    {
      label: "invalid outcome",
      input: {
        ...validWriterInput(),
        outcome: "bypassed" as unknown as "executed",
      },
    },
    {
      label: "invalid createdAt timestamp",
      input: {
        ...validWriterInput(),
        createdAt: "not-a-timestamp",
      },
    },
  ];

  for (const c of invalidCases) {
    await assert.rejects(
      () => writer.create(c.input),
      /\[USAGE_LEDGER:INVALID\]/,
      `expected [USAGE_LEDGER:INVALID] for ${c.label}`,
    );
  }

  assert.equal(rows.length, 0, "no invalid usage event may reach Supabase insert");

  const ok = await writer.create(validWriterInput());
  assert.equal(ok.usage.totalTokens, 55);
  assert.equal(rows.length, 1);
});

test("EnterpriseUsageRuntimeBridge rejects corrupt token totals and invalid outcomes before invoking writer", async () => {
  const persisted: EnterpriseUsageEvent[] = [];
  const bridge = new EnterpriseUsageRuntimeBridge({
    workspaceId: "ws-bridge-1",
    writer: {
      async create(input) {
        const record = { ...input } as EnterpriseUsageEvent;
        persisted.push(record);
        return record;
      },
    },
  });

  await assert.rejects(
    () =>
      bridge.record({
        ...validBridgeInput(),
        usage: { promptTokens: -5, completionTokens: 5, totalTokens: 0 },
      }),
    /non-negative safe integer/i,
  );

  await assert.rejects(
    () =>
      bridge.record({
        ...validBridgeInput(),
        usage: { promptTokens: 10, completionTokens: 20, totalTokens: 25 },
      }),
    /totalTokens must equal promptTokens \+ completionTokens/i,
  );

  await assert.rejects(
    () =>
      bridge.record({
        ...validBridgeInput(),
        outcome: "unknown" as unknown as "executed",
      }),
    /outcome/i,
  );

  assert.equal(persisted.length, 0);

  const recorded = await bridge.record(validBridgeInput());
  assert.equal(recorded.usage.totalTokens, 20);
  assert.equal(persisted.length, 1);
});
