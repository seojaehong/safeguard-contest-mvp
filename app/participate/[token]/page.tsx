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

export default async function ParticipatePage({ params }: { params: Promise<{ token: string }> }) {
  if (!riskLedgerEnabled(process.env)) notFound();
  const { token } = await params;
  return <WorkerReportForm key={token} token={token} />;
}
