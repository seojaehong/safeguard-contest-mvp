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

/** 기본 키 → 예비 키(다른 계정) 순서. 같은 키는 한 번만. */
export function anthropicKeyCandidates(
  apiKey: string | undefined,
  env: Partial<Record<"ANTHROPIC_API_KEY" | "ANTHROPIC_API_KEY_FALLBACK", string>> = process.env as Partial<Record<string, string>>
): string[] {
  const keys = [apiKey ?? env.ANTHROPIC_API_KEY, env.ANTHROPIC_API_KEY_FALLBACK]
    .map(key => key?.trim())
    .filter((key): key is string => Boolean(key));
  return [...new Set(keys)];
}

/** 그 계정 키로는 더 못 부르는 경우(크레딧 소진·키 무효·월 지출 한도 도달)만 예비 키로 넘긴다. 요청 오류·속도 제한은 넘기지 않는다. */
export function isAnthropicKeyUnusable(error: unknown): boolean {
  if (!(error instanceof Anthropic.APIError)) return false;
  if (error.status === 401 || error.status === 403) return true;
  // 직접 건 월 한도는 400, 등급 한도는 429(코드 enforced_spend_limit_reached)로 온다 — docs/en/api/rate-limits
  if (error.status === 400) return /credit balance|usage limits/i.test(error.message);
  const body = error.error as { error?: { details?: { error_code?: string } } } | undefined;
  return error.status === 429 && body?.error?.details?.error_code === "enforced_spend_limit_reached";
}

export async function createAnthropicMessage(
  model: string,
  content: Anthropic.Messages.MessageParam["content"],
  options: AnthropicGenerationOptions,
  apiKey?: string
) {
  const keys = anthropicKeyCandidates(apiKey);
  for (let index = 0; ; index += 1) {
    try {
      return await createAnthropicMessageWithKey(model, content, options, keys[index]);
    } catch (error) {
      if (index + 1 >= keys.length || !isAnthropicKeyUnusable(error)) throw error;
      log.warn("anthropic key unusable, trying fallback account", { model, status: (error as InstanceType<typeof Anthropic.APIError>).status });
    }
  }
}

async function createAnthropicMessageWithKey(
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
