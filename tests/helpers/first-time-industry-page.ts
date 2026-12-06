import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { RiskFirstTimeFlow } from "@/components/RiskFirstTimeFlow";
import { LaunchShell } from "@/components/LaunchShell";
import options from "@/lib/risk-v0/first-time/industry-options.json";
import styles from "@/components/RiskLedgerWorkspace.module.css";
import "@/app/globals.css";

const fixture = {
  industries: location.hash === "#off" ? undefined : options,
  scope: { organizationId: "org", siteId: "site" }, busy: false,
  api: async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch("/" + path, { method, body: JSON.stringify(body) });
    if (!res.ok) throw new Error("요청을 완료하지 못했어요");
    return res.json();
  },
  onCreated: async (cycleId: string, _summary: string, next: string) => {
    document.body.dataset.opened = cycleId + "/" + next;
  }
};
createRoot(document.getElementById("root")!).render(createElement(LaunchShell, {
  children: createElement("div", { className: styles.wrap }, createElement(RiskFirstTimeFlow, fixture))
}));
