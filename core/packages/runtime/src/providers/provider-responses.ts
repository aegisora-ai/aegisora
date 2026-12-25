export interface OpenAIChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

export interface AnthropicMessagesResponse {
  content?: Array<{
    type: string;
    text?: string;
  }>;
}

export interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        thought?: boolean;
        text?: string;
      }>;
    };
  }>;
}
