import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";
import { WorkerReportForm } from "./WorkerReportForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "위험 알리기",
  robots: { index: false, follow: false },
  referrer: "no-referrer"
};

// The link token is the URL fragment, which browsers never send. The form reads it.
export default function ParticipatePage() {
  if (!riskLedgerEnabled(process.env)) notFound();
  return <WorkerReportForm />;
}
