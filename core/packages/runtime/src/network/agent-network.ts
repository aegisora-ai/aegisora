import {
  AgentRegistry,
  type RegisteredAgent,
} from "../agents";

import {
  AgentNode,
} from "./agent-node";

interface BoundAgentNode {
  readonly registration: RegisteredAgent;
  readonly node: AgentNode;
}

const VALID_NODE_STATUSES = new Set<AgentNode["status"]>([
  "online",
  "busy",
  "offline",
]);

export class AgentNetwork {

  private nodes: Map<string, BoundAgentNode>;

  constructor(
    private readonly registry: AgentRegistry,
  ) {
    this.nodes = new Map();
  }

  private cloneNode(node: AgentNode): AgentNode {
    return {
      agentId: node.agentId,
      status: node.status,
      connectedAt: new Date(node.connectedAt.getTime()),
    };
  }

  private getActiveRecord(agentId: string): {
    registered: RegisteredAgent | undefined;
    record: BoundAgentNode | undefined;
  } {
    const registered =
      this.registry.getById(agentId);

    const existing =
      this.nodes.get(agentId);

    if (!registered) {
      if (existing) {
        this.nodes.delete(agentId);
      }
      return {
        registered: undefined,
        record: undefined,
      };
    }

    if (existing && existing.registration !== registered) {
      this.nodes.delete(agentId);
      return {
        registered,
        record: undefined,
      };
    }

    return {
      registered,
      record: existing,
    };
  }

  connect(agentId: string): AgentNode {

    const registered =
      this.registry.getById(agentId);

    if (!registered) {
      throw new Error(
        `Cannot connect unregistered agent: ${agentId}`,
      );
    }

    const node: AgentNode = {
      agentId: registered.id,
      status: "online",
      connectedAt: new Date(),
    };

    this.nodes.set(
      registered.id,
      {
        registration: registered,
        node,
      },
    );

    return this.cloneNode(node);
  }

  disconnect(agentId: string): boolean {
    return this.nodes.delete(agentId);
  }

  get(agentId: string): AgentNode {

    const { registered, record } =
      this.getActiveRecord(agentId);

    if (!registered) {
      throw new Error(
        `Unknown or unregistered agent: ${agentId}`,
      );
    }

    if (!record) {
      throw new Error(
        `Agent not connected: ${agentId}`,
      );
    }

    return this.cloneNode(record.node);
  }

  list(): AgentNode[] {
    const active: AgentNode[] = [];

    for (const [agentId, record] of this.nodes.entries()) {
      const current = this.registry.getById(agentId);
      if (!current || current !== record.registration) {
        this.nodes.delete(agentId);
        continue;
      }
      active.push(this.cloneNode(record.node));
    }

    return active;
  }

  setStatus(
    agentId: string,
    status:
      | "online"
      | "busy"
      | "offline",
  ): AgentNode {
    if (!VALID_NODE_STATUSES.has(status)) {
      throw new Error(
        `Invalid agent network status: ${String(status)}`,
      );
    }

    const { registered, record } =
      this.getActiveRecord(agentId);

    if (!registered) {
      throw new Error(
        `Unknown or unregistered agent: ${agentId}`,
      );
    }

    if (!record) {
      throw new Error(
        `Agent not connected: ${agentId}`,
      );
    }

    record.node.status = status;

    return this.cloneNode(record.node);
  }
}
