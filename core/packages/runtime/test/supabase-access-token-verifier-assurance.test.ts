import assert from "node:assert/strict";

import {
  SupabaseAccessTokenVerifier,
} from "../src/identity/supabase-access-token-verifier";

async function run() {
  const accessToken = "verified-user-token";

  const getUser = async (receivedToken: string) => {
    assert.equal(receivedToken, accessToken);

    return {
      data: {
        user: {
          id: "11111111-1111-4111-8111-111111111111",
        },
      },
      error: null,
    };
  };

  const aal2Verifier = new SupabaseAccessTokenVerifier(
    getUser,
    async (receivedToken) => {
      assert.equal(receivedToken, accessToken);

      return {
        data: {
          currentLevel: "aal2",
        },
        error: null,
      };
    },
  );

  const aal2Principal =
    await aal2Verifier.verifyAccessToken(accessToken);

  assert.equal(
    aal2Principal.authenticationAssurance,
    "strong",
  );

  console.log("Verified AAL2 maps to strong: PASS");

  const aal1Verifier = new SupabaseAccessTokenVerifier(
    getUser,
    async () => ({
      data: {
        currentLevel: "aal1",
      },
      error: null,
    }),
  );

  const aal1Principal =
    await aal1Verifier.verifyAccessToken(accessToken);

  assert.equal(
    aal1Principal.authenticationAssurance,
    "standard",
  );

  console.log("Verified AAL1 maps to standard: PASS");

  const failedAssuranceVerifier =
    new SupabaseAccessTokenVerifier(
      getUser,
      async () => ({
        data: null,
        error: new Error("Assurance endpoint unavailable"),
      }),
    );

  const unknownPrincipal =
    await failedAssuranceVerifier.verifyAccessToken(accessToken);

  assert.equal(
    unknownPrincipal.authenticationAssurance,
    "unknown",
  );

  console.log("Assurance failure maps to unknown: PASS");

  const missingAssuranceVerifier =
    new SupabaseAccessTokenVerifier(getUser);

  const missingPrincipal =
    await missingAssuranceVerifier.verifyAccessToken(accessToken);

  assert.equal(
    missingPrincipal.authenticationAssurance,
    "unknown",
  );

  console.log("Missing assurance provider fails closed: PASS");

  assert.equal(
    "accessToken" in aal2Principal,
    false,
  );

  console.log("Raw access token not stored in principal: PASS");

  console.log("");
  console.log("STEP 78B-3D-2A: PASS");
}

run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});