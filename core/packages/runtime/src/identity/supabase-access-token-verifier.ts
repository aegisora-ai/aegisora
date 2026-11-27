import {
  createClient,
} from "@supabase/supabase-js";

import {
  userId,
} from "@aegisora/core";

import type {
  AuthenticatedPrincipal,
} from "@aegisora/core";

import type {
  AccessTokenVerifier,
} from "@aegisora/core";

/**
 * Minimal Supabase Auth response contract.
 *
 * The actual SDK response is structurally compatible.
 */
interface SupabaseAuthUserLookupResult {
  readonly data?: {
    readonly user?: {
      readonly id?: unknown;
    } | null;
  } | null;

  readonly error?: unknown;
}

export type SupabaseAuthGetUser = (
  accessToken: string,
) => Promise<SupabaseAuthUserLookupResult>;

/**
 * Classifies Supabase API keys before constructing an Auth client.
 *
 * Legacy JWT payload decoding here is ONLY for privilege
 * classification. It does not authenticate users or verify
 * the API key signature. Supabase performs those checks.
 */
function assertSafeSupabaseApiKey(
  apiKey: string,
): void {

  if (
    typeof apiKey !== "string" ||
    apiKey.length === 0 ||
    apiKey.length > 16_384
  ) {
    throw new Error("Invalid Supabase API key.");
  }

  // Modern elevated key.
  if (/^sb_secret_/i.test(apiKey)) {
    throw new Error(
      "Supabase secret keys are not permitted for user token verification.",
    );
  }

  // Modern public key.
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(apiKey)) {
    return;
  }

  // Only legacy anon JWTs are accepted.
  // An arbitrary JWT is never treated as a public API key.
  if (!apiKey.startsWith("eyJ")) {
    throw new Error(
      "Unsupported Supabase API key format.",
    );
  }

  const segments = apiKey.split(".");

  if (
    segments.length !== 3 ||
    segments.some((segment) => segment.length === 0)
  ) {
    throw new Error(
      "Malformed legacy Supabase API key.",
    );
  }

  let claims: unknown;

  try {
    claims = JSON.parse(
      Buffer.from(
        segments[1],
        "base64url",
      ).toString("utf8"),
    );
  } catch {
    throw new Error(
      "Malformed legacy Supabase API key payload.",
    );
  }

  if (
    typeof claims !== "object" ||
    claims === null
  ) {
    throw new Error(
      "Invalid legacy Supabase API key claims.",
    );
  }

  const role = (
    claims as { readonly role?: unknown }
  ).role;

  if (role === "service_role") {
    throw new Error(
      "Legacy service_role keys are forbidden for user token verification.",
    );
  }

  if (role !== "anon") {
    throw new Error(
      "Legacy Supabase API key must have anon role.",
    );
  }
}
export type SupabaseAccessTokenVerifierConfig =
  Readonly<{
    url?: string;
    publishableKey?: string;
  }>;

function requiredSetting(
  name: string,
  value: string | undefined,
): string {
  if (
    typeof value !== "string" ||
    value.trim().length === 0
  ) {
    throw new Error(
      `Missing required server configuration: ${name}.`,
    );
  }

  return value.trim();
}

/**
 * Supabase implementation of the framework-independent
 * Aegisora AccessTokenVerifier interface.
 *
 * Only the supplied end-user access token is authenticated.
 * No session lookup or JWT-only decoding is used.
 */
export class SupabaseAccessTokenVerifier
implements AccessTokenVerifier {

  constructor(
    private readonly getUser: SupabaseAuthGetUser,
  ) {}

  async verifyAccessToken(
    accessToken: string,
  ): Promise<AuthenticatedPrincipal> {

    if (
      typeof accessToken !== "string" ||
      accessToken.length === 0 ||
      accessToken.length > 16_384 ||
      accessToken.trim() !== accessToken
    ) {
      throw new Error(
        "Invalid Supabase access token.",
      );
    }

    let response: SupabaseAuthUserLookupResult;

    try {
      // Supabase Auth server performs the verification.
      response = await this.getUser(accessToken);
    } catch {
      throw new Error(
        "Supabase access token verification failed.",
      );
    }

    if (
      !response ||
      response.error ||
      !response.data ||
      !response.data.user
    ) {
      throw new Error(
        "Supabase rejected the access token.",
      );
    }

    const authenticatedUserId =
      response.data.user.id;

    if (
      typeof authenticatedUserId !== "string" ||
      authenticatedUserId.length === 0 ||
      authenticatedUserId.trim() !== authenticatedUserId
    ) {
      throw new Error(
        "Supabase returned an invalid authenticated user.",
      );
    }

    // Map provider identity into the Core domain type.
    // Email is deliberately omitted.
    return Object.freeze({
      userId: userId(authenticatedUserId),
    });
  }
}

/**
 * Creates a dedicated Auth client using a publishable
 * key or legacy anon key.
 *
 * Privileged service credentials are intentionally never read.
 */
export function createSupabaseAccessTokenVerifier(
  config: SupabaseAccessTokenVerifierConfig = {},
): SupabaseAccessTokenVerifier {

  const url = requiredSetting(
    "SUPABASE_URL",
    config.url ?? process.env.SUPABASE_URL,
  );

  const publishableKey = requiredSetting(
    "SUPABASE_PUBLISHABLE_KEY or SUPABASE_ANON_KEY",
    config.publishableKey ??
      process.env.SUPABASE_PUBLISHABLE_KEY ??
      process.env.SUPABASE_ANON_KEY,
  );

  assertSafeSupabaseApiKey(publishableKey);

  const client = createClient(
    url,
    publishableKey,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );

  return new SupabaseAccessTokenVerifier(
    (accessToken) => client.auth.getUser(accessToken),
  );
}