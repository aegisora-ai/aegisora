import assert from "node:assert/strict";

import {
  SupabaseAccessTokenVerifier,
  createSupabaseAccessTokenVerifier,
} from "../src/identity/supabase-access-token-verifier";

function makeLegacyApiKey(role: string): string {
  const header = Buffer.from(
    JSON.stringify({
      alg: "HS256",
      typ: "JWT",
    }),
  ).toString("base64url");

  const payload = Buffer.from(
    JSON.stringify({
      iss: "supabase",
      role,
    }),
  ).toString("base64url");

  // Test signature only. These keys are never sent to Supabase.
  return `${header}.${payload}.test-signature`;
}
async function run() {

  console.log("STEP 78B-2B SUPABASE TOKEN VERIFIER");

  const validToken = "valid-test-access-token";

  // ----------------------------------------------------------
  // 1. Valid authenticated user
  // ----------------------------------------------------------

  let receivedToken = "";

  const validVerifier = new SupabaseAccessTokenVerifier(
    async (token) => {
      receivedToken = token;

      return {
        data: {
          user: {
            id: "supabase-user-A",
          },
        },
        error: null,
      };
    },
  );

  const principal =
    await validVerifier.verifyAccessToken(validToken);

  assert.equal(receivedToken, validToken);
  assert.equal(principal.userId, "supabase-user-A");
  assert.equal(Object.isFrozen(principal), true);
  assert.equal("accessToken" in principal, false);

  console.log("Valid Supabase user verification: PASS");

  // ----------------------------------------------------------
  // 2. Provider rejection
  // ----------------------------------------------------------

  const rejectedVerifier =
    new SupabaseAccessTokenVerifier(
      async () => ({
        data: { user: null },
        error: new Error("Invalid JWT"),
      }),
    );

  await assert.rejects(
    () => rejectedVerifier.verifyAccessToken(validToken),
    /rejected the access token/i,
  );

  console.log("Provider rejection: PASS");

  // ----------------------------------------------------------
  // 3. Missing authenticated user
  // ----------------------------------------------------------

  const missingUserVerifier =
    new SupabaseAccessTokenVerifier(
      async () => ({
        data: { user: null },
        error: null,
      }),
    );

  await assert.rejects(
    () => missingUserVerifier.verifyAccessToken(validToken),
    /rejected the access token/i,
  );

  console.log("Missing authenticated user: PASS");

  // ----------------------------------------------------------
  // 4. Malformed provider identity
  // ----------------------------------------------------------

  const malformedVerifier =
    new SupabaseAccessTokenVerifier(
      async () => ({
        data: {
          user: {
            id: " invalid-user ",
          },
        },
        error: null,
      }),
    );

  await assert.rejects(
    () => malformedVerifier.verifyAccessToken(validToken),
    /invalid authenticated user/i,
  );

  console.log("Malformed provider identity: PASS");

  // ----------------------------------------------------------
  // 5. Network/transport failure
  // ----------------------------------------------------------

  const networkFailureVerifier =
    new SupabaseAccessTokenVerifier(
      async () => {
        throw new Error("Private transport details");
      },
    );

  await assert.rejects(
    () => networkFailureVerifier.verifyAccessToken(validToken),
    /verification failed/i,
  );

  console.log("Network failure: PASS");

  // ----------------------------------------------------------
  // 6. Invalid input
  // ----------------------------------------------------------

  await assert.rejects(
    () => validVerifier.verifyAccessToken(""),
    /invalid supabase access token/i,
  );

  await assert.rejects(
    () => validVerifier.verifyAccessToken(" token "),
    /invalid supabase access token/i,
  );

  console.log("Invalid token input: PASS");

  // ----------------------------------------------------------
  // 7. Modern secret key rejection
  // ----------------------------------------------------------

  assert.throws(
    () => createSupabaseAccessTokenVerifier({
      url: "https://example.supabase.co",
      publishableKey: "sb_secret_test_key",
    }),
    /secret keys are not permitted/i,
  );

  console.log("Supabase secret key rejection: PASS");

  // ----------------------------------------------------------
  // 8. Service-role environment variable is not a fallback
  // ----------------------------------------------------------

  const previousEnvironment = {
    publishable: process.env.SUPABASE_PUBLISHABLE_KEY,
    anon: process.env.SUPABASE_ANON_KEY,
    serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  try {
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    delete process.env.SUPABASE_ANON_KEY;

    process.env.SUPABASE_SERVICE_ROLE_KEY =
      "service-role-must-not-be-used";

    assert.throws(
      () => createSupabaseAccessTokenVerifier({
        url: "https://example.supabase.co",
      }),
      /SUPABASE_PUBLISHABLE_KEY or SUPABASE_ANON_KEY/i,
    );
  } finally {
    if (previousEnvironment.publishable === undefined) {
      delete process.env.SUPABASE_PUBLISHABLE_KEY;
    } else {
      process.env.SUPABASE_PUBLISHABLE_KEY =
        previousEnvironment.publishable;
    }

    if (previousEnvironment.anon === undefined) {
      delete process.env.SUPABASE_ANON_KEY;
    } else {
      process.env.SUPABASE_ANON_KEY =
        previousEnvironment.anon;
    }

    if (previousEnvironment.serviceRole === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY =
        previousEnvironment.serviceRole;
    }
  }

  console.log("Service-role isolation: PASS");

  // ----------------------------------------------------------
  // 9. Publishable-key client construction
  // ----------------------------------------------------------

  const configuredVerifier =
    createSupabaseAccessTokenVerifier({
      url: "https://example.supabase.co",
      publishableKey: "sb_publishable_test_key",
    });

  assert.ok(
    configuredVerifier instanceof SupabaseAccessTokenVerifier,
  );

  console.log("Publishable-key client construction: PASS");

  // ----------------------------------------------------------
  // 10. Legacy anon JWT compatibility
  // ----------------------------------------------------------

  const legacyAnonKey = makeLegacyApiKey("anon");

  const legacyAnonVerifier =
    createSupabaseAccessTokenVerifier({
      url: "https://example.supabase.co",
      publishableKey: legacyAnonKey,
    });

  assert.ok(
    legacyAnonVerifier instanceof SupabaseAccessTokenVerifier,
  );

  console.log("Legacy anon key compatibility: PASS");

  // ----------------------------------------------------------
  // 11. Legacy service_role JWT rejection
  // ----------------------------------------------------------

  const legacyServiceRoleKey =
    makeLegacyApiKey("service_role");

  assert.throws(
    () => createSupabaseAccessTokenVerifier({
      url: "https://example.supabase.co",
      publishableKey: legacyServiceRoleKey,
    }),
    /legacy service_role keys are forbidden/i,
  );

  console.log("Legacy service_role rejection: PASS");

  // ----------------------------------------------------------
  // 12. Authenticated-role JWT rejection as API key
  // ----------------------------------------------------------

  const authenticatedJwt =
    makeLegacyApiKey("authenticated");

  assert.throws(
    () => createSupabaseAccessTokenVerifier({
      url: "https://example.supabase.co",
      publishableKey: authenticatedJwt,
    }),
    /must have anon role/i,
  );

  console.log("Authenticated-role API key rejection: PASS");

  // ----------------------------------------------------------
  // 13. Malformed JWT rejection
  // ----------------------------------------------------------

  assert.throws(
    () => createSupabaseAccessTokenVerifier({
      url: "https://example.supabase.co",
      publishableKey: "eyJ.invalid.payload",
    }),
    /malformed legacy/i,
  );

  console.log("Malformed legacy JWT rejection: PASS");

  // ----------------------------------------------------------
  // 14. Unknown key format rejection
  // ----------------------------------------------------------

  assert.throws(
    () => createSupabaseAccessTokenVerifier({
      url: "https://example.supabase.co",
      publishableKey: "unknown-api-key",
    }),
    /unsupported supabase api key format/i,
  );

  console.log("Unknown API key rejection: PASS");

  console.log("");
  console.log("STEP 78B-2B: PASS");
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});