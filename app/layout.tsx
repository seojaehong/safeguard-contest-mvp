import "./pretendard.css";
import "./globals.css";
import type { Metadata } from "next";
import { GlobalBoundaryProbe } from "safeclaw-audit-error-escalation";
import { DeploymentFreshnessGuard } from "@/components/DeploymentFreshnessGuard";
import { SiteAnalytics } from "@/components/SiteAnalytics";

const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/u;

function currentBuildSha(): string | null {
  const value = process.env.VERCEL_GIT_COMMIT_SHA?.trim().toLowerCase();
  return value && COMMIT_SHA_PATTERN.test(value) ? value : null;
}

export const metadata: Metadata = {
  metadataBase: new URL("https://www.safeclaw.kr"),
  title: "SafeClaw | 위험성평가표 만들기·점검",
  description: "사업장에서 위험성평가표를 만들고 점검하며 근로자 참여와 결과 공유 기록을 남깁니다.",
  openGraph: {
    title: "SafeClaw | 위험성평가표 만들기·점검",
    description: "사업장에서 위험성평가표를 만들고 점검하며 근로자 참여와 결과 공유 기록을 남깁니다.",
    url: "https://www.safeclaw.kr",
    siteName: "SafeClaw",
    locale: "ko_KR",
    type: "website"
  },
  icons: {
    icon: [
      { url: "/favicon.ico?v=20270102", sizes: "16x16 32x32 48x48" },
      { url: "/favicon.svg?v=20270102", type: "image/svg+xml" }
    ]
  }
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        {/* metadata 로 넣으면 Next 가 본문 쪽으로 스트리밍할 수 있어, 소유 확인 태그(네이버·구글)는 head 에 직접 둔다. */}
        <meta name="naver-site-verification" content="24bbca214a12968a7caced4d99543443ac4722a5" />
        <meta name="google-site-verification" content="dI_ralFMG4jjHKSTIkskrlvGGBKGfHRgLsjE8b8g1dE" />
        {/* Multilingual scripts remain CDN-backed; the product face (Pretendard) is self-hosted in app/pretendard.css. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />

        {/* Noto Sans multilingual variants (below-fold /language section only) — lowest priority */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;600;700;800&family=Noto+Sans+Khmer:wght@400;600;700;800&family=Noto+Sans+Myanmar:wght@400;600;700;800&family=Noto+Sans+Thai:wght@400;600;700;800&display=swap"
        />

        {/* noscript fallback */}
        <noscript>
          {/* eslint-disable-next-line @next/next/no-page-custom-font */}
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;600;700;800&family=Noto+Sans+Khmer:wght@400;600;700;800&family=Noto+Sans+Myanmar:wght@400;600;700;800&family=Noto+Sans+Thai:wght@400;600;700;800&display=swap" />
        </noscript>
      </head>
      <body>
        <GlobalBoundaryProbe />
        <DeploymentFreshnessGuard currentBuildSha={currentBuildSha()} />
        {children}
        <SiteAnalytics />
      </body>
    </html>
  );
}
