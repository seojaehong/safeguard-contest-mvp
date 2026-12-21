import { describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { anthropicKeyCandidates, isAnthropicKeyUnusable } from "@/lib/anthropic-client";

const apiError = (status: number, message: string) =>
  Anthropic.APIError.generate(status, { type: "error", error: { type: "invalid_request_error", message } }, message, new Headers());

describe("두 계정 키 폴백", () => {
  it("기본 키 다음에 예비 키를 쓰고, 같은 키는 한 번만 쓴다", () => {
    expect(anthropicKeyCandidates("a", { ANTHROPIC_API_KEY: "a", ANTHROPIC_API_KEY_FALLBACK: "b" })).toEqual(["a", "b"]);
    expect(anthropicKeyCandidates(undefined, { ANTHROPIC_API_KEY: "a", ANTHROPIC_API_KEY_FALLBACK: " a " })).toEqual(["a"]);
    expect(anthropicKeyCandidates(undefined, { ANTHROPIC_API_KEY: "a" })).toEqual(["a"]);
  });
  it("크레딧 부족·인증 실패·월 지출 한도 도달만 예비 키로 넘긴다", () => {
    expect(isAnthropicKeyUnusable(apiError(400, "Your credit balance is too low to access the Anthropic API."))).toBe(true);
    expect(isAnthropicKeyUnusable(apiError(401, "invalid x-api-key"))).toBe(true);
    expect(isAnthropicKeyUnusable(apiError(400, "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."))).toBe(true);
    const tierCap = { type: "error", error: { type: "rate_limit_error", message: "You have reached your API usage limits: ...", details: { error_code: "enforced_spend_limit_reached" } } };
    expect(isAnthropicKeyUnusable(Anthropic.APIError.generate(429, tierCap, undefined, new Headers()))).toBe(true);
    expect(isAnthropicKeyUnusable(apiError(400, "messages: field required"))).toBe(false);
    expect(isAnthropicKeyUnusable(apiError(429, "rate limited"))).toBe(false);
    expect(isAnthropicKeyUnusable(new Error("timeout"))).toBe(false);
  });
});
