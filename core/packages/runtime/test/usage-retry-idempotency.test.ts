import assert from "node:assert/strict";
import { test } from "node:test";
import { EnterpriseUsageLedger, EnterpriseUsageMetering } from "@aegisora/core";
import {
  EnterpriseUsageRuntimeBridge,
  type EnterpriseUsageRuntimeInput,
  type EnterpriseUsageWriter,
} from "../src/enforcement/enterprise-usage-bridge";
import {
  SupabaseEnterpriseUsageLedgerWriter,
  type SupabaseUsageLedgerInsertClient,
} from "../src/usage/supabase-usage-ledger-writer";

const input: EnterpriseUsageRuntimeInput = {
  traceId: "trace-1",
  decisionId: "decision-1",
  executionId: "exec-1",
  evidenceId: "evidence-1",
  agentId: "agent-1",
  providerId: "provider-1",
  modelId: "model-1",
  outcome: "executed",
  usage: { promptTokens: 100, completionTokens: 25, totalTokens: 125 },
};

function bridge(writer: EnterpriseUsageWriter, workspaceId = "workspace-1") {
  return new EnterpriseUsageRuntimeBridge({ workspaceId, writer });
}

test("retry after a lost acknowledgement meters one execution once", async () => {
  const ledger = new EnterpriseUsageLedger();
  const writer: EnterpriseUsageWriter = {
    async create(event) { return ledger.create(event); },
  };
  const first = bridge({
    async create(event) {
      ledger.create(event);
      throw new Error("lost acknowledgement");
    },
  });
  await assert.rejects(first.record(input), /lost acknowledgement/);
  const original = ledger.list()[0];

  // A new bridge must be able to retry without any local deduplication state.
  const retries = await Promise.all([
    bridge(writer).record({ ...input }),
    bridge(writer).record({ ...input, metadata: { attempt: 3 } }),
  ]);
  assert.equal(ledger.list().length, 1);
  for (const event of retries) assert.deepEqual(event, original);
  const summary = new EnterpriseUsageMetering().summarizeWorkspace(
    "workspace-1",
    { startAt: "2000-01-01T00:00:00Z", endAt: "2100-01-01T00:00:00Z" },
    ledger.list(),
  );
  assert.equal(summary.eventCount, 1);
  assert.equal(summary.totalTokens, 125);
});

test("independent executions and workspaces count separately, conflicting replays fail", async () => {
  const ledger = new EnterpriseUsageLedger();
  const writer: EnterpriseUsageWriter = {
    async create(event) { return ledger.create(event); },
  };
  const first = bridge(writer);
  await first.record(input);
  await first.record({ ...input, executionId: "exec-2" });
  await bridge(writer, "workspace-2").record(input);
  await assert.rejects(
    first.record({
      ...input,
      usage: { promptTokens: 100, completionTokens: 26, totalTokens: 126 },
    }),
    /USAGE:DUPLICATE/,
  );
  assert.equal(ledger.listForWorkspace("workspace-1").length, 2);
  assert.equal(ledger.listForWorkspace("workspace-2").length, 1);
});

test("Supabase retries return the original event only after verifying the committed row", async () => {
  let row: Record<string, unknown> | undefined;
  const client: SupabaseUsageLedgerInsertClient = {
    from() {
      return {
        async insert(candidate) {
          if (row) return { error: { code: "23505" } };
          row = candidate;
          throw new Error("lost acknowledgement");
        },
        select() {
          return {
            match(filters) {
              assert.deepEqual(filters, {
                workspace_id: "workspace-1",
                event_id: row?.event_id,
              });
              return { async maybeSingle() { return { data: row ?? null, error: null }; } };
            },
          };
        },
      };
    },
  };
  const runtime = bridge(new SupabaseEnterpriseUsageLedgerWriter({ client }));
  await assert.rejects(runtime.record(input), /lost acknowledgement/);
  assert.ok(row);
  // Simulate the database's timestamp formatting and a different retry payload.
  row.created_at = "2026-01-02T03:04:05+00:00";
  const replay = await runtime.record({ ...input, metadata: { attempt: 2 } });
  assert.equal(replay.createdAt, row.created_at);
  assert.deepEqual(replay.metadata, row.metadata);
  await assert.rejects(runtime.record({ ...input, outcome: "failed" }), /USAGE_LEDGER:PERSISTENCE/);
  row.workspace_id = "different-workspace";
  await assert.rejects(runtime.record(input), /USAGE_LEDGER:PERSISTENCE/);
});

test("an insert-only writer cannot acknowledge an unverified duplicate", async () => {
  const client = {
    from: () => ({ insert: async () => ({ error: { code: "23505" } }) }),
  };
  const runtime = bridge(new SupabaseEnterpriseUsageLedgerWriter({ client }));
  await assert.rejects(runtime.record(input), /USAGE_LEDGER:PERSISTENCE/);
});
