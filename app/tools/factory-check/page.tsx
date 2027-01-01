import type { Metadata } from "next";

import { FactoryCheck } from "@/components/FactoryCheck";
import { LaunchShell } from "@/components/LaunchShell";
import { koreanToday } from "@/lib/factory-check/result";
import { SAFECLAW_OG_IMAGE } from "@/lib/og-image";

const TITLE = "제조업 6+1 사전점검 | SafeClaw";
const DESCRIPTION =
  "50인 미만 공장에서 크레인·지게차·화물차·정비 작업 등 7가지 위험을 스스로 확인하고, 고칠 일을 정리해 인쇄해요. 로그인 없이 무료예요.";
const URL = "https://www.safeclaw.kr/tools/factory-check";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL, siteName: "SafeClaw", locale: "ko_KR", type: "website", images: [SAFECLAW_OG_IMAGE] },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: [SAFECLAW_OG_IMAGE.url] },
};

export const dynamic = "force-dynamic";

export default function FactoryCheckPage() {
  return (
    <LaunchShell rebrand>
      <FactoryCheck today={koreanToday()} />
    </LaunchShell>
  );
}
