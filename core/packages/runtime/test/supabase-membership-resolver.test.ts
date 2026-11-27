import assert from "node:assert/strict";

import {
  userId,
} from "@aegisora/core";

import type {
  AuthenticatedPrincipal,
} from "@aegisora/core";

import {
  SupabaseTenantAuthorizationResolver,
} from "../src/identity/supabase-membership-resolver";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const ACCESS_TOKEN = "verified-request-token";

function principal(
  assurance: "standard" | "strong" | "unknown",
): AuthenticatedPrincipal {
  return Object.freeze({
    userId: userId(USER_ID),
    authenticationAssurance: assurance,
  });
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    workspace_id: WORKSPACE_ID,
    user_id: USER_ID,
    role: "OWNER",
    status: "active",
    ...overrides,
  };
}

function resolverFor(
  data: unknown,
  error: unknown = null,
) {
  return new SupabaseTenantAuthorizationResolver({
    lookupMembership: async () => ({
      data,
      error,
    }),
  });
}

async function run() {
  console.log("STEP 78B-3D-2B MEMBERSHIP AUTHORIZATION");

  // 1. OWNER + strong authentication.
  let observedToken = "";
  let observedUser = "";
  let observedWorkspace = "";

  const ownerResolver = new SupabaseTenantAuthorizationResolver({
    lookupMembership: async (token, requestedUser, requestedWorkspace) => {
      observedToken = token;
      observedUser = requestedUser;
      observedWorkspace = requestedWorkspace;

      return {
        data: row(),
        error: null,
      };
    },
  });

  const ownerResult = await ownerResolver.authorize(
    principal("strong"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(ownerResult.authorized, true);
  assert.equal(observedToken, ACCESS_TOKEN);
  assert.equal(observedUser, USER_ID);
  assert.equal(observedWorkspace, WORKSPACE_ID);

  if (ownerResult.authorized) {
    assert.equal(ownerResult.context.membership.role, "owner");
    assert.equal(
      ownerResult.context.membership.active,
      true,
    );

    assert.match(
      ownerResult.context.membership.membershipId,
      /^supabase:workspace_members:v1:[a-f0-9]{64}$/,
    );

    assert.equal(
      "accessToken" in ownerResult.context.principal,
      false,
    );
  }

  console.log("OWNER + AAL2 authorization: PASS");

  // 2. OWNER + AAL1 must be rejected.
  const ownerAal1 = await ownerResolver.authorize(
    principal("standard"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(ownerAal1.authorized, false);

  if (!ownerAal1.authorized) {
    assert.equal(ownerAal1.code, "FORBIDDEN");
  }

  console.log("OWNER + AAL1 rejection: PASS");

  // 3. OWNER + unknown assurance must be rejected.
  const ownerUnknown = await ownerResolver.authorize(
    principal("unknown"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(ownerUnknown.authorized, false);

  if (!ownerUnknown.authorized) {
    assert.equal(ownerUnknown.code, "FORBIDDEN");
  }

  console.log("OWNER + unknown assurance rejection: PASS");

  // 4. ADMIN + AAL2.
  const adminResolver = resolverFor(
    row({ role: "ADMIN" }),
  );

  const adminResult = await adminResolver.authorize(
    principal("strong"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(adminResult.authorized, true);

  if (adminResult.authorized) {
    assert.equal(adminResult.context.membership.role, "admin");
  }

  console.log("ADMIN + AAL2 authorization: PASS");

  // 5. ADMIN + AAL1.
  const adminAal1 = await adminResolver.authorize(
    principal("standard"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(adminAal1.authorized, false);

  if (!adminAal1.authorized) {
    assert.equal(adminAal1.code, "FORBIDDEN");
  }

  console.log("ADMIN + AAL1 rejection: PASS");

  // 6. VIEWER is read-only.
  const viewerResolver = resolverFor(
    row({ role: "VIEWER" }),
  );

  const viewerRead = await viewerResolver.authorize(
    principal("standard"),
    WORKSPACE_ID,
    "runtime.read",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(viewerRead.authorized, true);

  const viewerExecute = await viewerResolver.authorize(
    principal("standard"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(viewerExecute.authorized, false);

  if (!viewerExecute.authorized) {
    assert.equal(viewerExecute.code, "FORBIDDEN");
  }

  console.log("VIEWER read-only enforcement: PASS");

  // 7. OPERATOR remains unmapped.
  const operatorResolver = resolverFor(
    row({ role: "OPERATOR" }),
  );

  const operatorResult = await operatorResolver.authorize(
    principal("strong"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(operatorResult.authorized, false);

  if (!operatorResult.authorized) {
    assert.equal(operatorResult.code, "NO_MEMBERSHIP");
  }

  console.log("Unknown OPERATOR role rejection: PASS");

  // 8. Inactive status.
  const inactiveResolver = resolverFor(
    row({ status: "suspended" }),
  );

  const inactiveResult = await inactiveResolver.authorize(
    principal("strong"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(inactiveResult.authorized, false);

  if (!inactiveResult.authorized) {
    assert.equal(inactiveResult.code, "MEMBERSHIP_INACTIVE");
  }

  console.log("Inactive membership rejection: PASS");

  // 9. NULL status.
  const nullStatusResolver = resolverFor(
    row({ status: null }),
  );

  const nullStatusResult = await nullStatusResolver.authorize(
    principal("strong"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(nullStatusResult.authorized, false);

  if (!nullStatusResult.authorized) {
    assert.equal(
      nullStatusResult.code,
      "MEMBERSHIP_INACTIVE",
    );
  }

  console.log("NULL membership status rejection: PASS");

  // 10. Cross-workspace row mismatch.
  const crossWorkspaceResolver = resolverFor(
    row({ workspace_id: OTHER_WORKSPACE_ID }),
  );

  const crossWorkspaceResult =
    await crossWorkspaceResolver.authorize(
      principal("strong"),
      WORKSPACE_ID,
      "runtime.execute",
      { accessToken: ACCESS_TOKEN },
    );

  assert.equal(crossWorkspaceResult.authorized, false);

  if (!crossWorkspaceResult.authorized) {
    assert.equal(crossWorkspaceResult.code, "NO_MEMBERSHIP");
  }

  console.log("Cross-workspace row rejection: PASS");

  // 11. Database error must throw, never authorize.
  const databaseFailureResolver = resolverFor(
    null,
    new Error("Database unavailable"),
  );

  await assert.rejects(
    () => databaseFailureResolver.authorize(
      principal("strong"),
      WORKSPACE_ID,
      "runtime.execute",
      { accessToken: ACCESS_TOKEN },
    ),
    /membership lookup failed/i,
  );

  console.log("Database failure fail-closed: PASS");

  // 12. Missing request credential.
  const missingCredential = await ownerResolver.authorize(
    principal("strong"),
    WORKSPACE_ID,
    "runtime.execute",
  );

  assert.equal(missingCredential.authorized, false);

  if (!missingCredential.authorized) {
    assert.equal(missingCredential.code, "UNAUTHENTICATED");
  }

  console.log("Missing access token rejection: PASS");

  // 13. Deterministic membership identity.
  const first = await ownerResolver.authorize(
    principal("strong"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  const second = await ownerResolver.authorize(
    principal("strong"),
    WORKSPACE_ID,
    "runtime.execute",
    { accessToken: ACCESS_TOKEN },
  );

  assert.equal(first.authorized, true);
  assert.equal(second.authorized, true);

  if (first.authorized && second.authorized) {
    assert.equal(
      first.context.membership.membershipId,
      second.context.membership.membershipId,
    );
  }

  console.log("Deterministic composite membership identity: PASS");

  console.log("");
  console.log("STEP 78B-3D-2B: PASS");
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});