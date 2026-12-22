import { describe, expect, it } from "vitest";
import { signInMethod } from "@/components/AccountPanel";

const identity = (provider: string, last_sign_in_at?: string) => ({ provider, last_sign_in_at }) as never;

describe("내 계정 로그인 방법", () => {
  it("최초 가입 방법이 아니라 가장 최근에 로그인한 연결 계정을 보여 준다", () => {
    expect(signInMethod({ app_metadata: { provider: "email" }, identities: [
      identity("email", "2026-12-01T00:00:00Z"),
      identity("google", "2026-12-17T12:00:00Z"),
      identity("kakao", "2026-12-10T00:00:00Z")
    ] })).toBe("구글");
  });

  it("로그인 기록이 없으면 가입 방법으로, 모르는 방법이면 확인할 수 없다고 한다", () => {
    expect(signInMethod({ app_metadata: { provider: "kakao" }, identities: [identity("kakao")] })).toBe("카카오");
    expect(signInMethod({ app_metadata: {}, identities: undefined })).toBe("확인할 수 없어요");
  });
});

it("N3 labels custom:naver for both latest login and provider fallback", () => {
  expect(signInMethod({ app_metadata: { provider: "custom:naver" }, identities: [] })).toBe("네이버");
  expect(signInMethod({ app_metadata: { provider: "email" }, identities: [identity("custom:naver", "2026-12-21")] })).toBe("네이버");
});

it("custom:claude 로그인은 Claude 로 표시한다", () => {
  expect(signInMethod({ app_metadata: { provider: "custom:claude" }, identities: [] })).toBe("Claude");
  expect(signInMethod({ app_metadata: { provider: "kakao" }, identities: [identity("custom:claude", "2026-12-22")] })).toBe("Claude");
});
