import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";
import { SafeClawModuleShell } from "@/components/SafeClawModuleShell";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-api";

export const metadata: Metadata = {
  title: "위험성평가 평가표 | SafeClaw",
  description: "회사 위험성평가 서식(xlsx)을 올려 평가표에 묶고, 같은 서식으로 다시 내려받습니다.",
  robots: { index: false, follow: false }
};

// 기능 플래그(SAFECLAW_RISK_LEDGER_ENABLED=true) 뒤 화면. 꺼져 있으면 경로가 없는 것과 같다.
export const dynamic = "force-dynamic";

export default function RiskLedgerPage() {
  if (!riskLedgerEnabled(process.env)) notFound();
  return (
    <SafeClawModuleShell
      eyebrow="위험성평가 평가표"
      title="회사에서 쓰던 위험성평가표를 점검합니다."
      description="쓰던 위험성평가 서식(xlsx)을 그대로 올리면 확인할 칸을 점검하고, 확정 뒤 같은 서식으로 다시 내려받습니다."
      status="partial"
      mappedTo="서식 올리기 · 연결 확인 · 평가표 저장 · 같은 서식 내려받기 · 재업로드 ID 매칭"
      activeHref="/tools/risk-ledger"
    >
      <section className="safeclaw-module-panel">
        <RiskLedgerWorkspace />
      </section>
    </SafeClawModuleShell>
  );
}
