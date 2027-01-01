import type { ProviderRuntimeContext } from "../types/context";

import { ProviderError } from "../errors/provider-error";

export interface ProviderRequest {
  model: string;

  prompt: string;

  systemPrompt?: string;

  temperature?: number;

  maxTokens?: number;
}

/**
 * Why the model stopped, in the same terms for every provider:
 *   stop            the reply is complete
 *   length          the reply was cut off by the token limit
 *   content_filter  the provider refused, blocked or withheld content
 *   other           any other reason the provider reported
 */
export type ProviderFinishReason =
  | "stop"
  | "length"
  | "content_filter"
  | "other";

export interface ProviderResponse {
  provider: string;

  model: string;

  output: string;

  /**
   * Absent when the provider did not report a reason.
   * Anything other than "stop" means `output` may be incomplete.
   */
  finishReason?: ProviderFinishReason;

  usage?: {
    promptTokens: number;

    completionTokens: number;

    totalTokens: number;
  };
}

function emptyReplyMessage(finishReason?: ProviderFinishReason): string {
  switch (finishReason) {
    case "length":
      return "Provider reply reached the token limit before any text was produced";
    case "content_filter":
      return "Provider refused or blocked the request";
    default:
      return "Provider reply has no text content";
  }
}

export abstract class BaseProvider {
  abstract readonly name: string;

  abstract generate(
    request: ProviderRequest,
    context: ProviderRuntimeContext,
  ): Promise<ProviderResponse>;

  protected buildResponse(
    provider: string,
    model: string,
    output: string | null | undefined,
    finishReason?: ProviderFinishReason,
  ): ProviderResponse {
    // An empty reply must not pass for a successful one: the agent loop
    // would use it as tool input.
    if (typeof output !== "string" || output.trim() === "") {
      throw new ProviderError(provider, emptyReplyMessage(finishReason));
    }

    return {
      provider,

      model,

      output,

      ...(finishReason !== undefined ? { finishReason } : {}),
    };
  }
}
