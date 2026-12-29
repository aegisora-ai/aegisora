import { AgentRuntime } from "@aegisora/runtime";
import type { ProviderName } from "@aegisora/runtime";

export interface SDKAgentConfig {
  name: string;
  provider?: ProviderName;
  model?: string;
}

export class SDKAgent {
  private runtime: AgentRuntime;

  private name: string;

  constructor(runtime: AgentRuntime, config: SDKAgentConfig) {
    this.runtime = runtime;

    this.name = config.name;

    const options =
      config.provider !== undefined || config.model !== undefined
        ? {
            ...(config.provider !== undefined ? { provider: config.provider } : {}),
            ...(config.model !== undefined ? { model: config.model } : {}),
          }
        : undefined;

    this.runtime.createAgent(this.name, options);
  }

  /**
   * approvalId resumes a specific pending approval (see
   * client.approvals). Only the tool call it was granted for consumes
   * it; it is ignored for every other tool call in this run.
   */
  async run(goal: string, approvalId?: string) {
    return this.runtime.runAgent(this.name, goal, approvalId);
  }
}
