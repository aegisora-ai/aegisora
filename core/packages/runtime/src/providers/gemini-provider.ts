import {
  BaseProvider,
  ProviderRequest,
  ProviderResponse,
} from "./base-provider";

import type { ProviderRuntimeContext } from "../types/context";

import { ProviderClient } from "./provider-client";

import { ProviderError } from "../errors/provider-error";

import type {
  GeminiGenerateContentResponse,
} from "./provider-responses";

export class GeminiProvider extends BaseProvider {
  readonly name = "gemini";

  private client = new ProviderClient("gemini");

  async generate(
    request: ProviderRequest,
    context: ProviderRuntimeContext,
  ): Promise<ProviderResponse> {
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      throw new ProviderError(this.name, "Gemini API key missing");
    }

    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/` +
      `${encodeURIComponent(request.model)}:generateContent?key=${apiKey}`;

    const result =
      await this.client.post<GeminiGenerateContentResponse>(
        url,
        {
          ...(request.systemPrompt !== undefined
            ? {
                systemInstruction: {
                  parts: [{ text: request.systemPrompt }],
                },
              }
            : {}),
          contents: [
            {
              parts: [
                {
                  text: request.prompt,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: request.temperature ?? 0.7,
            maxOutputTokens: request.maxTokens ?? 1000,
          },
        },
        {},
      );

    return this.buildResponse(
      this.name,
      request.model,
      result.candidates?.[0]?.content?.parts?.[0]?.text ?? "",
      this.normalizeUsage(
        result.usageMetadata?.promptTokenCount,
        result.usageMetadata?.candidatesTokenCount,
        result.usageMetadata?.totalTokenCount,
      ),
    );
  }
}
