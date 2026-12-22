import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { WorkerReportForm } from "@/app/participate/[token]/WorkerReportForm";

createRoot(document.getElementById("root")!).render(createElement(WorkerReportForm, { token: "fixture" }));
