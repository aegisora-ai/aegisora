import {
  AgentRegistry,
  type RegisteredAgent,
} from "../agents";

import {
  AgentMessage,
  MessageHandler,
} from "./message";

interface SubscribedHandlerBucket {
  readonly registration: RegisteredAgent;
  readonly handlers: MessageHandler[];
}

export class MessageBus {

  private handlers:
    Map<string, SubscribedHandlerBucket>;

  constructor(
    private readonly registry: AgentRegistry,
  ) {
    this.handlers = new Map();
  }

  private cloneContent(content: unknown): unknown {
    try {
      return structuredClone(content);
    } catch {
      throw new Error(
        "Agent message content must be structured-cloneable.",
      );
    }
  }

  /**
   * Subscribe agent.
   *
   * Communication identity MUST originate
   * from the canonical Runtime AgentRegistry.
   */
  subscribe(
    agentId: string,
    handler: MessageHandler,
  ): void {
    if (typeof handler !== "function") {
      throw new Error(
        "Message handler must be a function.",
      );
    }

    const registered =
      this.registry.getById(agentId);

    if (!registered) {
      throw new Error(
        `Cannot subscribe unregistered agent: ${agentId}`,
      );
    }

    const existing =
      this.handlers.get(agentId);

    if (!existing || existing.registration !== registered) {
      this.handlers.set(agentId, {
        registration: registered,
        handlers: [handler],
      });
      return;
    }

    existing.handlers.push(handler);
  }

  /**
   * Unsubscribe one handler (or all handlers when omitted) for an agent.
   */
  unsubscribe(
    agentId: string,
    handler?: MessageHandler,
  ): boolean {
    const existing = this.handlers.get(agentId);
    if (!existing) {
      return false;
    }

    if (!handler) {
      return this.handlers.delete(agentId);
    }

    const idx = existing.handlers.indexOf(handler);
    if (idx === -1) {
      return false;
    }

    existing.handlers.splice(idx, 1);
    if (existing.handlers.length === 0) {
      this.handlers.delete(agentId);
    }
    return true;
  }

  /**
   * Send message.
   *
   * Both sender and recipient MUST be
   * canonical registered runtime identities.
   *
   * A failing handler does not stop delivery to the others.
   * After delivery, one failure is rethrown unchanged and
   * several are thrown as an AggregateError.
   */
  async send(
    message: AgentMessage,
  ): Promise<void> {
    if (!message || typeof message !== "object") {
      throw new Error(
        "Invalid agent message.",
      );
    }

    if (typeof message.id !== "string" || !message.id.trim()) {
      throw new Error(
        "Agent message requires a non-empty id.",
      );
    }

    const sender =
      this.registry.getById(message.from);

    if (!sender) {
      throw new Error(
        `Unknown or unregistered sender identity: ${message.from}`,
      );
    }

    const recipient =
      this.registry.getById(message.to);

    if (!recipient) {
      throw new Error(
        `Unknown or unregistered recipient identity: ${message.to}`,
      );
    }

    const createdAtMs =
      message.createdAt instanceof Date &&
      !Number.isNaN(message.createdAt.getTime())
        ? message.createdAt.getTime()
        : Number.NaN;

    if (Number.isNaN(createdAtMs)) {
      throw new Error(
        "Agent message requires a valid createdAt Date.",
      );
    }

    const contentSnapshot =
      this.cloneContent(message.content);

    const bucket =
      this.handlers.get(message.to);

    if (!bucket) {
      return;
    }

    if (bucket.registration !== recipient) {
      this.handlers.delete(message.to);
      return;
    }

    const snapshotHandlers =
      [...bucket.handlers];

    const failures: unknown[] = [];

    for (const handler of snapshotHandlers) {
      if (this.registry.getById(message.to) !== recipient) {
        if (this.handlers.get(message.to)?.registration === recipient) {
          this.handlers.delete(message.to);
        }
        break;
      }

      const isolatedMessage: AgentMessage = {
        id: message.id,
        from: message.from,
        to: message.to,
        content: this.cloneContent(contentSnapshot),
        createdAt: new Date(createdAtMs),
      };

      try {
        await handler(isolatedMessage);
      } catch (error) {
        failures.push(error);
      }
    }

    if (failures.length === 1) {
      throw failures[0];
    }

    if (failures.length > 1) {
      throw new AggregateError(
        failures,
        `${failures.length} message handlers failed.`,
      );
    }
  }

  /**
   * Connected / subscribed agents.
   */
  agents(): string[] {
    const active: string[] = [];

    for (const [agentId, bucket] of this.handlers.entries()) {
      const current = this.registry.getById(agentId);
      if (
        !current ||
        current !== bucket.registration ||
        bucket.handlers.length === 0
      ) {
        this.handlers.delete(agentId);
        continue;
      }
      active.push(agentId);
    }

    return active;
  }
}

export type {
  MessageHandler,
} from "./message";
