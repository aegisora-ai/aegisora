import { ProviderError } from "../errors/provider-error";

/**
 * Config (read on every call):
 *   AEGISORA_PROVIDER_TIMEOUT_MS  request timeout in ms (default 30000)
 */
export const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;

function readTimeoutMs(): number {
  const raw = process.env.AEGISORA_PROVIDER_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_PROVIDER_TIMEOUT_MS;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0
    ? value
    : DEFAULT_PROVIDER_TIMEOUT_MS;
}

export class ProviderClient {
  constructor(private readonly provider: string = "unknown") {}

  async post<T>(
    url: string,
    body: unknown,
    headers: Record<string, string>,
    timeoutMs: number = readTimeoutMs(),
  ): Promise<T> {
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
