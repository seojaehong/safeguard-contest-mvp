import type { Metadata } from "next";
import { AuthCallbackClient } from "@/components/AuthCallbackClient";
import { LaunchShell } from "@/components/LaunchShell";

export const metadata: Metadata = {
  title: "로그인 처리 | SafeClaw",
  robots: { index: false, follow: false }
};

export default function AuthCallbackPage() {
  return (
    <LaunchShell width="narrow">
      <AuthCallbackClient />
    </LaunchShell>
  );
}
