import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { RiskShareRecipient } from "@/components/RiskShareRecipient";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(createElement(RiskShareRecipient));
