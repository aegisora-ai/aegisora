import type { AegisoraPlugin } from "../types/plugin";
import { PluginRegistry } from "../registry/plugin-registry";

export class PluginLoader {
  private readonly pending = new Set<string>();

  constructor(private readonly registry: PluginRegistry) {}

  async load(plugin: AegisoraPlugin): Promise<void> {
    const snapshot = this.registry.snapshot(plugin);

    if (this.pending.has(snapshot.name)) {
      throw new Error(`Plugin already loading: ${snapshot.name}`);
    }

    const context = this.registry.createContext(snapshot);
    this.pending.add(snapshot.name);

    try {
      await snapshot.initialize?.(context);
      this.registry.register(snapshot, context);
    } catch (error) {
      throw new Error(
        `Failed to initialize plugin ${snapshot.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.registry.revokeContext(context);
      this.pending.delete(snapshot.name);
    }
  }

  async unload(name: string): Promise<boolean> {
    return this.registry.unregister(name);
  }
}
