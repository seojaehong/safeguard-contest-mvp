import type { Metadata } from "next";
import { AdminLoginPanel } from "@/components/AdminLoginPanel";
import { LaunchShell } from "@/components/LaunchShell";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "로그인 | SafeClaw",
  description: "카카오, 구글 또는 이메일 인증번호로 SafeClaw에 로그인하세요."
};

export default function LoginPage() {
  return (
    <div className="safeclaw-login-page">
      <LaunchShell width="narrow">
        <AdminLoginPanel />
      </LaunchShell>
    </div>
  );
}
