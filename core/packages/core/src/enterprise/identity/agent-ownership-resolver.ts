export type AgentOwnershipStatus =
  | "active"
  | "disabled";

export interface AgentOwnershipRecord {
  readonly agentId: string;
  readonly workspaceId: string;
  readonly status: AgentOwnershipStatus;
}

/**
 * Resolves canonical ownership from a trusted store.
 *
 * Production implementations should scope the lookup by
 * BOTH agentId and workspaceId.
 */
export interface AgentOwnershipResolver {
  findOwnership(
    agentId: string,
    workspaceId: string,
  ): Promise<AgentOwnershipRecord | null>;
}