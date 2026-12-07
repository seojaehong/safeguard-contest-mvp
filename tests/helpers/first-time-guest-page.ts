import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";

createRoot(document.getElementById("root")!).render(createElement<{ guestEnabled: boolean }>(RiskLedgerWorkspace, {
  guestEnabled: location.hash === "#on"
}));
