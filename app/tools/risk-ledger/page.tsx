import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";
import { SafeClawModuleShell } from "@/components/SafeClawModuleShell";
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
    <SafeClawModuleShell
      eyebrow="위험성평가"
      title="위험성평가표를 처음 만들거나, 쓰던 표를 점검합니다."
      description="질문에 답해 새로 만들거나, 쓰던 서식(xlsx)을 올려 고칠 칸을 점검받습니다. 확정하면 같은 서식으로 내려받습니다."
      status="partial"
      mappedTo="새로 만들기 · 서식 올리기 · 점검 · 고치기 · 내려받기"
      activeHref="/tools/risk-ledger"
    >
      <section className="safeclaw-module-panel">
        <RiskLedgerWorkspace />
      </section>
    </SafeClawModuleShell>
  );
}
