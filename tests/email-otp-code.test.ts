import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMAIL_CODE_LENGTH, normalizeEmailCode } from "@/components/AdminLoginPanel";

describe("이메일 6자리 코드 로그인(261218)", () => {
  it("붙여 넣은 공백·하이픈을 지우고 6자리까지만 받는다", () => {
    expect(EMAIL_CODE_LENGTH).toBe(6);
    expect(normalizeEmailCode(" 123 456 ")).toBe("123456");
    expect(normalizeEmailCode("123-456")).toBe("123456");
    expect(normalizeEmailCode("12345678")).toBe("123456");
    expect(normalizeEmailCode("abc")).toBe("");
  });

  it("보낸 이메일로 코드를 확인하고, 운영 세션을 맞춘 뒤 원래 화면으로 간다", () => {
    const panel = readFileSync("components/AdminLoginPanel.tsx", "utf8");
    expect(panel).toContain('verifyOtp({ email: codeSentTo.email, token: code, type: "email" })');
    expect(panel.indexOf("verifyOtp(")).toBeLessThan(panel.indexOf("syncOperatorSession(data.session.access_token)"));
    expect(panel.indexOf("syncOperatorSession(data.session.access_token)")).toBeLessThan(panel.indexOf("window.location.replace(nextPath)"));
    expect(panel).toContain('autoComplete="one-time-code"');
    expect(panel).toContain('inputMode="numeric"');
  });
});
