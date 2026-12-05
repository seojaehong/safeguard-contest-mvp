import Anthropic from "@anthropic-ai/sdk";
import { createLogger } from "@/lib/logger";

const log = createLogger("anthropic");

let cachedClient: Anthropic | null = null;

function getClient(apiKey = process.env.ANTHROPIC_API_KEY): Anthropic {
  if (!cachedClient || cachedClient.apiKey !== apiKey) {
    cachedClient = new Anthropic({ apiKey });
  }
  return cachedClient;
}

export function isAnthropicConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/**
 * One structured line per Claude call so prompt-cache hit rates can be observed.
 * Counts only — never the prompt, user input or key. A logging failure never blocks the response.
 */
function logUsage(model: string, label: string | undefined, usage: Anthropic.Messages.Usage | undefined): void {
  if (!usage) return;
  try {
    log.info("anthropic_usage", {
      model,
      label: label ?? null,
      input_tokens: usage.input_tokens,
      output_tokens: usage.output_tokens,
      cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
      cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
    });
  } catch {
    // Observation only.
  }
}

type AnthropicGenerationOptions = {
  maxOutputTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
  logLabel?: string;
  outputFormat?: Anthropic.Messages.JSONOutputFormat;
};

export async function createAnthropicMessage(
  model: string,
  content: Anthropic.Messages.MessageParam["content"],
  options: AnthropicGenerationOptions,
  apiKey?: string
) {
  options.signal?.throwIfAborted();
  const client = getClient(apiKey);
  const response = await client.messages.create(
    {
      model,
      max_tokens: options.maxOutputTokens,
      messages: [{ role: "user", content }],
      ...(options.outputFormat && { output_config: { format: options.outputFormat } }),
    },
    { timeout: options.timeoutMs, maxRetries: 0, signal: options.signal }
  );
  logUsage(model, options.logLabel, response.usage);
  const text = response.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("");
  if (response.stop_reason === "max_tokens") {
    log.warn("Anthropic output truncated at max_tokens", { model, maxOutputTokens: options.maxOutputTokens });
  }
  return { id: response.id, model: response.model, text, stopReason: response.stop_reason, usage: response.usage };
}

export async function generateWithAnthropic(
  model: string, prompt: string, options: AnthropicGenerationOptions
): Promise<string> {
  const response = await createAnthropicMessage(model, prompt, options);
  if (response.stopReason === "refusal") {
    throw new Error(`Anthropic refusal (model=${model})`);
  }
  if (!response.text.trim()) {
    throw new Error(`Anthropic empty response (model=${model}, stop_reason=${response.stopReason})`);
  }
  return response.text;
}
