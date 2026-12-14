import type { Metadata } from "next";
import { AdminLoginPanel } from "@/components/AdminLoginPanel";
import { LaunchShell } from "@/components/LaunchShell";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "로그인 | SafeClaw",
  description: "SafeClaw 위험성평가에 로그인합니다."
};

export default function LoginPage() {
  return (
    <LaunchShell width="narrow">
      <AdminLoginPanel />
    </LaunchShell>
  );
}
