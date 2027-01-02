import type { Metadata } from "next";

import { ColdCheck } from "@/components/ColdCheck";
import { LaunchShell } from "@/components/LaunchShell";
import { SAFECLAW_OG_IMAGE } from "@/lib/og-image";

const TITLE = "한파 5대 수칙 점검 | SafeClaw";
const DESCRIPTION =
  "따뜻한 옷·쉼터·물·작업시간대 조정·119 신고까지 한파 5대 수칙을 스스로 확인하고, 고칠 일을 정리해 인쇄해요. 로그인 없이 무료예요.";
const URL = "https://www.safeclaw.kr/tools/cold-check";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL, siteName: "SafeClaw", locale: "ko_KR", type: "website", images: [SAFECLAW_OG_IMAGE] },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: [SAFECLAW_OG_IMAGE.url] },
};

export default function ColdCheckPage() {
  return (
    <LaunchShell check title="한파 5대 수칙 점검" description="추운 곳에서 일하는 사람이 있는지 생각하며 답하고, 고칠 일을 정리해 인쇄해요.">
      <ColdCheck />
    </LaunchShell>
  );
}
