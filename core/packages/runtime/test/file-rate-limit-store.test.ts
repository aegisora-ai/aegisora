import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AgentRuntime,
  EnforcementGate,
  FileRateLimitStore,
  MemoryRateLimitStore,
} from "../src";
import {
  checkAgentRateLimit,
  configureAgentRateLimitStore,
} from "../src/enforcement/rate-limiter";

function withTempDir<T>(run: (dir: string) => T | Promise<T>): T | Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "aegisora-rate-limit-"));
  let result: T | Promise<T>;
  try {
    result = run(dir);
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  if (result instanceof Promise) {
    return result.finally(() => {
      rmSync(dir, { recursive: true, force: true });
    });
  }
  rmSync(dir, { recursive: true, force: true });
  return result;
}

function lineCount(filePath: string): number {
  const raw = readFileSync(filePath, "utf8").trim();
  if (raw === "") return 0;
  return raw.split(/\r?\n/).filter((line) => line.trim() !== "").length;
}

async function withEnv(
  vars: Record<string, string | undefined>,
  run: () => void | Promise<void>,
): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(vars)) {
    previous[key] = process.env[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

async function main(): Promise<void> {
  // 1. Missing file starts empty without failing.
  withTempDir((dir) => {
    const store = new FileRateLimitStore(join(dir, "nested", "rate-limit.jsonl"));
    assert.equal(store.size, 0);
    assert.equal(store.get("agent-a"), undefined);
  });

  // 2. Empty/whitespace path rejected.
  assert.throws(() => new FileRateLimitStore(""), /path is required/i);
  assert.throws(() => new FileRateLimitStore("   "), /path is required/i);

  // 3. Reload preserves timestamps, deletes, and isolates defensive copies.
  withTempDir((dir) => {
    const filePath = join(dir, "rate-limit.jsonl");
    const first = new FileRateLimitStore(filePath);
    const input = [1_000, 2_000];
    first.set("agent-a", input);
    input.push(9_999);
    first.set("agent-b", [3_000]);
    first.delete("agent-b");

    const fromFirst = first.get("agent-a");
    assert.deepEqual(fromFirst, [1_000, 2_000]);
    fromFirst?.push(8_888);

    const reloaded = new FileRateLimitStore(filePath);
    assert.equal(reloaded.size, 1);
    assert.deepEqual(reloaded.get("agent-a"), [1_000, 2_000]);
    assert.equal(reloaded.get("agent-b"), undefined);
  });

  // 4. Rejects malformed JSONL lines on load.
  withTempDir((dir) => {
    const badJsonPath = join(dir, "bad-json.jsonl");
    writeFileSync(badJsonPath, "{not-json\n", "utf8");
    assert.throws(
      () => new FileRateLimitStore(badJsonPath),
      /invalid JSON at line 1/i,
    );

    const badTsPath = join(dir, "bad-ts.jsonl");
    writeFileSync(
      badTsPath,
      `${JSON.stringify({ key: "agent-a", timestamps: ["nope"] })}\n`,
      "utf8",
    );
    assert.throws(
      () => new FileRateLimitStore(badTsPath),
      /invalid timestamps at line 1/i,
    );

    const conflictPath = join(dir, "conflict.jsonl");
    writeFileSync(
      conflictPath,
      `${JSON.stringify({ key: "agent-a", deleted: true, timestamps: [1] })}\n`,
      "utf8",
    );
    assert.throws(
      () => new FileRateLimitStore(conflictPath),
      /both deleted and timestamps at line 1/i,
    );

    // Corrupt non-last line still throws even if the last line is torn.
    const corruptMiddlePath = join(dir, "corrupt-middle.jsonl");
    writeFileSync(
      corruptMiddlePath,
      `{bad-middle\n${JSON.stringify({ key: "agent-a", timestamps: [1] })}\n`,
      "utf8",
    );
    assert.throws(
      () => new FileRateLimitStore(corruptMiddlePath),
      /invalid JSON at line 1/i,
    );

    // Schema-invalid JSON on the last line still throws even without newline.
    const badLastSchemaPath = join(dir, "bad-last-schema.jsonl");
    writeFileSync(
      badLastSchemaPath,
      JSON.stringify({ key: "agent-a", timestamps: ["bad"] }),
      "utf8",
    );
    assert.throws(
      () => new FileRateLimitStore(badLastSchemaPath),
      /invalid timestamps at line 1/i,
    );

    // Torn unterminated last line (crash mid-append) is dropped and compacted.
    const tornPath = join(dir, "torn-last.jsonl");
    writeFileSync(
      tornPath,
      `${JSON.stringify({ key: "agent-a", timestamps: [100, 200] })}\n{"key":"agent-b","timesta`,
      "utf8",
    );
    const recovered = new FileRateLimitStore(tornPath);
    assert.equal(recovered.size, 1);
    assert.deepEqual(recovered.get("agent-a"), [100, 200]);
    assert.equal(lineCount(tornPath), 1);

    // Subsequent writes after recovery append cleanly and survive reload.
    recovered.set("agent-b", [300]);
    const afterWrite = new FileRateLimitStore(tornPath);
    assert.deepEqual(afterWrite.get("agent-a"), [100, 200]);
    assert.deepEqual(afterWrite.get("agent-b"), [300]);
  });

  // 4b. Write failure fails closed: tool handler does not execute.
  await withEnv(
    {
      AEGISORA_RATE_LIMIT_MAX: "5",
      AEGISORA_RATE_LIMIT_WINDOW_MS: "60000",
    },
    async () => {
      let handlerRuns = 0;
      const failingStore = new MemoryRateLimitStore();
      failingStore.set = () => {
        throw new Error("ENOSPC: no space left on device");
      };
      const runtime = new AgentRuntime({ rateLimitStore: failingStore });
      runtime.createAgent("fail-closed-agent");
      runtime.registerTool({
        name: "counting-tool",
        description: "Counts invocations",
        execute: async () => {
          handlerRuns++;
          return "should-not-run";
        },
      });
      await assert.rejects(
        () =>
          runtime.executeRegisteredTool(
            "fail-closed-agent",
            "counting-tool",
            "ping",
          ),
        /ENOSPC/i,
      );
      assert.equal(handlerRuns, 0);
    },
  );

  // 5. Limits survive restart with FileRateLimitStore via checkAgentRateLimit.
  await withEnv(
    {
      AEGISORA_RATE_LIMIT_MAX: "2",
      AEGISORA_RATE_LIMIT_WINDOW_MS: "60000",
    },
    () => {
      withTempDir((dir) => {
        const filePath = join(dir, "restart.jsonl");
        const baseNow = 1_700_000_000_000;

        // First process / gate instance consumes the full allowance.
        const gate1 = {};
        const store1 = new FileRateLimitStore(filePath);
        configureAgentRateLimitStore(gate1, store1);

        assert.equal(checkAgentRateLimit(gate1, "agent-1", baseNow).allowed, true);
        assert.equal(
          checkAgentRateLimit(gate1, "agent-1", baseNow + 1_000).allowed,
          true,
        );
        const blockedBeforeRestart = checkAgentRateLimit(
          gate1,
          "agent-1",
          baseNow + 2_000,
        );
        assert.equal(blockedBeforeRestart.allowed, false);
        assert.equal(blockedBeforeRestart.limit, 2);

        // Simulated restart: fresh gate + fresh FileRateLimitStore on same file.
        const gate2 = {};
        const store2 = new FileRateLimitStore(filePath);
        configureAgentRateLimitStore(gate2, store2);

        const blockedAfterRestart = checkAgentRateLimit(
          gate2,
          "agent-1",
          baseNow + 3_000,
        );
        assert.equal(blockedAfterRestart.allowed, false);
        assert.equal(blockedAfterRestart.retryAfterMs, 57_000);

        // Another agent is unaffected.
        assert.equal(
          checkAgentRateLimit(gate2, "agent-2", baseNow + 3_000).allowed,
          true,
        );

        // Once the window expires, agent-1 is allowed again.
        assert.equal(
          checkAgentRateLimit(gate2, "agent-1", baseNow + 60_001).allowed,
          true,
        );
      });
    },
  );

  // 6. Compaction rewrites the file down to live keys only.
  withTempDir((dir) => {
    const filePath = join(dir, "compact.jsonl");
    const store = new FileRateLimitStore(filePath);
    for (let i = 0; i < 10; i++) {
      store.set("agent-a", [i]);
    }
    store.set("agent-temp", [1]);
    store.delete("agent-temp");
    assert.equal(lineCount(filePath), 12);

    store.compact();
    assert.equal(lineCount(filePath), 1);

    const reloaded = new FileRateLimitStore(filePath);
    assert.deepEqual(reloaded.get("agent-a"), [9]);
    assert.equal(reloaded.get("agent-temp"), undefined);
  });

  // 7. End-to-end restart persistence through AgentRuntime / EnforcementGate.
  await withEnv(
    {
      AEGISORA_RATE_LIMIT_MAX: "2",
      AEGISORA_RATE_LIMIT_WINDOW_MS: "60000",
    },
    async () => {
      await withTempDir(async (dir) => {
        const filePath = join(dir, "runtime-rate-limit.jsonl");

        const runtime1 = new AgentRuntime({
          rateLimitStore: new FileRateLimitStore(filePath),
        });
        runtime1.createAgent("persisted-agent");
        await runtime1.executeRegisteredTool("persisted-agent", "echo", "first");
        await runtime1.executeRegisteredTool("persisted-agent", "echo", "second");

        // Fresh AgentRuntime simulates process restart on the same store file.
        const runtime2 = new AgentRuntime({
          rateLimitStore: new FileRateLimitStore(filePath),
        });
        runtime2.createAgent("persisted-agent");
        await assert.rejects(
          () => runtime2.executeRegisteredTool("persisted-agent", "echo", "third"),
          /Rate limit exceeded/i,
        );

        // Gates without a shared store stay isolated.
        const isolatedRuntime = new AgentRuntime();
        isolatedRuntime.createAgent("persisted-agent");
        await isolatedRuntime.executeRegisteredTool(
          "persisted-agent",
          "echo",
          "allowed-on-isolated",
        );

        // Direct EnforcementGate constructor accepts optional RateLimitStore.
        const memStore = new MemoryRateLimitStore();
        const gate = new EnforcementGate(
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          memStore,
        );
        const first = checkAgentRateLimit(gate, "direct-agent");
        assert.equal(first.allowed, true);
        assert.equal(memStore.size, 1);

        // AgentRuntime shares the configured rateLimitStore across both its
        // tool gate and providerGateway gate (same per-agent window).
        const sharedStore = new MemoryRateLimitStore();
        const sharedRuntime = new AgentRuntime({ rateLimitStore: sharedStore });
        sharedRuntime.createAgent("shared-window-agent");
        await sharedRuntime.executeRegisteredTool(
          "shared-window-agent",
          "echo",
          "first",
        );
        await sharedRuntime.executeRegisteredTool(
          "shared-window-agent",
          "echo",
          "second",
        );
        const gateway = sharedRuntime.getProviderGateway();
        const gatewayGate = (
          gateway as unknown as { enforcement: object }
        ).enforcement;
        const blockedOnGateway = checkAgentRateLimit(
          gatewayGate,
          "shared-window-agent",
        );
        assert.equal(blockedOnGateway.allowed, false);
        assert.equal(blockedOnGateway.limit, 2);
      });
    },
  );

  console.log("file-rate-limit-store.test.ts passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
