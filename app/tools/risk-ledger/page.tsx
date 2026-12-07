import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { LaunchShell } from "@/components/LaunchShell";
import industryOptions from "@/lib/risk-v0/first-time/industry-options.json";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-api";

export const metadata: Metadata = {
  title: "위험성평가표 | SafeClaw",
  description: "회사 위험성평가 서식(xlsx)을 올려 평가표에 묶고, 같은 서식으로 다시 내려받습니다.",
  robots: { index: false, follow: false }
};

// 기능 플래그(SAFECLAW_RISK_LEDGER_ENABLED=true) 뒤 화면. 꺼져 있으면 경로가 없는 것과 같다.
export const dynamic = "force-dynamic";

export default function RiskLedgerPage() {
  if (!riskLedgerEnabled(process.env)) notFound();
  return (
    <LaunchShell
      title="위험성평가표를 처음 만들거나, 쓰던 표를 점검합니다."
      description="업종에 맞는 초안을 보거나, 쓰던 서식(xlsx)을 올려 고칠 칸을 점검받습니다."
    >
      <RiskLedgerWorkspace guestEnabled={process.env.SAFECLAW_FIRST_TIME_GUEST === "true"} industries={process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true" ? industryOptions : undefined} />
    </LaunchShell>
  );
}
