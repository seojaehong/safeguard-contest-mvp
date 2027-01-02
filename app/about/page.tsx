import type { Metadata } from "next";

import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";
import { guestPreviewText } from "@/lib/risk-ledger-faq";
import brand from "@/components/BrandPage.module.css";
import { BrandDoor, BrandPoster } from "@/components/BrandPoster";
import { LaunchHeader, LaunchFooter } from "@/components/LaunchShell";
import shell from "@/components/LaunchShell.module.css";

// 261213 — 누가 만들었는지 검색엔진·AI 검색이 알 수 있게 소개 화면을 둔다.
// 사업자 등록 전이라 운영 주체 표기는 처리방침과 같이 「SafeClaw」로 둔다(261127 결정).
// The operator biography follows the specific exception in AGENTS.md.
export const dynamic = "force-dynamic";

const DESCRIPTION =
  "SafeClaw는 사업장에서 쓰던 위험성평가표를 점검하고 근로자 참여와 결과 공유 기록을 남길 수 있는 도구입니다.";

export const metadata: Metadata = {
  title: "SafeClaw 소개",
  description: DESCRIPTION,
  alternates: { canonical: "https://www.safeclaw.kr/about" },
  openGraph: {
    title: "SafeClaw 소개",
    description: DESCRIPTION,
    url: "https://www.safeclaw.kr/about",
    siteName: "SafeClaw",
    locale: "ko_KR",
    type: "website"
  }
};

const ORGANIZATION_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "SafeClaw",
  alternateName: "세이프클로",
  url: "https://www.safeclaw.kr",
  logo: "https://www.safeclaw.kr/brand/Wordmark.svg",
  description: DESCRIPTION,
  founder: { "@type": "Person", name: "서재홍" },
  award: "제5회 고용노동 공공데이터·인공지능 활용 공모전 장려상(2026)"
};

export default function AboutPage() {
  return (
    <div className="public-home">
      <a className="skip-link" href="#main">본문으로 바로가기</a>
      <div className={shell.frame}>
        <LaunchHeader />
        <main id="main" tabIndex={-1} className={brand.page}>
          <div>
            <BrandPoster tone="deep" photo="/home/meet.webp" width={1800} height={1012} focus="60% 20%"><h1><span>세이프클로는</span> 이런 서비스예요</h1></BrandPoster>
            <div className={brand.doors}>
              <BrandDoor tone="first" href="/tools/risk-ledger">위험성평가표 시작하기</BrandDoor>
              <BrandDoor tone="other" href="/factory">제조업 6+1 사전점검</BrandDoor>
            </div>
          </div>
          <section className={brand.show}><h2>사업장에서 쓰던 위험성평가표를 점검하고, 근로자 참여와 결과 공유 기록을 남기는 도구예요.</h2></section>
          {riskLedgerEnabled(process.env) && <section className={brand.split} aria-labelledby="about-what">
            <h2 id="about-what">하는 일</h2>
            <dl className={brand.faq}>
              <dt>처음 만드는 평가표</dt>
              <dd>{guestPreviewText()}</dd>
              <dt>우리 사업장의 평가표</dt>
              <dd>내 엑셀 점검·저장·내려받기는 로그인 후에 할 수 있습니다. 평가표를 회차별로 확정해 기록을 남깁니다.</dd>
            </dl>
          </section>}
          <section className={brand.split} aria-labelledby="about-who">
            <h2 id="about-who">만든 사람</h2>
            <div className={brand.faq}>
              <p>서재홍 노무사가 2012년부터 사업장에서 노동·안전 실무를 하며 만들었습니다. 엑셀에만 남아 있던 위험성평가 결과를 현장에서 함께 살펴보고 공유할 수 있도록 돕고 싶었습니다.</p>
              <ul>
                <li>숭실대학교 안전융합대학원 안전환경융합공학과 석사(2024년 2월)</li>
                <li>제5회 고용노동 공공데이터·인공지능 활용 공모전 장려상(2026년 7월, 고용노동부)</li>
                <li>스파크랩 1기 프로그램 참여</li>
              </ul>
            </div>
          </section>
          <p className={brand.credit}>작업자 사진은 AI로 만든 이미지예요.</p>
        </main>
        <LaunchFooter />
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION_JSON_LD) }} />
    </div>
  );
}
