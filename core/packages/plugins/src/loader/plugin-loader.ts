import type { AegisoraPlugin } from "../types/plugin";
import { PluginRegistry } from "../registry/plugin-registry";

export class PluginLoader {
  private readonly pending = new Set<string>();

  constructor(private readonly registry: PluginRegistry) {}

  async load(plugin: AegisoraPlugin): Promise<void> {
    if (this.pending.has(plugin.name)) {
      throw new Error(`Plugin already loading: ${plugin.name}`);
    }

    const context = this.registry.createContext(plugin);
    this.pending.add(plugin.name);

    try {
      await plugin.initialize?.(context);
      this.registry.register(plugin);
    } catch (error) {
      throw new Error(
        `Failed to initialize plugin ${plugin.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.pending.delete(plugin.name);
    }
  }

  async unload(name: string): Promise<boolean> {
    return this.registry.unregister(name);
  }
}
