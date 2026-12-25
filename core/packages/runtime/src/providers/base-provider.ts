import type { ProviderRuntimeContext } from "../types/context";

export interface ProviderRequest {
  model: string;

  prompt: string;

  systemPrompt?: string;

  temperature?: number;

  maxTokens?: number;
}

export interface ProviderResponse {
  provider: string;

  model: string;

  output: string;

  usage?: {
    promptTokens: number;

    completionTokens: number;

    totalTokens: number;
  };
}

export abstract class BaseProvider {
  abstract readonly name: string;

  abstract generate(
    request: ProviderRequest,
    context: ProviderRuntimeContext,
  ): Promise<ProviderResponse>;

  protected normalizeUsage(
    promptTokens?: number,
    completionTokens?: number,
    totalTokens?: number,
  ): ProviderResponse["usage"] {
    if (
      promptTokens === undefined &&
      completionTokens === undefined &&
      totalTokens === undefined
    ) {
      return undefined;
    }

    const prompt =
      typeof promptTokens === "number" &&
      Number.isSafeInteger(promptTokens) &&
      promptTokens >= 0
        ? promptTokens
        : 0;

    const completion =
      typeof completionTokens === "number" &&
      Number.isSafeInteger(completionTokens) &&
      completionTokens >= 0
        ? completionTokens
        : 0;

    const computedTotal = prompt + completion;
    const total =
      typeof totalTokens === "number" &&
      Number.isSafeInteger(totalTokens) &&
      totalTokens >= 0 &&
      totalTokens === computedTotal
        ? totalTokens
        : computedTotal;

    return {
      promptTokens: prompt,
      completionTokens: completion,
      totalTokens: total,
    };
  }

  protected buildResponse(
    provider: string,
    model: string,
    output: string,
    usage?: ProviderResponse["usage"],
  ): ProviderResponse {
    return {
      provider,

      model,

      output,

      ...(usage !== undefined ? { usage } : {}),
    };
  }
}
