import assert from "node:assert/strict";
import test from "node:test";

import {
  authorizeWorkspacePermission,
  membershipId,
  userId,
  workspaceId,
  type AuthenticatedPrincipal,
  type UserId,
  type WorkspaceId,
  type WorkspaceMembership,
} from "../src/enterprise/access";
import {
  TenantAccessDeniedError,
  createTenantScopeFactory,
  type TenantAuthorizationResolver,
} from "../src/enterprise/tenant";

const rawUserId = (value: string): UserId => value as UserId;
const rawWorkspaceId = (value: string): WorkspaceId => value as WorkspaceId;

function makeMembership(overrides?: {
  workspace?: WorkspaceId;
  user?: UserId;
  role?: WorkspaceMembership["role"];
  active?: boolean;
}): WorkspaceMembership {
  return {
    membershipId: membershipId("membership-1"),
    workspaceId: overrides?.workspace ?? workspaceId("workspace-1"),
    userId: overrides?.user ?? userId("user-1"),
    role: overrides?.role ?? "owner",
    active: overrides?.active ?? true,
  };
}

test("authorizeWorkspacePermission rejects empty or whitespace-only principal.userId with UNAUTHENTICATED", async () => {
  for (const blankUser of ["", "   ", "\t\n"]) {
    let resolverCalled = false;
    const result = await authorizeWorkspacePermission(
      {
        async findMembership() {
          resolverCalled = true;
          return makeMembership({ user: rawUserId(blankUser) });
        },
      },
      {
        principal: { userId: rawUserId(blankUser) },
        workspaceId: "workspace-1",
        permission: "workspace.read",
      },
    );

    assert.equal(resolverCalled, false);
    assert.equal(result.authorized, false);
    if (!result.authorized) {
      assert.equal(result.code, "UNAUTHENTICATED");
    }
  }
});

test("authorizeWorkspacePermission rejects empty or whitespace-only workspaceId with NO_MEMBERSHIP", async () => {
  const principal: AuthenticatedPrincipal = {
    userId: userId("user-1"),
  };

  for (const blankWorkspace of ["", "   ", "\n\t"]) {
    let resolverCalled = false;
    const result = await authorizeWorkspacePermission(
      {
        async findMembership() {
          resolverCalled = true;
          return makeMembership({ workspace: rawWorkspaceId(blankWorkspace) });
        },
      },
      {
        principal,
        workspaceId: blankWorkspace,
        permission: "workspace.read",
      },
    );

    assert.equal(resolverCalled, false);
    assert.equal(result.authorized, false);
    if (!result.authorized) {
      assert.equal(result.code, "NO_MEMBERSHIP");
    }
  }
});

test("authorizeWorkspacePermission denies membership bound to a different workspaceId", async () => {
  const principal: AuthenticatedPrincipal = {
    userId: userId("user-1"),
  };

  for (const active of [true, false]) {
    const result = await authorizeWorkspacePermission(
      {
        async findMembership() {
          return makeMembership({
            workspace: workspaceId("workspace-other"),
            user: userId("user-1"),
            role: "owner",
            active,
          });
        },
      },
      {
        principal,
        workspaceId: "workspace-requested",
        permission: "workspace.read",
      },
    );

    assert.equal(result.authorized, false);
    if (!result.authorized) {
      assert.equal(result.code, "NO_MEMBERSHIP");
    }
  }
});

test("authorizeWorkspacePermission denies membership bound to a different userId", async () => {
  const principal: AuthenticatedPrincipal = {
    userId: userId("user-1"),
  };

  const result = await authorizeWorkspacePermission(
    {
      async findMembership() {
        return makeMembership({
          workspace: workspaceId("workspace-1"),
          user: userId("user-2"),
          role: "owner",
          active: true,
        });
      },
    },
    {
      principal,
      workspaceId: "workspace-1",
      permission: "workspace.read",
    },
  );

  assert.equal(result.authorized, false);
  if (!result.authorized) {
    assert.equal(result.code, "NO_MEMBERSHIP");
  }
});

test("createTenantScopeFactory denies cross-tenant membership instead of adopting membership.workspaceId", async () => {
  const principal: AuthenticatedPrincipal = {
    userId: userId("user-1"),
  };

  const factory = createTenantScopeFactory({
    async authorize(principalInput, requestedWorkspace, permission) {
      return authorizeWorkspacePermission(
        {
          async findMembership() {
            return makeMembership({
              workspace: workspaceId("workspace-1"),
              user: userId("user-1"),
            });
          },
        },
        {
          principal: principalInput,
          workspaceId: requestedWorkspace,
          permission,
        },
      );
    },
  });

  await assert.rejects(
    () => factory.create(principal, "workspace-foreign", "agents.read"),
    (error: unknown) => {
      assert.ok(error instanceof TenantAccessDeniedError);
      assert.equal(error.code, "NO_MEMBERSHIP");
      return true;
    },
  );
});

test("createTenantScopeFactory enforces defense-in-depth workspaceId binding on custom resolver", async () => {
  const principal: AuthenticatedPrincipal = {
    userId: userId("user-1"),
  };

  const customResolver: TenantAuthorizationResolver = {
    async authorize() {
      return {
        authorized: true,
        context: {
          principal,
          membership: makeMembership({
            workspace: workspaceId("workspace-other"),
            user: userId("user-1"),
          }),
        },
      };
    },
  };

  const factory = createTenantScopeFactory(customResolver);

  await assert.rejects(
    () => factory.create(principal, "workspace-requested", "agents.read"),
    (error: unknown) => {
      assert.ok(error instanceof TenantAccessDeniedError);
      assert.equal(error.code, "NO_MEMBERSHIP");
      return true;
    },
  );
});

test("createTenantScopeFactory enforces defense-in-depth userId binding on custom resolver", async () => {
  const principal: AuthenticatedPrincipal = {
    userId: userId("user-1"),
  };

  const mismatchedMembershipFactory = createTenantScopeFactory({
    async authorize() {
      return {
        authorized: true,
        context: {
          principal,
          membership: makeMembership({
            workspace: workspaceId("workspace-1"),
            user: userId("user-2"),
          }),
        },
      };
    },
  });

  await assert.rejects(
    () =>
      mismatchedMembershipFactory.create(
        principal,
        "workspace-1",
        "agents.read",
      ),
    (error: unknown) => {
      assert.ok(error instanceof TenantAccessDeniedError);
      assert.equal(error.code, "NO_MEMBERSHIP");
      return true;
    },
  );

  const blankPrincipalFactory = createTenantScopeFactory({
    async authorize() {
      return {
        authorized: true,
        context: {
          principal: { userId: rawUserId("   ") },
          membership: makeMembership({
            workspace: workspaceId("workspace-1"),
            user: rawUserId("   "),
          }),
        },
      };
    },
  });

  await assert.rejects(
    () =>
      blankPrincipalFactory.create(
        { userId: rawUserId("   ") },
        "workspace-1",
        "agents.read",
      ),
    (error: unknown) => {
      assert.ok(error instanceof TenantAccessDeniedError);
      assert.equal(error.code, "UNAUTHENTICATED");
      return true;
    },
  );

  const blankWorkspaceFactory = createTenantScopeFactory({
    async authorize() {
      return {
        authorized: true,
        context: {
          principal,
          membership: makeMembership({
            workspace: rawWorkspaceId("   "),
            user: userId("user-1"),
          }),
        },
      };
    },
  });

  await assert.rejects(
    () =>
      blankWorkspaceFactory.create(
        principal,
        "   ",
        "agents.read",
      ),
    (error: unknown) => {
      assert.ok(error instanceof TenantAccessDeniedError);
      assert.equal(error.code, "NO_MEMBERSHIP");
      return true;
    },
  );
});

test("authorizeWorkspacePermission and createTenantScopeFactory succeed when principal and workspace bindings match", async () => {
  const principal: AuthenticatedPrincipal = {
    userId: userId("user-1"),
    email: "user-1@example.com",
  };

  const factory = createTenantScopeFactory({
    async authorize(principalInput, requestedWorkspace, permission) {
      return authorizeWorkspacePermission(
        {
          async findMembership() {
            return makeMembership({
              workspace: workspaceId("workspace-1"),
              user: userId("user-1"),
              role: "developer",
            });
          },
        },
        {
          principal: principalInput,
          workspaceId: requestedWorkspace,
          permission,
        },
      );
    },
  });

  const scope = await factory.create(principal, "workspace-1", "agents.read");
  assert.equal(scope.workspaceId, "workspace-1");
  assert.equal(scope.principal.userId, "user-1");
});
