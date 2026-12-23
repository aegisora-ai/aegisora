import type {
  AegisoraPlugin,
  PluginContext,
  PluginPermission,
  PluginType,
} from "../types/plugin";

const VALID_PLUGIN_TYPES: ReadonlySet<PluginType> = new Set([
  "SECURITY",
  "POLICY",
  "INTEGRATION",
  "OBSERVABILITY",
]);

const VALID_PLUGIN_PERMISSIONS: ReadonlySet<PluginPermission> = new Set([
  "READ_CONTEXT",
  "ANALYZE_REQUEST",
  "EMIT_AUDIT",
]);

const SNAPSHOTTED_PLUGINS = new WeakSet<AegisoraPlugin>();

interface RawPluginFields {
  name: unknown;
  version: unknown;
  type: unknown;
  permissions: unknown;
  initialize: unknown;
  analyze: unknown;
  destroy: unknown;
}

export class PluginRegistry {
  private readonly plugins = new Map<string, AegisoraPlugin>();
  private readonly contexts = new Map<string, PluginContext>();
  private readonly issuedContexts = new WeakSet<PluginContext>();

  snapshot(plugin: AegisoraPlugin): AegisoraPlugin {
    if (SNAPSHOTTED_PLUGINS.has(plugin)) {
      return plugin;
    }

    if (!plugin || typeof plugin !== "object") {
      throw new Error("Plugin definition is required");
    }

    const {
      name,
      version,
      type,
      permissions: rawPermissions,
      initialize,
      analyze,
      destroy,
    } = plugin;

    const permissions = this.validate({
      name,
      version,
      type,
      permissions: rawPermissions,
      initialize,
      analyze,
      destroy,
    });

    const snapshot: AegisoraPlugin = Object.freeze({
      name: name as string,
      version: version as string,
      type: type as PluginType,
      ...(permissions !== undefined ? { permissions } : {}),
      ...(initialize !== undefined
        ? { initialize: initialize.bind(plugin) }
        : {}),
      ...(analyze !== undefined ? { analyze: analyze.bind(plugin) } : {}),
      ...(destroy !== undefined ? { destroy: destroy.bind(plugin) } : {}),
    });

    SNAPSHOTTED_PLUGINS.add(snapshot);
    return snapshot;
  }

  createContext(plugin: AegisoraPlugin): PluginContext {
    const snapshot = this.snapshot(plugin);

    if (this.plugins.has(snapshot.name)) {
      throw new Error(`Plugin already registered: ${snapshot.name}`);
    }

    const permissions =
      snapshot.permissions ?? Object.freeze([] as PluginPermission[]);
    const context: PluginContext = Object.freeze({
      pluginName: snapshot.name,
      pluginVersion: snapshot.version,
      permissions,
    });

    this.issuedContexts.add(context);
    return context;
  }

  revokeContext(context: PluginContext): void {
    this.issuedContexts.delete(context);
  }

  register(plugin: AegisoraPlugin, context?: PluginContext): PluginContext {
    const snapshot = this.snapshot(plugin);

    if (this.plugins.has(snapshot.name)) {
      throw new Error(`Plugin already registered: ${snapshot.name}`);
    }

    const resolvedContext =
      context !== undefined
        ? this.verifyContext(snapshot, context)
        : this.createContext(snapshot);

    this.issuedContexts.delete(resolvedContext);
    this.plugins.set(snapshot.name, snapshot);
    this.contexts.set(snapshot.name, resolvedContext);
    return resolvedContext;
  }

  get(name: string): AegisoraPlugin | undefined {
    return this.plugins.get(name);
  }

  getContext(name: string): PluginContext | undefined {
    return this.contexts.get(name);
  }

  list(): AegisoraPlugin[] {
    return [...this.plugins.values()];
  }

  has(name: string): boolean {
    return this.plugins.has(name);
  }

  async unregister(name: string): Promise<boolean> {
    const plugin = this.plugins.get(name);
    if (!plugin) return false;

    this.plugins.delete(name);
    this.contexts.delete(name);

    if (plugin.destroy) {
      await plugin.destroy();
    }

    return true;
  }

  private verifyContext(
    snapshot: AegisoraPlugin,
    context: PluginContext,
  ): PluginContext {
    const expectedPermissions = snapshot.permissions ?? [];
    if (
      !this.issuedContexts.has(context) ||
      !Object.isFrozen(context) ||
      !Array.isArray(context.permissions) ||
      !Object.isFrozen(context.permissions) ||
      context.pluginName !== snapshot.name ||
      context.pluginVersion !== snapshot.version ||
      context.permissions.length !== expectedPermissions.length ||
      context.permissions.some(
        (permission, index) => permission !== expectedPermissions[index],
      )
    ) {
      throw new Error(
        `Invalid or mismatched plugin context for: ${snapshot.name}`,
      );
    }

    return context;
  }

  private validate(
    plugin: RawPluginFields,
  ): readonly PluginPermission[] | undefined {
    if (typeof plugin.name !== "string" || !plugin.name.trim()) {
      throw new Error("Plugin name is required");
    }

    if (typeof plugin.version !== "string" || !plugin.version.trim()) {
      throw new Error(`Plugin version is required: ${plugin.name}`);
    }

    if (
      typeof plugin.type !== "string" ||
      !VALID_PLUGIN_TYPES.has(plugin.type as PluginType)
    ) {
      throw new Error(`Invalid plugin type: ${String(plugin.type)}`);
    }

    let permissions: readonly PluginPermission[] | undefined;
    if (plugin.permissions !== undefined) {
      if (!Array.isArray(plugin.permissions)) {
        throw new Error(
          `Invalid plugin permissions for ${plugin.name}: expected an array`,
        );
      }

      const deduped = new Set<PluginPermission>();
      for (let i = 0; i < plugin.permissions.length; i++) {
        if (!Object.prototype.hasOwnProperty.call(plugin.permissions, i)) {
          throw new Error("Invalid plugin permission: undefined");
        }

        const permission = plugin.permissions[i];
        if (
          typeof permission !== "string" ||
          !VALID_PLUGIN_PERMISSIONS.has(permission as PluginPermission)
        ) {
          throw new Error(`Invalid plugin permission: ${String(permission)}`);
        }

        deduped.add(permission as PluginPermission);
      }

      permissions = Object.freeze([...deduped]);
    }

    if (
      plugin.initialize !== undefined &&
      typeof plugin.initialize !== "function"
    ) {
      throw new Error(`Invalid plugin initialize handler: ${plugin.name}`);
    }

    if (plugin.analyze !== undefined && typeof plugin.analyze !== "function") {
      throw new Error(`Invalid plugin analyze handler: ${plugin.name}`);
    }

    if (plugin.destroy !== undefined && typeof plugin.destroy !== "function") {
      throw new Error(`Invalid plugin destroy handler: ${plugin.name}`);
    }

    return permissions;
  }
}
