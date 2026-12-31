import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { WorkerReportForm } from "@/app/participate/WorkerReportForm";

createRoot(document.getElementById("root")!).render(createElement(WorkerReportForm));
