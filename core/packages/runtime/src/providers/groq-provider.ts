import { BaseProvider, ProviderRequest, ProviderResponse } from "./base-provider";
import type { ProviderRuntimeContext } from "../types/context";
import { ProviderClient } from "./provider-client";
import { ProviderError } from "../errors/provider-error";

interface GroqResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export class GroqProvider extends BaseProvider {
  readonly name = "groq";
  private client = new ProviderClient("groq");

  async generate(
    request: ProviderRequest,
    context: ProviderRuntimeContext,
  ): Promise<ProviderResponse> {
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
      throw new ProviderError(this.name, "Groq API key missing");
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

    const result = await this.client.post<GroqResponse>(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        model: request.model,
        messages,
        temperature: request.temperature ?? 0.7,
        max_tokens: request.maxTokens ?? 1000,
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
