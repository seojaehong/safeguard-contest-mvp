import { createElement } from "react";
import { createRoot } from "react-dom/client";
import "@/app/globals.css";
import AuthCallbackPage from "@/app/auth/callback/page";
import { AccountPanel } from "@/components/AccountPanel";
import { LaunchShell } from "@/components/LaunchShell";
import { getBrowserSupabaseClient } from "@/lib/public-home-account";

if ("__THROW_IDENTITY_LOOKUP" in globalThis) {
  getBrowserSupabaseClient()!.auth.getUserIdentities = async () => {
    throw new Error("member@example.test synthetic-token");
  };
}

// 내 계정 화면과 로그인 콜백 화면만 그린다(계정 연결 시험용)
createRoot(document.getElementById("root")!).render(location.pathname === "/auth/callback"
  ? createElement(AuthCallbackPage)
  : createElement(LaunchShell, { title: "내 계정", children: createElement(AccountPanel) }));
