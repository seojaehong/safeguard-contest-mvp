import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeGuardCommandCenter } from "@/components/SafeGuardCommandCenter";
import { fieldExamples } from "@/lib/field-examples";
import "@/app/globals.css";

createRoot(document.getElementById("root")!).render(createElement(SafeGuardCommandCenter, {
  examples: fieldExamples, initialScenarioId: fieldExamples[0].id, initialQuestion: "", autoGenerate: false
}));
