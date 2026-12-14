import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { RiskFirstTimeFlow } from "@/components/RiskFirstTimeFlow";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";
import { FieldOperationsWorkspace } from "@/components/FieldOperationsWorkspace";
import type { AskResponse } from "@/lib/types";
import { AdminLoginPanel } from "@/components/AdminLoginPanel";
import { AccountPanel } from "@/components/AccountPanel";
import { LaunchShell } from "@/components/LaunchShell";
import { industryOptions as options } from "@/lib/risk-v0/first-time/industry-options";
import { readCarry } from "@/lib/risk-v0/first-time/carry";
import styles from "@/components/RiskLedgerWorkspace.module.css";
import "@/app/globals.css";

const fixture = {
  industries: location.hash === "#off" ? undefined : options,
  scope: { organizationId: "org", siteId: "site" }, busy: false,
  api: async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch("/" + path, { method, body: JSON.stringify(body) });
    if (!res.ok) {
      const error: { message?: string } = await res.json().catch(() => ({}));
      throw new Error(error.message || "요청을 완료하지 못했어요");
    }
    return res.json();
  },
  onCreated: async (cycleId: string, _summary: string, next: string) => {
    document.body.dataset.opened = cycleId + "/" + next;
  }
};
// 회원 업종판은 실제 화면처럼 「이전」으로 나가면 「처음 만들어요」 시작 버튼이 보이고, 누르면 다시 연다
function MemberFlow() {
  const [open, setOpen] = useState(true);
  const [resume, setResume] = useState(() => location.hash === "#resume"
    ? readCarry(sessionStorage, Date.now(), () => true) ?? undefined : undefined);
  return open
    // #noexit = onExit 없이 업종판을 그린다(「이전」 버튼이 없어야 한다)
    ? createElement(RiskFirstTimeFlow, { ...fixture, siteName: "합성 현장", resume, onExit: fixture.industries && location.hash !== "#noexit" ? () => { setResume(undefined); setOpen(false); } : undefined })
    : createElement("button", { type: "button", onClick: () => setOpen(true) }, "처음 만들어요");
}
async function renderPage() {
  const workspace = location.hash === "#workspace-resume";
  if (workspace) {
    const response = await fetch("/fixture-session");
    if (!response.ok) throw new Error("Missing workspace test session");
    const session: unknown = await response.json();
    const authKey = `sb-${location.hostname.split(".")[0]}-auth-token`;
    if (session) localStorage.setItem(authKey, JSON.stringify(session));
    else localStorage.removeItem(authKey);
  }
  const content = workspace && location.pathname === "/account"
    ? createElement(AccountPanel)
    : workspace && location.pathname === "/login"
    ? createElement(AdminLoginPanel)
    : workspace && location.pathname === "/field"
    ? createElement(FieldOperationsWorkspace, { data: await (await fetch("/fixture-workpack")).json() as AskResponse })
    : workspace || location.hash === "#guest"
    ? createElement<NonNullable<Parameters<typeof RiskLedgerWorkspace>[0]>>(RiskLedgerWorkspace, { guestEnabled: true, industries: new URLSearchParams(location.search).has("restaurant") ? undefined : options })
    : createElement("div", { className: styles.wrap }, createElement(MemberFlow));
  createRoot(document.getElementById("root")!).render(createElement(LaunchShell, { children: content }));
}
void renderPage();
