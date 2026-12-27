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

export class OpenAIProvider extends BaseProvider {
  readonly name = "openai";

  private client = new ProviderClient("openai");

  async generate(
    request: ProviderRequest,
    context: ProviderRuntimeContext,
  ): Promise<ProviderResponse> {
    const apiKey = process.env.OPENAI_API_KEY;

    if (!apiKey) {
      throw new ProviderError(this.name, "OpenAI API key missing");
    }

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
        "https://api.openai.com/v1/chat/completions",
        {
          model: request.model,
          messages,
          // Reasoning models can reject a custom temperature and max_tokens.
          ...(request.temperature !== undefined
            ? { temperature: request.temperature }
            : {}),
          max_completion_tokens: request.maxTokens ?? 1000,
        },
        {
          Authorization: `Bearer ${apiKey}`,
        },
      );

    return this.buildResponse(
      this.name,
      request.model,
      result.choices?.[0]?.message?.content ?? "",
      this.normalizeUsage(
        result.usage?.prompt_tokens,
        result.usage?.completion_tokens,
        result.usage?.total_tokens,
      ),
    );
  }
}
