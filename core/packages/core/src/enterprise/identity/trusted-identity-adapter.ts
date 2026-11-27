import type {
  AuthenticatedPrincipal,
  WorkspaceRole,
} from "../access";

import type {
  TenantAuthorizationResolver,
} from "../tenant/types";

import type {
  AccessTokenVerifier,
} from "./authenticated-identity";

import type {
  AgentOwnershipResolver,
} from "./agent-ownership-resolver";

export type TrustedIdentityFailureCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "NO_MEMBERSHIP"
  | "MEMBERSHIP_INACTIVE"
  | "FORBIDDEN"
  | "MEMBERSHIP_MISMATCH"
  | "AGENT_NOT_FOUND"
  | "AGENT_WORKSPACE_MISMATCH"
  | "AGENT_INACTIVE"
  | "INVALID_CLOCK"
  | "IDENTITY_EXPIRED";

export class TrustedIdentityError extends Error {
  readonly code: TrustedIdentityFailureCode;

  constructor(
    code: TrustedIdentityFailureCode,
    message: string,
  ) {
    super(message);
    this.name = "TrustedIdentityError";
    this.code = code;
  }
}

export interface TrustedExecutionIdentity {
  readonly identity: Readonly<{
    mode: "enterprise";
    workspaceId: string;
    principalId: string;
    agentId: string;
  }>;

  readonly membership: Readonly<{
    membershipId: string;
    role: WorkspaceRole;
  }>;

  readonly permission: "runtime.execute";
  readonly issuedAt: number;
  readonly expiresAt: number;
}

const trustedIdentities = new WeakSet<object>();

export function isTrustedExecutionIdentity(
  value: unknown,
): value is TrustedExecutionIdentity {
  if (
    typeof value !== "object" ||
    value === null ||
    !trustedIdentities.has(value)
  ) {
    return false;
  }

  const identity = value as TrustedExecutionIdentity;

  return (
    Number.isSafeInteger(identity.expiresAt) &&
    Date.now() < identity.expiresAt
  );
}

export function assertTrustedExecutionIdentity(
  value: unknown,
): asserts value is TrustedExecutionIdentity {
  if (
    typeof value !== "object" ||
    value === null ||
    !trustedIdentities.has(value)
  ) {
    throw new TrustedIdentityError(
      "UNAUTHENTICATED",
      "Execution identity was not issued by a trusted identity adapter.",
    );
  }

  const identity = value as TrustedExecutionIdentity;

  if (
    !Number.isSafeInteger(identity.expiresAt) ||
    Date.now() >= identity.expiresAt
  ) {
    throw new TrustedIdentityError(
      "IDENTITY_EXPIRED",
      "Trusted execution identity has expired.",
    );
  }
}

export interface TrustedIdentityAdapterOptions {
  readonly authentication: AccessTokenVerifier;
  readonly tenantAuthorization: TenantAuthorizationResolver;
  readonly agentOwnership: AgentOwnershipResolver;
  readonly ttlMs?: number;
  readonly now?: () => number;
}

export interface ResolveTrustedExecutionIdentityInput {
  readonly accessToken: string;
  readonly workspaceId: string;
  readonly agentId: string;
}

function requiredIdentifier(
  value: unknown,
  field: string,
  maxLength = 512,
): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim() !== value ||
    value.length > maxLength
  ) {
    throw new TrustedIdentityError(
      "INVALID_INPUT",
      `${field} is invalid.`,
    );
  }

  return value;
}

const allowedRoles: readonly WorkspaceRole[] = [
  "owner",
  "admin",
  "developer",
  "analyst",
  "auditor",
  "viewer",
];

export class TrustedIdentityAdapter {
  private readonly now: () => number;
  private readonly ttlMs: number;

  constructor(
    private readonly options: TrustedIdentityAdapterOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? 30_000;

    if (
      !Number.isSafeInteger(this.ttlMs) ||
      this.ttlMs <= 0 ||
      this.ttlMs > 300_000
    ) {
      throw new TrustedIdentityError(
        "INVALID_INPUT",
        "Identity TTL must be between 1 and 300000 milliseconds.",
      );
    }
  }

  /**
   * Enterprise identity is issued only after:
   *
   * 1. Access-token verification.
   * 2. Workspace membership authorization.
   * 3. Runtime execution permission.
   * 4. Canonical agent ownership verification.
   *
   * No local-mode fallback exists.
   */
  async resolve(
    input: ResolveTrustedExecutionIdentityInput,
  ): Promise<TrustedExecutionIdentity> {

    if (!input || typeof input !== "object") {
      throw new TrustedIdentityError(
        "INVALID_INPUT",
        "Execution identity input is required.",
      );
    }

    const accessToken = requiredIdentifier(
      input.accessToken,
      "accessToken",
      16_384,
    );

    const workspaceId = requiredIdentifier(
      input.workspaceId,
      "workspaceId",
    );

    const agentId = requiredIdentifier(
      input.agentId,
      "agentId",
    );

    // --------------------------------------------------------
    // 1. AUTHENTICATION
    // --------------------------------------------------------

    let principal: AuthenticatedPrincipal;

    try {
      principal =
        await this.options.authentication.verifyAccessToken(
          accessToken,
        );
    } catch {
      throw new TrustedIdentityError(
        "UNAUTHENTICATED",
        "Access token verification failed.",
      );
    }

    if (
      !principal ||
      typeof principal.userId !== "string" ||
      principal.userId.length === 0 ||
      principal.userId.trim() !== principal.userId
    ) {
      throw new TrustedIdentityError(
        "UNAUTHENTICATED",
        "Authentication provider returned an invalid principal.",
      );
    }

    const principalId = requiredIdentifier(
      principal.userId,
      "principalId",
    );

    // --------------------------------------------------------
    // 2. TENANT MEMBERSHIP AND RBAC
    // --------------------------------------------------------

    const authorization =
      await this.options.tenantAuthorization.authorize(
        principal,
        workspaceId,
        "runtime.execute",
      );

    if (!authorization || typeof authorization !== "object") {
      throw new TrustedIdentityError(
        "MEMBERSHIP_MISMATCH",
        "Tenant authorization returned an invalid result.",
      );
    }

    if (!authorization.authorized) {
      throw new TrustedIdentityError(
        authorization.code,
        authorization.reason,
      );
    }

    const authorizedPrincipal =
      authorization.context?.principal;

    const membership =
      authorization.context?.membership;

    if (!authorizedPrincipal || !membership) {
      throw new TrustedIdentityError(
        "MEMBERSHIP_MISMATCH",
        "Tenant authorization context is incomplete.",
      );
    }

    if (
      authorizedPrincipal.userId !== principalId ||
      membership.userId !== principalId ||
      membership.workspaceId !== workspaceId
    ) {
      throw new TrustedIdentityError(
        "MEMBERSHIP_MISMATCH",
        "Tenant authorization returned a mismatched identity scope.",
      );
    }

    if (membership.active !== true) {
      throw new TrustedIdentityError(
        "MEMBERSHIP_INACTIVE",
        "Workspace membership is not active.",
      );
    }

    const membershipId = requiredIdentifier(
      membership.membershipId,
      "membershipId",
    );

    if (
      typeof membership.role !== "string" ||
      !allowedRoles.includes(membership.role)
    ) {
      throw new TrustedIdentityError(
        "MEMBERSHIP_MISMATCH",
        "Invalid workspace membership role.",
      );
    }



    // --------------------------------------------------------
    // 3. CANONICAL AGENT OWNERSHIP
    // --------------------------------------------------------

    const ownership =
      await this.options.agentOwnership.findOwnership(
        agentId,
        workspaceId,
      );

    if (!ownership) {
      throw new TrustedIdentityError(
        "AGENT_NOT_FOUND",
        "Agent ownership was not found in the requested workspace.",
      );
    }

    const canonicalAgentId = requiredIdentifier(
      ownership.agentId,
      "ownership.agentId",
    );

    const canonicalWorkspaceId = requiredIdentifier(
      ownership.workspaceId,
      "ownership.workspaceId",
    );

    if (canonicalAgentId !== agentId) {
      throw new TrustedIdentityError(
        "AGENT_NOT_FOUND",
        "Agent ownership resolver returned a different agent.",
      );
    }

    if (canonicalWorkspaceId !== workspaceId) {
      throw new TrustedIdentityError(
        "AGENT_WORKSPACE_MISMATCH",
        "Agent does not belong to the authorized workspace.",
      );
    }

    if (ownership.status !== "active") {
      throw new TrustedIdentityError(
        "AGENT_INACTIVE",
        "Agent ownership is not active.",
      );
    }

    // --------------------------------------------------------
    // 4. ISSUE SHORT-LIVED TRUSTED IDENTITY
    // --------------------------------------------------------

    const issuedAt = this.now();

    if (!Number.isSafeInteger(issuedAt)) {
      throw new TrustedIdentityError(
        "INVALID_CLOCK",
        "Trusted identity clock returned an invalid timestamp.",
      );
    }

    const expiresAt = issuedAt + this.ttlMs;

    if (!Number.isSafeInteger(expiresAt)) {
      throw new TrustedIdentityError(
        "INVALID_CLOCK",
        "Trusted identity expiration is invalid.",
      );
    }

    const identity = Object.freeze({
      mode: "enterprise" as const,
      workspaceId,
      principalId,
      agentId,
    });

    const trusted: TrustedExecutionIdentity =
      Object.freeze({
        identity,

        membership: Object.freeze({
          membershipId,
          role: membership.role,
        }),

        permission: "runtime.execute",
        issuedAt,
        expiresAt,
      });

    trustedIdentities.add(trusted);

    return trusted;
  }
}