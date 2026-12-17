import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStore, MemoryStore } from "@aegisora/storage";
import { PluginLoader, PluginRegistry } from "@aegisora/plugins";
import { Aegisora } from "../../sdk/src/aegisora";

async function runFileStoreTests() {
  const dir = mkdtempSync(join(tmpdir(), "aegisora-filestore-"));
  try {
    const filePath = join(dir, "records.json");
    const store = new FileStore(filePath);

    await store.save({ id: "seed", createdAt: new Date() });

    const ops: Array<Promise<unknown>> = [];
    for (let i = 0; i < 20; i++) {
      ops.push(store.save({ id: `rec-${i}`, createdAt: new Date() }));
      ops.push(
        store.list().then((items) => {
          assert.ok(items.length >= 1, "list() must never see a truncated empty file");
        }),
      );
      ops.push(
        store.find({ id: "seed" }).then((found) => {
          assert.equal(found?.id, "seed");
        }),
      );
    }

    await Promise.all(ops);

    const remainingFiles = readdirSync(dir);
    assert.deepEqual(remainingFiles, ["records.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runMemoryStoreTests() {
  const store = new MemoryStore();
  await store.save({ id: "m1", createdAt: new Date() });

  const listed = await store.list();
  listed.pop();

  const listedAgain = await store.list();
  assert.equal(listedAgain.length, 1);
  assert.equal(listedAgain[0].id, "m1");
}

async function runPluginLoaderTests() {
  const registry = new PluginRegistry();
  const loader = new PluginLoader(registry);

  let releaseInit!: () => void;
  let seenDuringInit: unknown = "unset";
  let destroyCalled = false;

  const loading = loader.load({
    name: "slow-plugin",
    version: "1.0.0",
    type: "SECURITY",
    initialize: async () => {
      seenDuringInit = registry.get("slow-plugin");
      await new Promise<void>((resolve) => {
        releaseInit = resolve;
      });
    },
    destroy: async () => {
      destroyCalled = true;
    },
  });

  await Promise.resolve();
  assert.equal(seenDuringInit, undefined);
  assert.equal(registry.get("slow-plugin"), undefined);

  await assert.rejects(
    () =>
      loader.load({
        name: "slow-plugin",
        version: "1.0.0",
        type: "SECURITY",
      }),
    /Plugin already loading/,
  );

  releaseInit();
  await loading;
  assert.ok(registry.get("slow-plugin"));

  await assert.rejects(
    () =>
      loader.load({
        name: "failing-plugin",
        version: "1.0.0",
        type: "SECURITY",
        initialize: async () => {
          throw new Error("init boom");
        },
        destroy: async () => {
          destroyCalled = true;
        },
      }),
    /Failed to initialize plugin failing-plugin: init boom/,
  );

  assert.equal(registry.get("failing-plugin"), undefined);
  assert.equal(destroyCalled, false);
}

async function runSdkProtectTests() {
  const circularAgent = Aegisora.protect({
    run: async () => {
      const obj: Record<string, unknown> = { ok: true };
      obj.self = obj;
      return obj;
    },
  });

  const res1 = await circularAgent.run({ input: "test" });
  assert.equal(res1.output, "[object Object]");

  const bigIntAgent = Aegisora.protect({
    run: async () => ({ count: BigInt(42) }),
  });

  const res2 = await bigIntAgent.run({ input: "test" });
  assert.equal(res2.output, "[object Object]");
}

async function main() {
  await runFileStoreTests();
  await runMemoryStoreTests();
  await runPluginLoaderTests();
  await runSdkProtectTests();
  console.log("storage-plugins-sdk-regressions.test.ts passed");
}

main();
