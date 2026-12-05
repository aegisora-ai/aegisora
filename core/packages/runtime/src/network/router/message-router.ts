import {
  RoutedMessage
} from "./routed-message";

import {
  AgentNetwork
} from "../agent-network";

export class MessageRouter {

  constructor(
    private readonly network: AgentNetwork
  ) {}

  private requireOnlineAgent(agentId: string) {
    const agent = this.network.get(agentId);

    if (agent.status === "offline") {
      throw new Error(
        `Agent offline: ${agentId}`
      );
    }

    return agent;
  }

  route(
    message: RoutedMessage
  ) {
    this.requireOnlineAgent(message.from);
    const target = this.requireOnlineAgent(message.to);

    return {
      delivered: true,
      agent: target.agentId,
      messageId: message.id
    };
  }

  broadcast(
    message: RoutedMessage
  ) {
    this.requireOnlineAgent(message.from);

    return this.network
      .list()
      .filter(agent => agent.status !== "offline")
      .map(agent => ({
        agent: agent.agentId,
        messageId: message.id
      }));
  }

}
