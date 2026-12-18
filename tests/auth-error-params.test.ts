import { describe, expect, it } from "vitest";
import { hasAuthErrorParams } from "@/lib/auth-callback";
import { signInMethod } from "@/components/AccountPanel";

describe("소셜 로그인 오류 알아보기", () => {
  it("주소 뒤나 # 뒤에 오류가 오면 오류로 본다", () => {
    expect(hasAuthErrorParams("?error=invalid_request&error_code=bad_oauth_state", "")).toBe(true);
    expect(hasAuthErrorParams("?next=%2F", "#error=access_denied&error_description=x")).toBe(true);
  });
  it("정상 콜백은 오류로 보지 않는다", () => {
    expect(hasAuthErrorParams("?code=abc&next=%2F", "")).toBe(false);
    expect(hasAuthErrorParams("", "#access_token=a&refresh_token=b")).toBe(false);
  });
});

describe("연결 계정 로그인 시각", () => {
  it("last_sign_in_at 이 멈춰 있어도 updated_at 이 가장 최근이면 그 방법을 보여 준다", () => {
    const id = (provider: string, last_sign_in_at: string, updated_at: string) => ({ provider, last_sign_in_at, updated_at }) as never;
    expect(signInMethod({ app_metadata: { provider: "email" }, identities: [
      id("email", "2026-07-05T09:45:07Z", "2026-07-05T09:45:07Z"),
      id("google", "2026-12-01T12:25:01Z", "2026-12-17T12:18:14Z"),
      id("kakao", "2026-12-01T09:02:36Z", "2026-12-18T09:58:07Z")
    ] })).toBe("카카오");
  });
});
