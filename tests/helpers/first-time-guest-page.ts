import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";

createRoot(document.getElementById("root")!).render(createElement<NonNullable<Parameters<typeof RiskLedgerWorkspace>[0]>>(RiskLedgerWorkspace, {
  guestEnabled: location.hash === "#on",
  industries: location.search.includes("industries=1") ? [{ id: "90101", label: "건물 관리", questionCount: 41 }] : undefined
}));
