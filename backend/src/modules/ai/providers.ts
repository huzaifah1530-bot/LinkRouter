/**
 * AI provider abstraction. API keys stay on the server; the app never sees them.
 *
 * - "openai": any OpenAI-compatible Chat Completions API (OpenAI, Azure-compatible gateways,
 *   OpenRouter, local servers). Set AI_BASE_URL for non-OpenAI hosts.
 * - "anthropic": the Anthropic Messages API.
 * - "none": AI features return 503.
 */
import type { Config } from "../../config.js";
import { HttpError, unavailable } from "../../errors.js";

export interface AIRequest {
  system: string;
  user: string;
  /** Upper bound on the reply length. */
  maxTokens?: number;
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  readonly enabled: boolean;
  /** Returns the model's text reply, which should be a JSON object. */
  completeJSON(request: AIRequest): Promise<string>;
}

class DisabledProvider implements AIProvider {
  readonly name = "none";
  readonly model = "";
  readonly enabled = false;
  async completeJSON(): Promise<string> {
    throw unavailable("AI generation isn't set up on this server. Use “Copy prompt for another AI” instead.");
  }
}

class OpenAICompatibleProvider implements AIProvider {
  readonly name = "openai";
  readonly enabled = true;
  constructor(
    readonly model: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly timeoutMs: number,
  ) {}

  async completeJSON(request: AIRequest): Promise<string> {
    const response = await fetch(`${this.baseURL.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.user },
        ],
        response_format: { type: "json_object" },
        max_tokens: request.maxTokens ?? 8000,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new HttpError(502, "ai_provider_error", `The AI provider returned ${response.status}`);
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new HttpError(502, "ai_provider_error", "The AI provider returned an empty reply");
    return text;
  }
}

class AnthropicProvider implements AIProvider {
  readonly name = "anthropic";
  readonly enabled = true;
  constructor(
    readonly model: string,
    private readonly apiKey: string,
    private readonly baseURL: string,
    private readonly timeoutMs: number,
  ) {}

  async completeJSON(request: AIRequest): Promise<string> {
    const response = await fetch(`${this.baseURL.replace(/\/$/, "")}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: request.maxTokens ?? 8000,
        system: request.system,
        messages: [{ role: "user", content: `${request.user}\n\nReply with the JSON object only.` }],
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new HttpError(502, "ai_provider_error", `The AI provider returned ${response.status}`);
    const data = (await response.json()) as { content?: Array<{ type: string; text?: string }> };
    const text = data.content?.filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
    if (!text) throw new HttpError(502, "ai_provider_error", "The AI provider returned an empty reply");
    return text;
  }
}

export function createAIProvider(config: Config): AIProvider {
  switch (config.AI_PROVIDER) {
    case "openai":
      return new OpenAICompatibleProvider(config.AI_MODEL, config.AI_API_KEY, config.AI_BASE_URL || "https://api.openai.com/v1", config.AI_TIMEOUT_MS);
    case "anthropic":
      return new AnthropicProvider(config.AI_MODEL, config.AI_API_KEY, config.AI_BASE_URL || "https://api.anthropic.com", config.AI_TIMEOUT_MS);
    default:
      return new DisabledProvider();
  }
}
