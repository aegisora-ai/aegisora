import type { ProviderFinishReason } from "./base-provider";

import type {
  AnthropicMessagesResponse,
  GeminiGenerateContentResponse,
  OpenAIChatCompletionResponse,
} from "./provider-responses";

/**
 * Also used for the OpenAI-compatible APIs (Groq, LiteLLM).
 */
export function openAIFinishReason(
  result: OpenAIChatCompletionResponse,
): ProviderFinishReason | undefined {
  const choice = result?.choices?.[0];

  // A refusal is reported with finish_reason "stop".
  if (choice?.message?.refusal) return "content_filter";

  switch (choice?.finish_reason) {
    case undefined:
    case null:
      return undefined;
    case "stop":
      return "stop";
    case "length":
      return "length";
    case "content_filter":
      return "content_filter";
    default:
      return "other";
  }
}

export function anthropicFinishReason(
  result: AnthropicMessagesResponse,
): ProviderFinishReason | undefined {
  switch (result?.stop_reason) {
    case undefined:
    case null:
      return undefined;
    case "end_turn":
    case "stop_sequence":
      return "stop";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "length";
    case "refusal":
      return "content_filter";
    default:
      return "other";
  }
}

export function geminiFinishReason(
  result: GeminiGenerateContentResponse,
): ProviderFinishReason | undefined {
  // A blocked prompt has no candidates.
  if (result?.promptFeedback?.blockReason) return "content_filter";

  switch (result?.candidates?.[0]?.finishReason) {
    case undefined:
    case null:
      return undefined;
    case "STOP":
      return "stop";
    case "MAX_TOKENS":
      return "length";
    case "SAFETY":
    case "RECITATION":
    case "BLOCKLIST":
    case "PROHIBITED_CONTENT":
    case "SPII":
      return "content_filter";
    default:
      return "other";
  }
}
