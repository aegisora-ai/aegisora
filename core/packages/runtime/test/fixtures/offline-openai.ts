/**
 * Offline OpenAI stand-in for tests that run the real agent loop.
 *
 * AgentExecutor always calls the "openai" provider. A missing
 * OPENAI_API_KEY now throws ProviderError (fail closed), so tests
 * that run without a key import this module for a deterministic
 * response. With a real key set, nothing is stubbed.
 */

if (!process.env.OPENAI_API_KEY) {
  process.env.OPENAI_API_KEY = "offline-test-key";

  const realFetch = globalThis.fetch;

  globalThis.fetch = (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => {
    const url = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;

    if (url !== "https://api.openai.com/v1/chat/completions") {
      return realFetch(input, init);
    }

    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "offline test output" } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
}

export {};
