import { ProviderError } from "../errors/provider-error";

/**
 * Config (read on every call):
 *   AEGISORA_PROVIDER_TIMEOUT_MS  request timeout in ms (default 30000,
 *                                 capped at MAX_PROVIDER_TIMEOUT_MS)
 *
 * The env value and an explicit timeoutMs go through the same normalizer:
 * 0, negative or NaN falls back to DEFAULT_PROVIDER_TIMEOUT_MS, and anything
 * above MAX_PROVIDER_TIMEOUT_MS (Infinity included) is capped.
 */
export const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;

// Node timers take a signed 32-bit delay. A larger value fires after 1ms,
// which would abort every request immediately instead of waiting longer.
export const MAX_PROVIDER_TIMEOUT_MS = 2_147_483_647;

function normalizeTimeoutMs(value: number): number {
  if (Number.isNaN(value) || value <= 0) return DEFAULT_PROVIDER_TIMEOUT_MS;
  return Math.min(Math.ceil(value), MAX_PROVIDER_TIMEOUT_MS);
}

function readTimeoutMs(): number {
  const raw = process.env.AEGISORA_PROVIDER_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_PROVIDER_TIMEOUT_MS;
  return normalizeTimeoutMs(Number(raw));
}

export class ProviderClient {
  constructor(private readonly provider: string = "unknown") {}

  async post<T>(
    url: string,
    body: unknown,
    headers: Record<string, string>,
    requestedTimeoutMs: number = readTimeoutMs(),
  ): Promise<T> {
    const timeoutMs = normalizeTimeoutMs(requestedTimeoutMs);
    const signal = AbortSignal.timeout(timeoutMs);

    try {
      const response = await fetch(url, {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          ...headers,
        },

        body: JSON.stringify(body),

        signal,
      });

      if (!response.ok) {
        throw new ProviderError(
          this.provider,
          `Provider request failed: ${response.status}`,
        );
      }

      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof ProviderError) throw error;

      if (signal.aborted) {
        throw new ProviderError(
          this.provider,
          `Provider request timed out after ${timeoutMs}ms`,
        );
      }

      // The URL can carry a key (Gemini), so the original error is not echoed.
      throw new ProviderError(this.provider, "Provider request failed");
    }
  }
}
