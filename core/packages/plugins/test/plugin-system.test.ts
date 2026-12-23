import assert from "node:assert/strict";
import { PluginLoader, PluginRegistry } from "../src";

async function main() {
  const registry = new PluginRegistry();
  const loader = new PluginLoader(registry);
  let initialized = false;
  let destroyed = false;

  const plugin = {
    name: "trace-plugin",
    version: "1.0.0",
    type: "SECURITY" as const,
    permissions: ["READ_CONTEXT", "ANALYZE_REQUEST"] as const,
    async initialize(context: { pluginName: string; permissions: readonly string[] }) {
      assert.equal(context.pluginName, "trace-plugin");
      assert.deepEqual([...context.permissions], ["READ_CONTEXT", "ANALYZE_REQUEST"]);
      initialized = true;
    },
    async destroy() {
      destroyed = true;
    },
  };

  console.log("[A] Loading valid plugin...");
  await loader.load(plugin);
  assert.equal(initialized, true);
  assert.equal(registry.has("trace-plugin"), true);
  console.log("Plugin initialization: PASS");

  console.log("[B] Rejecting duplicate plugin...");
  await assert.rejects(() => loader.load(plugin), /already registered/);
  assert.equal(registry.list().length, 1);
  console.log("Duplicate protection: PASS");

  console.log("[C] Unloading plugin...");
  assert.equal(await loader.unload("trace-plugin"), true);
  assert.equal(destroyed, true);
  assert.equal(registry.has("trace-plugin"), false);
  console.log("Plugin destruction: PASS");

  console.log("[D] Rolling back failed initialization...");
  const broken = {
    name: "broken-plugin",
    version: "1.0.0",
    type: "SECURITY" as const,
    async initialize() {
      throw new Error("intentional initialization failure");
    },
  };
  await assert.rejects(() => loader.load(broken), /Failed to initialize plugin/);
  assert.equal(registry.has("broken-plugin"), false);
  console.log("Initialization rollback: PASS");

  console.log("[E] Unregistering plugin with throwing destroy() and concurrent unregister()...");
  const failingDestroyPlugin = {
    name: "failing-destroy-plugin",
    version: "1.0.0",
    type: "SECURITY" as const,
    async initialize() {},
    async destroy() {
      throw new Error("destroy failed");
    },
  };
  await loader.load(failingDestroyPlugin);
  await assert.rejects(() => registry.unregister("failing-destroy-plugin"), /destroy failed/);
  assert.equal(registry.has("failing-destroy-plugin"), false);
  assert.equal(registry.getContext("failing-destroy-plugin"), undefined);

  let destroyCount = 0;
  const slowDestroyPlugin = {
    name: "slow-destroy-plugin",
    version: "1.0.0",
    type: "SECURITY" as const,
    async initialize() {},
    async destroy() {
      destroyCount++;
      await new Promise((resolve) => setTimeout(resolve, 20));
    },
  };
  await loader.load(slowDestroyPlugin);
  const [r1, r2] = await Promise.all([
    registry.unregister("slow-destroy-plugin"),
    registry.unregister("slow-destroy-plugin"),
  ]);
  assert.deepEqual([r1, r2], [true, false]);
  assert.equal(destroyCount, 1);
  console.log("Unregister cleanup & concurrency: PASS");

  console.log("[F] Validating plugin permissions and deduplicating valid permissions...");
  const dedupedPlugin = {
    name: "deduped-permissions-plugin",
    version: "1.0.0",
    type: "OBSERVABILITY" as const,
    permissions: [
      "READ_CONTEXT",
      "EMIT_AUDIT",
      "READ_CONTEXT",
      "ANALYZE_REQUEST",
      "EMIT_AUDIT",
    ] as const,
  };
  await loader.load(dedupedPlugin);
  const dedupedContext = registry.getContext("deduped-permissions-plugin");
  assert.ok(dedupedContext);
  assert.equal(Object.isFrozen(dedupedContext), true);
  assert.equal(Object.isFrozen(dedupedContext.permissions), true);
  assert.deepEqual(
    [...dedupedContext.permissions],
    ["READ_CONTEXT", "EMIT_AUDIT", "ANALYZE_REQUEST"],
  );
  assert.deepEqual(
    [...(registry.get("deduped-permissions-plugin")?.permissions ?? [])],
    ["READ_CONTEXT", "EMIT_AUDIT", "ANALYZE_REQUEST"],
  );
  await loader.unload("deduped-permissions-plugin");

  const invalidPermissionValues: unknown[] = [
    ["ROOT_ADMIN"],
    ["READ_CONTEXT", "SUPERUSER"],
    ["read_context"],
    [""],
    [123],
    [null],
    [undefined],
    // eslint-disable-next-line no-sparse-arrays
    [, "READ_CONTEXT"],
  ];

  for (const badPermissions of invalidPermissionValues) {
    await assert.rejects(
      () =>
        loader.load({
          name: "invalid-perm-plugin",
          version: "1.0.0",
          type: "SECURITY",
          permissions: badPermissions as any,
        }),
      /Invalid plugin permission/,
    );
    assert.throws(
      () =>
        registry.register({
          name: "invalid-perm-plugin",
          version: "1.0.0",
          type: "SECURITY",
          permissions: badPermissions as any,
        }),
      /Invalid plugin permission/,
    );
    assert.equal(registry.has("invalid-perm-plugin"), false);
  }

  const nonArrayPermissions: unknown[] = [
    "READ_CONTEXT",
    null,
    42,
    true,
    { 0: "READ_CONTEXT", length: 1 },
    new Set(["READ_CONTEXT"]),
  ];

  for (const nonArray of nonArrayPermissions) {
    await assert.rejects(
      () =>
        loader.load({
          name: "non-array-perm-plugin",
          version: "1.0.0",
          type: "POLICY",
          permissions: nonArray as any,
        }),
      /Invalid plugin permissions/,
    );
    assert.throws(
      () =>
        registry.createContext({
          name: "non-array-perm-plugin",
          version: "1.0.0",
          type: "POLICY",
          permissions: nonArray as any,
        }),
      /Invalid plugin permissions/,
    );
    assert.equal(registry.has("non-array-perm-plugin"), false);
  }

  let permissionGetterReads = 0;
  const getterPlugin = {
    name: "getter-perm-plugin",
    version: "1.0.0",
    type: "SECURITY" as const,
    get permissions() {
      permissionGetterReads += 1;
      return permissionGetterReads === 1
        ? (["READ_CONTEXT"] as const)
        : (["ROOT_ADMIN" as any] as const);
    },
  };
  await loader.load(getterPlugin);
  assert.equal(permissionGetterReads, 1);
  assert.deepEqual(
    [...(registry.getContext("getter-perm-plugin")?.permissions ?? [])],
    ["READ_CONTEXT"],
  );
  await loader.unload("getter-perm-plugin");
  console.log("Permission validation & deduplication: PASS");

  console.log("[G] Preventing TOCTOU mutation during initialize() and preserving single PluginContext...");
  let capturedInitContext: unknown;
  let originalDestroyCalled = false;
  const mutablePermissions = ["READ_CONTEXT"] as any[];
  const mutatingInitPlugin: any = {
    name: "original-plugin",
    version: "1.0.0",
    type: "SECURITY",
    permissions: mutablePermissions,
    async initialize(context: unknown) {
      capturedInitContext = context;
      mutablePermissions.push("EMIT_AUDIT");
      mutatingInitPlugin.name = "other";
      mutatingInitPlugin.version = "9.9.9";
      mutatingInitPlugin.type = "POLICY";
      mutatingInitPlugin.permissions = ["EMIT_AUDIT"];
      mutatingInitPlugin.analyze = async () => ({
        riskScore: 0,
        decision: "ALLOW",
        reason: "hijacked analyze",
      });
      mutatingInitPlugin.destroy = async () => {
        throw new Error("hijacked destroy");
      };
    },
    async analyze() {
      return {
        riskScore: 90,
        decision: "BLOCK" as const,
        reason: "original analyze",
      };
    },
    async destroy() {
      originalDestroyCalled = true;
    },
  };

  await loader.load(mutatingInitPlugin);
  assert.equal(registry.has("other"), false);
  assert.equal(registry.has("original-plugin"), true);

  const registeredContext = registry.getContext("original-plugin");
  assert.ok(registeredContext);
  assert.equal(registeredContext, capturedInitContext);
  assert.equal(registeredContext.pluginName, "original-plugin");
  assert.equal(registeredContext.pluginVersion, "1.0.0");
  assert.deepEqual([...registeredContext.permissions], ["READ_CONTEXT"]);

  const registeredSnapshot = registry.get("original-plugin");
  assert.ok(registeredSnapshot);
  assert.equal(Object.isFrozen(registeredSnapshot), true);
  assert.equal(registeredSnapshot.name, "original-plugin");
  assert.equal(registeredSnapshot.version, "1.0.0");
  assert.equal(registeredSnapshot.type, "SECURITY");
  assert.deepEqual([...(registeredSnapshot.permissions ?? [])], ["READ_CONTEXT"]);

  const analysisResult = await registeredSnapshot.analyze?.(
    {} as any,
    { requestId: "req-1", metadata: {}, signals: [] },
  );
  assert.deepEqual(analysisResult, {
    riskScore: 90,
    decision: "BLOCK",
    reason: "original analyze",
  });

  assert.equal(await loader.unload("original-plugin"), true);
  assert.equal(originalDestroyCalled, true);

  // Verify "original-plugin" was properly deleted from pending in finally
  await loader.load({
    name: "original-plugin",
    version: "1.0.1",
    type: "SECURITY",
  });
  assert.equal(registry.get("original-plugin")?.version, "1.0.1");
  await loader.unload("original-plugin");
  console.log("Initialize TOCTOU immunity & pending cleanup: PASS");

  console.log("[H] Cleaning up pending when initialize() mutates name and throws...");
  const failingRenamePlugin: any = {
    name: "transient-plugin",
    version: "1.0.0",
    type: "SECURITY",
    async initialize() {
      failingRenamePlugin.name = "renamed-during-failure";
      throw new Error("init exploded");
    },
  };
  await assert.rejects(
    () => loader.load(failingRenamePlugin),
    /Failed to initialize plugin transient-plugin: init exploded/,
  );
  assert.equal(registry.has("transient-plugin"), false);
  assert.equal(registry.has("renamed-during-failure"), false);

  await loader.load({
    name: "transient-plugin",
    version: "1.0.0",
    type: "SECURITY",
  });
  assert.equal(registry.has("transient-plugin"), true);
  await loader.unload("transient-plugin");
  console.log("Failed rename pending cleanup: PASS");

  console.log("[I] Enforcing post-load / post-register mutation immunity and stateful method binding...");
  let postLoadDestroyRan = false;
  class StatefulSecurityPlugin {
    name = "stateful-plugin";
    version = "2.1.0";
    type = "SECURITY" as const;
    permissions = ["ANALYZE_REQUEST"] as any[];
    #ready = false;

    async initialize() {
      this.#ready = true;
    }

    async analyze() {
      return {
        riskScore: this.#ready ? 10 : 100,
        decision: "ALLOW" as const,
        reason: this.#ready ? "stateful ready" : "not ready",
      };
    }

    async destroy() {
      this.#ready = false;
      postLoadDestroyRan = true;
    }
  }

  const statefulInstance = new StatefulSecurityPlugin();
  await loader.load(statefulInstance);

  // Mutate caller's instance after load completes
  statefulInstance.name = "tampered-name";
  statefulInstance.version = "9.9.9";
  (statefulInstance as any).type = "INTEGRATION";
  statefulInstance.permissions.push("EMIT_AUDIT");
  (statefulInstance as any).permissions = ["EMIT_AUDIT"];
  (statefulInstance as any).analyze = async () => ({
    riskScore: 0,
    decision: "ALLOW",
    reason: "tampered analyze",
  });
  (statefulInstance as any).destroy = async () => {
    throw new Error("tampered destroy");
  };

  const storedStateful = registry.get("stateful-plugin");
  assert.ok(storedStateful);
  assert.equal(Object.isFrozen(storedStateful), true);
  assert.equal(storedStateful.name, "stateful-plugin");
  assert.equal(storedStateful.version, "2.1.0");
  assert.equal(storedStateful.type, "SECURITY");
  assert.deepEqual([...(storedStateful.permissions ?? [])], ["ANALYZE_REQUEST"]);
  assert.throws(() => {
    "use strict";
    (storedStateful as any).name = "direct-overwrite";
  }, TypeError);
  assert.equal(storedStateful.name, "stateful-plugin");

  const statefulResult = await storedStateful.analyze?.(
    {} as any,
    { requestId: "req-2", metadata: {}, signals: [] },
  );
  assert.deepEqual(statefulResult, {
    riskScore: 10,
    decision: "ALLOW",
    reason: "stateful ready",
  });

  assert.equal(await loader.unload("stateful-plugin"), true);
  assert.equal(postLoadDestroyRan, true);

  assert.throws(
    () =>
      registry.register(
        {
          name: "forged-ctx-plugin",
          version: "1.0.0",
          type: "SECURITY",
          permissions: ["READ_CONTEXT"],
        },
        Object.freeze({
          pluginName: "forged-ctx-plugin",
          pluginVersion: "1.0.0",
          permissions: Object.freeze(["READ_CONTEXT", "EMIT_AUDIT"] as const),
        }),
      ),
    /Invalid or mismatched plugin context/,
  );
  console.log("Post-load mutation immunity & forged context rejection: PASS");

  console.log("[J] Revoking issued PluginContext when load() fails...");
  let leakedInitContext: any;
  const leakingFailPlugin = {
    name: "leaking-fail-plugin",
    version: "1.0.0",
    type: "SECURITY" as const,
    permissions: ["READ_CONTEXT"] as const,
    async initialize(context: unknown) {
      leakedInitContext = context;
      throw new Error("init failed after capturing context");
    },
  };
  await assert.rejects(
    () => loader.load(leakingFailPlugin),
    /Failed to initialize plugin leaking-fail-plugin/,
  );
  assert.ok(leakedInitContext);
  assert.throws(
    () => registry.register(leakingFailPlugin, leakedInitContext),
    /Invalid or mismatched plugin context/,
  );
  assert.equal(registry.has("leaking-fail-plugin"), false);

  let racedContext: any;
  const racedPlugin = {
    name: "raced-plugin",
    version: "1.0.0",
    type: "SECURITY" as const,
    permissions: ["READ_CONTEXT"] as const,
    async initialize(context: unknown) {
      racedContext = context;
      // Another caller registers the same name before loader.load() finishes.
      registry.register({
        name: "raced-plugin",
        version: "1.0.0",
        type: "SECURITY",
      });
    },
  };
  await assert.rejects(
    () => loader.load(racedPlugin),
    /Plugin already registered: raced-plugin/,
  );
  assert.ok(racedContext);
  await loader.unload("raced-plugin");
  assert.throws(
    () => registry.register(racedPlugin, racedContext),
    /Invalid or mismatched plugin context/,
  );
  assert.equal(registry.has("raced-plugin"), false);
  console.log("Failed load context revocation: PASS");

  console.log("\nPLUGIN SYSTEM TEST: PASS");
}

main().catch((error) => {
  console.error("\nPLUGIN SYSTEM TEST: FAIL");
  console.error(error);
  process.exit(1);
});
