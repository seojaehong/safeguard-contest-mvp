import type { Metadata } from "next";

import { FactoryPromoPage } from "@/components/FactoryPromoPage";
import { LaunchShell } from "@/components/LaunchShell";
import { koreanToday } from "@/lib/factory-check/result";

const TITLE = "50인 미만 공장, 제조업 6+1 사전점검 무료로 하기 | SafeClaw";
const DESCRIPTION =
  "그림을 보고 답하면 점검 기록과 개선 계획, 위험성평가표 초안까지 엑셀로 나와요. 로그인 없이 무료예요.";
const URL = "https://www.safeclaw.kr/factory";
const IMAGE = { url: "/factory/og.png", width: 1200, height: 630, alt: "제조업 6+1 사전점검. 위험성평가, 쉽네." };

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL, siteName: "SafeClaw", locale: "ko_KR", type: "website", images: [IMAGE] },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: [IMAGE.url] },
};

export const dynamic = "force-dynamic";

export default function FactoryPage() {
  return (
    <LaunchShell rebrand>
      <FactoryPromoPage today={koreanToday()} />
    </LaunchShell>
  );
}
