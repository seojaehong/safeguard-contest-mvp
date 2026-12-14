import type { Metadata } from "next";
import { LaunchShell } from "@/components/LaunchShell";
import { AccountPanel } from "@/components/AccountPanel";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "내 계정 | SafeClaw",
  robots: { index: false, follow: false }
};

export default function AccountPage() {
  return <LaunchShell title="내 계정" width="narrow"><AccountPanel ledgerEnabled={riskLedgerEnabled(process.env)} /></LaunchShell>;
}
