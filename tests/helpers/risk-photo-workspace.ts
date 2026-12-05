import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";

const root = document.getElementById("root");
if (!root) throw new Error("Offline workspace root is missing");
createRoot(root).render(createElement(RiskLedgerWorkspace));
