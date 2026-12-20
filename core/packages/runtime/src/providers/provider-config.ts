export interface ProviderConfig {
  provider: "openai" | "anthropic" | "gemini" | "groq" | "litellm";

  apiKey?: string;

  defaultModel: string;
}

export const providerConfigs: ProviderConfig[] = [
  {
    provider: "openai",
    get apiKey() {
      return process.env.OPENAI_API_KEY;
    },
    defaultModel: "gpt-4.1-mini",
  },

  {
    provider: "anthropic",
    get apiKey() {
      return process.env.ANTHROPIC_API_KEY;
    },
    defaultModel: "claude-3-5-sonnet",
  },

  {
    provider: "gemini",
    get apiKey() {
      return process.env.GEMINI_API_KEY;
    },
    defaultModel: "gemini-2.5-flash",
  },

  {
    provider: "groq",
    get apiKey() {
      return process.env.GROQ_API_KEY;
    },
    defaultModel: "openai/gpt-oss-20b",
  },

  {
    provider: "litellm",
    get apiKey() {
      return process.env.LITELLM_API_KEY;
    },
    // A LiteLLM proxy model alias; empty means the caller must pass request.model.
    get defaultModel() {
      return process.env.AEGISORA_LITELLM_DEFAULT_MODEL?.trim() ?? "";
    },
  },
];
