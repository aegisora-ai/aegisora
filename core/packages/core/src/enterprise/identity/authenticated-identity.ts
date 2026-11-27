import type {
  AuthenticatedPrincipal,
} from "../access";

/**
 * Verifies an external access token.
 *
 * Implementations must perform real cryptographic or
 * authoritative provider-side verification.
 *
 * Decoding an unverified JWT is not authentication.
 */
export interface AccessTokenVerifier {
  verifyAccessToken(
    accessToken: string,
  ): Promise<AuthenticatedPrincipal>;
}