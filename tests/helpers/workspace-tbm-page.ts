import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { DailyTbmWorkspace } from "@/components/DailyTbmWorkspace";

const root = document.getElementById("root");
if (!root) throw new Error("Offline daily workspace root is missing");
createRoot(root).render(createElement(DailyTbmWorkspace, { initialQuestion: "" }));
