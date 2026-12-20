import {
  PermissionRequest,
  PermissionResult,
} from "./permission";

import {
  ToolRegistry,
} from "../tools";

import type { AgentRegistry } from "../agents";

/*
 * ------------------------------------------------------------
 * AEGISORA ZERO-TRUST CAPABILITY POLICY
 * ------------------------------------------------------------
 *
 * Tools and providers are separate capability classes.
 *
 * Tool:
 *   tool.execute
 *
 * Provider:
 *   provider.generate
 *
 * Unknown capabilities remain DENY by default.
 */

const RESTRICTED_TOOLS = new Set([
  "shell",
  "exec",
  "powershell",
  "cmd",
  "terminal",
  "process.spawn",
]);

const KNOWN_TOOLS = new Set([
  "echo",
]);

const KNOWN_PROVIDERS = new Set([
  "openai",
  "anthropic",
  "gemini",
  "groq",
  "litellm",
]);

const PROVIDER_ACTION = "provider.generate";
const TOOL_ACTION = "tool.execute";
const AGENT_ACTION = "agent.run";
const COLLABORATION_ACTION = "collaboration.execute";

function extractAgent(tool: string): string | undefined {
  const prefix = "agent:";
  if (tool.slice(0, prefix.length).toLowerCase() !== prefix) {
    return undefined;
  }

  const agentId = tool.slice(prefix.length).trim();

  return agentId.length > 0
    ? agentId
    : undefined;
}

function extractProvider(tool: string): string | undefined {

  const prefix = "provider:";

  if (!tool.startsWith(prefix)) {
    return undefined;
  }

  const provider = tool.slice(prefix.length).trim();

  return provider.length > 0
    ? provider
    : undefined;
}

export class PermissionEngine {

  private toolRegistry?: ToolRegistry;
  private readonly agentRegistry?: AgentRegistry;

  /**
   * Runtime capability authority.
   *
   * When supplied, the registry is the canonical source of truth
   * for registered runtime tools.
   *
   * The optional form preserves backward compatibility for callers
   * that construct PermissionEngine directly outside a Runtime.
   */
  constructor(
    toolRegistry?: ToolRegistry,
    agentRegistry?: AgentRegistry,
  ) {
    this.toolRegistry = toolRegistry;
    this.agentRegistry = agentRegistry;
  }


  public setToolRegistry(
    toolRegistry: ToolRegistry,
  ): void {
    this.toolRegistry = toolRegistry;
  }

  check(
    request: PermissionRequest,
  ): PermissionResult {
    const result = this.evaluateCapability(request);

    /*
     * ----------------------------------------------------------
     * Explicit human-review boundary
     * ----------------------------------------------------------
     * Only upgrade allowed capabilities to review so restricted
     * tools, unknown capabilities, and invalid actions fail closed.
     */
    if (
      result.action === "allow" &&
      request.metadata?.requiresReview === true
    ) {
      return {
        action: "review",
        reason:
          `Permission review required for tool: ${request.tool}`,
        confidence: 0.5,
      };
    }

    return result;
  }

  private evaluateCapability(
    request: PermissionRequest,
  ): PermissionResult {

    if (!request.agentId) {
      return {
        action: "deny",
        reason: "Missing agent identity",
        confidence: 1,
      };
    }

    const rawTool = String(
      request.tool ?? "",
    );

    const tool = rawTool.toLowerCase();

    const action = String(
      request.action ?? "",
    ).toLowerCase();

    /*
     * ----------------------------------------------------------
     * PROVIDER CAPABILITY
     * ----------------------------------------------------------
     */

    if (action === PROVIDER_ACTION) {

      const provider =
        extractProvider(tool);

      if (!provider) {
        return {
          action: "deny",
          reason:
            `Invalid provider capability: ${request.tool}`,
          confidence: 1,
        };
      }

      if (!KNOWN_PROVIDERS.has(provider)) {
        return {
          action: "deny",
          reason:
            `Access denied for unknown provider: ${provider}`,
          confidence: 1,
        };
      }

      return {
        action: "allow",
        reason:
          `Provider capability granted: ${provider}`,
        confidence: 0.99,
      };
    }

    /*
     * ----------------------------------------------------------
     * AGENT CAPABILITY
     * ----------------------------------------------------------
     */

    if (action === AGENT_ACTION) {
      const agentId = extractAgent(rawTool);

      if (!agentId) {
        return {
          action: "deny",
          reason: `Invalid agent capability: ${request.tool}`,
          confidence: 1,
        };
      }

      const registered =
        this.agentRegistry?.getById(agentId);

      if (!registered) {
        return {
          action: "deny",
          reason:
            `Access denied for unregistered agent: ${agentId}`,
          confidence: 1,
        };
      }

      return {
        action: "allow",
        reason:
          `Agent capability granted: ${agentId}`,
        confidence: 0.99,
      };
    }

    /*
     * ----------------------------------------------------------
     * TOOL CAPABILITY
     * ----------------------------------------------------------
     */

    /*
     * ----------------------------------------------------------
     * COLLABORATION CAPABILITY
     * ----------------------------------------------------------
     */

    if (action === COLLABORATION_ACTION) {

      if (!tool.startsWith("collaboration:")) {
        return {
          action: "deny",
          reason:
            `Invalid collaboration capability: ${request.tool}`,
          confidence: 1,
        };
      }

      return {
        action: "allow",
        reason:
          `Collaboration capability granted: ${tool}`,
        confidence: 0.99,
      };
    }
    if (action === TOOL_ACTION) {

      if (RESTRICTED_TOOLS.has(tool)) {
        return {
          action: "deny",
          reason:
            `Access denied for restricted tool: ${tool}`,
          confidence: 1,
        };
      }

      /*
       * ----------------------------------------------------------
       * Canonical runtime capability authority
       * ----------------------------------------------------------
       *
       * A runtime-created PermissionEngine MUST consult the
       * Runtime ToolRegistry rather than a duplicated static list.
       *
       * This prevents the following split-brain state:
       *
       *   ToolRegistry -> tool exists
       *   PermissionEngine -> tool unknown
       *
       * The optional fallback preserves compatibility for standalone
       * PermissionEngine consumers outside AgentRuntime.
       */
      const toolRegistered = this.toolRegistry
        ? this.toolRegistry.has(rawTool)
        : KNOWN_TOOLS.has(tool);
      const displayTool = this.toolRegistry ? rawTool : tool;

      if (!toolRegistered) {
        return {
          action: "deny",
          reason:
            `Access denied for unknown tool: ${displayTool}`,
          confidence: 1,
        };
      }

      return {
        action: "allow",
        reason:
          `Tool capability granted: ${displayTool}`,
        confidence: 0.99,
      };
    }

    /*
     * ----------------------------------------------------------
     * ZERO-TRUST DEFAULT
     * ----------------------------------------------------------
     */

    return {
      action: "deny",
      reason:
        `Access denied for unsupported permission action: ${request.action}`,
      confidence: 1,
    };
  }
}
