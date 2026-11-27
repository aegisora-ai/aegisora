import assert from "node:assert/strict";

import {
  userId,
  workspaceId,
  membershipId,
} from "../src/enterprise/access/types";

import type {
  AuthenticatedPrincipal,
  WorkspaceMembership,
} from "../src/enterprise/access/types";

import type {
  TenantAuthorizationResolver,
} from "../src/enterprise/tenant/types";

import {
  TrustedIdentityAdapter,
  TrustedIdentityError,
  isTrustedExecutionIdentity,
  assertTrustedExecutionIdentity,
} from "../src/enterprise/identity/trusted-identity-adapter";

import type {
  AgentOwnershipRecord,
} from "../src/enterprise/identity/agent-ownership-resolver";

import type {
  AccessTokenVerifier,
} from "../src/enterprise/identity/authenticated-identity";

const principal: AuthenticatedPrincipal = {
  userId: userId("principal-A"),
};

const membership: WorkspaceMembership = {
  membershipId: membershipId("membership-A"),
  workspaceId: workspaceId("workspace-A"),
  userId: userId("principal-A"),
  role: "developer",
  active: true,
};

const ownership: AgentOwnershipRecord = {
  agentId: "agent-A",
  workspaceId: "workspace-A",
  status: "active",
};

const input = {
  accessToken: "verified-test-token",
  workspaceId: "workspace-A",
  agentId: "agent-A",
};

interface TestOverrides {
  readonly verifyAccessToken?: (
    token: string,
  ) => Promise<AuthenticatedPrincipal>;

  readonly authorize?: TenantAuthorizationResolver["authorize"];

  readonly findOwnership?: (
    agentId: string,
    workspaceId: string,
  ) => Promise<AgentOwnershipRecord | null>;

  readonly membership?: WorkspaceMembership;

  readonly now?: () => number;
  readonly ttlMs?: number;
}

function makeAdapter(
  overrides: TestOverrides = {},
): TrustedIdentityAdapter {

  const authentication: AccessTokenVerifier = {
    async verifyAccessToken(token) {
      if (overrides.verifyAccessToken) {
        return overrides.verifyAccessToken(token);
      }

      if (token !== input.accessToken) {
        throw new Error("Invalid test token.");
      }

      return principal;
    },
  };

  const defaultAuthorize:
    TenantAuthorizationResolver["authorize"] =
      async (p, requestedWorkspaceId, permission) => {

        if (!p) {
          return {
            authorized: false,
            code: "UNAUTHENTICATED",
            reason: "Principal missing.",
          };
        }

        const currentMembership =
          overrides.membership ?? membership;

        if (
          currentMembership.userId !== p.userId ||
          currentMembership.workspaceId !== requestedWorkspaceId
        ) {
          return {
            authorized: false,
            code: "NO_MEMBERSHIP",
            reason: "Membership does not match requested identity.",
          };
        }

        if (!currentMembership.active) {
          return {
            authorized: false,
            code: "MEMBERSHIP_INACTIVE",
            reason: "Membership inactive.",
          };
        }

        return {
          authorized: true,
          permission,
          context: {
            principal: p,
            membership: currentMembership,
          },
        };
      };

  const tenantAuthorization: TenantAuthorizationResolver = {
    authorize: overrides.authorize ?? defaultAuthorize,
  };

  return new TrustedIdentityAdapter({
    authentication,
    tenantAuthorization,

    agentOwnership: {
      async findOwnership(agentId, workspaceId) {
        if (overrides.findOwnership) {
          return overrides.findOwnership(agentId, workspaceId);
        }

        return (
          agentId === ownership.agentId &&
          workspaceId === ownership.workspaceId
        )
          ? ownership
          : null;
      },
    },

    now: overrides.now ?? Date.now,
    ttlMs: overrides.ttlMs,
  });
}

function hasErrorCode(code: string) {
  return (error: unknown) =>
    error instanceof TrustedIdentityError &&
    error.code === code;
}

async function run() {
  console.log("STEP 78B-1 TRUSTED IDENTITY CORE");

  // 1. Valid identity chain.
  const adapter = makeAdapter();
  const result = await adapter.resolve(input);

  assert.equal(result.identity.mode, "enterprise");
  assert.equal(result.identity.principalId, "principal-A");
  assert.equal(result.identity.workspaceId, "workspace-A");
  assert.equal(result.identity.agentId, "agent-A");
  assert.equal(result.permission, "runtime.execute");

  assert.equal(isTrustedExecutionIdentity(result), true);

  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.identity), true);
  assert.equal(Object.isFrozen(result.membership), true);

  assert.equal("accessToken" in result, false);

  console.log("Verified identity issuance: PASS");

  // 2. Invalid token.
  const invalidTokenAdapter = makeAdapter({
    verifyAccessToken: async () => {
      throw new Error("Invalid token.");
    },
  });

  await assert.rejects(
    () => invalidTokenAdapter.resolve(input),
    hasErrorCode("UNAUTHENTICATED"),
  );

  console.log("Invalid token rejection: PASS");

  // 3. Missing membership.
  const noMembershipAdapter = makeAdapter({
    authorize: async () => ({
      authorized: false,
      code: "NO_MEMBERSHIP",
      reason: "No workspace membership.",
    }),
  });

  await assert.rejects(
    () => noMembershipAdapter.resolve(input),
    hasErrorCode("NO_MEMBERSHIP"),
  );

  console.log("Missing membership rejection: PASS");

  // 4. Membership principal mismatch.
  const wrongMembership: WorkspaceMembership = {
    ...membership,
    userId: userId("principal-B"),
  };

  const mismatchAdapter = makeAdapter({
    membership: wrongMembership,
  });

  await assert.rejects(
    () => mismatchAdapter.resolve(input),
    hasErrorCode("NO_MEMBERSHIP"),
  );

  console.log("Membership principal mismatch rejection: PASS");

  // 5. Inactive membership.
  const inactiveAdapter = makeAdapter({
    membership: {
      ...membership,
      active: false,
    },
  });

  await assert.rejects(
    () => inactiveAdapter.resolve(input),
    hasErrorCode("MEMBERSHIP_INACTIVE"),
  );

  console.log("Inactive membership rejection: PASS");

  // 6. Permission denied.
  const forbiddenAdapter = makeAdapter({
    authorize: async () => ({
      authorized: false,
      code: "FORBIDDEN",
      reason: "Execution permission denied.",
    }),
  });

  await assert.rejects(
    () => forbiddenAdapter.resolve(input),
    hasErrorCode("FORBIDDEN"),
  );

  console.log("Permission denial: PASS");

  // 7. Missing agent ownership.
  const missingAgentAdapter = makeAdapter({
    findOwnership: async () => null,
  });

  await assert.rejects(
    () => missingAgentAdapter.resolve(input),
    hasErrorCode("AGENT_NOT_FOUND"),
  );

  console.log("Missing agent ownership rejection: PASS");

  // 8. Cross-workspace agent.
  const crossWorkspaceAdapter = makeAdapter({
    findOwnership: async () => ({
      ...ownership,
      workspaceId: "workspace-B",
    }),
  });

  await assert.rejects(
    () => crossWorkspaceAdapter.resolve(input),
    hasErrorCode("AGENT_WORKSPACE_MISMATCH"),
  );

  console.log("Cross-workspace agent rejection: PASS");

  // 9. Disabled agent.
  const disabledAdapter = makeAdapter({
    findOwnership: async () => ({
      ...ownership,
      status: "disabled",
    }),
  });

  await assert.rejects(
    () => disabledAdapter.resolve(input),
    hasErrorCode("AGENT_INACTIVE"),
  );

  console.log("Disabled agent rejection: PASS");

  // 10. Forged structural object.
  const forgedIdentity = {
    ...result,
    identity: {
      ...result.identity,
    },
  };

  assert.equal(
    isTrustedExecutionIdentity(forgedIdentity),
    false,
  );

  assert.throws(
    () => assertTrustedExecutionIdentity(forgedIdentity),
    hasErrorCode("UNAUTHENTICATED"),
  );

  console.log("Forged identity rejection: PASS");

  // 11. Invalid clock.
  const invalidClockAdapter = makeAdapter({
    now: () => Number.NaN,
  });

  await assert.rejects(
    () => invalidClockAdapter.resolve(input),
    hasErrorCode("INVALID_CLOCK"),
  );

  console.log("Invalid clock rejection: PASS");

  // 12. Invalid TTL.
  assert.throws(
    () => makeAdapter({ ttlMs: 0 }),
    /TTL/i,
  );

  console.log("Invalid identity TTL rejection: PASS");

  console.log("");
  console.log("STEP 78B-1: PASS");
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});