import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { guestAccessText } from "@/lib/risk-ledger-faq";
import { FactoryPromo } from "@/components/FactoryPromo";
import { factoryPromoOpen, koreanToday } from "@/lib/factory-check/result";
import { LaunchShell } from "@/components/LaunchShell";
import { RiskLedgerGuide } from "@/components/RiskLedgerGuide";
import { industryOptions } from "@/lib/risk-v0/first-time/industry-options";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";
import { SAFECLAW_OG_IMAGE } from "@/lib/og-image";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-api";

const DESCRIPTION =
  "로그인 후 쓰던 위험성평가표 엑셀(xlsx) 양식을 올리면 확인할 칸부터 짚어 드리고, 처음이면 업종에 맞는 제안본을 보여 드려요. 지금은 무료예요.";

// 261213 — 런칭 첫 화면이므로 검색에 연다(예전엔 기능 플래그 뒤라 noindex 였다).
export const metadata: Metadata = {
  title: "위험성평가표 양식 만들기·점검(엑셀) | SafeClaw",
  description: DESCRIPTION,
  alternates: { canonical: "https://www.safeclaw.kr/tools/risk-ledger" },
  openGraph: {
    title: "위험성평가표 양식 만들기·점검(엑셀) | SafeClaw",
    description: DESCRIPTION,
    url: "https://www.safeclaw.kr/tools/risk-ledger",
    siteName: "SafeClaw",
    locale: "ko_KR",
    type: "website",
    images: [SAFECLAW_OG_IMAGE]
  },
  twitter: {
    card: "summary_large_image",
    title: "위험성평가표 양식 만들기·점검(엑셀) | SafeClaw",
    description: DESCRIPTION,
    images: [SAFECLAW_OG_IMAGE.url]
  }
};

// 기능 플래그(SAFECLAW_RISK_LEDGER_ENABLED=true) 뒤 화면. 꺼져 있으면 기존 작성 화면으로 연결한다.
export const dynamic = "force-dynamic";

export default function RiskLedgerPage() {
  if (!riskLedgerEnabled(process.env)) redirect("/?composer=1");
  const today = koreanToday();
  return (
    <LaunchShell
      title="위험성평가표 만들기·점검"
      description={guestAccessText()}
    >
      <RiskLedgerWorkspace promo={<FactoryPromo today={today} />} guestEnabled={process.env.SAFECLAW_FIRST_TIME_GUEST === "true"} industries={process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true" ? industryOptions : undefined} />
      {!factoryPromoOpen(today) && <p>50인 미만 공장이라면 <Link prefetch={false} href="/tools/factory-check">제조업 6+1 사전점검</Link>도 로그인 없이 해 보세요.</p>}
      <RiskLedgerGuide />
    </LaunchShell>
  );
}
