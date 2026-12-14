import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { LaunchShell } from "@/components/LaunchShell";
import { RiskLedgerGuide } from "@/components/RiskLedgerGuide";
import { industryOptions } from "@/lib/risk-v0/first-time/industry-options";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-api";

const DESCRIPTION =
  "로그인 후 쓰던 위험성평가표(xlsx)를 올리면 확인할 칸부터 짚어 드리고, 처음이면 업종에 맞는 제안본을 보여 드려요. 지금은 무료예요.";

// 261213 — 런칭 첫 화면이므로 검색에 연다(예전엔 기능 플래그 뒤라 noindex 였다).
export const metadata: Metadata = {
  title: "위험성평가표 만들기·점검 | SafeClaw",
  description: DESCRIPTION,
  alternates: { canonical: "https://www.safeclaw.kr/tools/risk-ledger" },
  openGraph: {
    title: "위험성평가표 만들기·점검 | SafeClaw",
    description: DESCRIPTION,
    url: "https://www.safeclaw.kr/tools/risk-ledger",
    siteName: "SafeClaw",
    locale: "ko_KR",
    type: "website"
  },
  twitter: { card: "summary", title: "위험성평가표 만들기·점검 | SafeClaw", description: DESCRIPTION }
};

// 기능 플래그(SAFECLAW_RISK_LEDGER_ENABLED=true) 뒤 화면. 꺼져 있으면 경로가 없는 것과 같다.
export const dynamic = "force-dynamic";

export default function RiskLedgerPage() {
  if (!riskLedgerEnabled(process.env)) notFound();
  return (
    <LaunchShell
      title="위험성평가표를 처음 만들거나, 쓰던 표를 점검합니다."
      description="견본과 업종별 제안본은 로그인 없이 볼 수 있습니다. 내 엑셀 점검·저장·내려받기는 로그인 후에 할 수 있습니다."
    >
      <RiskLedgerWorkspace guestEnabled={process.env.SAFECLAW_FIRST_TIME_GUEST === "true"} industries={process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true" ? industryOptions : undefined} />
      <RiskLedgerGuide />
    </LaunchShell>
  );
}
