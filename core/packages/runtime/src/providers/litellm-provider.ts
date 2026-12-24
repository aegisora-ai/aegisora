import {
  BaseProvider,
  ProviderRequest,
  ProviderResponse,
} from "./base-provider";

import type { ProviderRuntimeContext } from "../types/context";

import { ProviderClient } from "./provider-client";

import { ProviderError } from "../errors/provider-error";

import type {
  OpenAIChatCompletionResponse,
} from "./provider-responses";

/**
 * Routes provider calls through a LiteLLM proxy
 * (https://docs.litellm.ai/docs/simple_proxy) over its
 * OpenAI-compatible /v1/chat/completions endpoint.
 *
 * Model switching and fallbacks live in the proxy config;
 * request.model is the proxy's model alias.
 *
 * Config (read on every call):
 *   AEGISORA_LITELLM_BASE_URL       proxy URL, e.g. http://localhost:4000 (required)
 *   LITELLM_API_KEY                 proxy virtual key (optional)
 *   AEGISORA_LITELLM_DEFAULT_MODEL  alias used when request.model is absent
 *   AEGISORA_PROVIDER_TIMEOUT_MS    request timeout (see ProviderClient)
 *
 * Run the proxy at litellm >= 1.83.0: 1.82.7 and 1.82.8 on PyPI
 * were malicious releases.
 */
export class LiteLLMProvider extends BaseProvider {
  readonly name = "litellm";

  private client = new ProviderClient("litellm");

  async generate(
    request: ProviderRequest,
    context: ProviderRuntimeContext,
  ): Promise<ProviderResponse> {
    const endpoint = this.resolveEndpoint();

    if (typeof request.model !== "string" || request.model.trim() === "") {
      throw new ProviderError(this.name, "LiteLLM model alias missing");
    }

    const apiKey = process.env.LITELLM_API_KEY;

    const messages = [
      ...(request.systemPrompt !== undefined
        ? [{ role: "system" as const, content: request.systemPrompt }]
        : []),
      {
        role: "user" as const,
        content: request.prompt,
      },
    ];

    const result =
      await this.client.post<OpenAIChatCompletionResponse>(
        endpoint,
        {
          model: request.model,
          messages,
          // By default LiteLLM errors if the model does not support temperature.
          ...(request.temperature !== undefined
            ? { temperature: request.temperature }
            : {}),
          max_tokens: request.maxTokens ?? 1000,
        },
        apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      );

    const output = result?.choices?.[0]?.message?.content;

    if (typeof output !== "string") {
      throw new ProviderError(this.name, "LiteLLM response has no message content");
    }

    return this.buildResponse(this.name, request.model, output);
  }

  private resolveEndpoint(): string {
    const raw = process.env.AEGISORA_LITELLM_BASE_URL?.trim();

    if (!raw) {
      throw new ProviderError(this.name, "LiteLLM base URL missing");
    }

    let base: URL;
    try {
      base = new URL(raw);
    } catch {
      throw new ProviderError(this.name, "LiteLLM base URL is invalid");
    }

    if (base.protocol !== "http:" && base.protocol !== "https:") {
      throw new ProviderError(this.name, "LiteLLM base URL must be http or https");
    }

    if (base.username || base.password) {
      throw new ProviderError(this.name, "LiteLLM base URL must not contain credentials");
    }

    base.search = "";
    base.hash = "";
    base.pathname = `${base.pathname.replace(/\/+$/, "")}/v1/chat/completions`;

    return base.href;
  }
}
