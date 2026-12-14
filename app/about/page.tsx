import type { Metadata } from "next";

import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";
import { guestPreviewText } from "@/lib/risk-ledger-faq";
import { LaunchHeader, LaunchFooter } from "@/components/LaunchShell";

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
  logo: "https://www.safeclaw.kr/brand/ClawMark.svg",
  description: DESCRIPTION,
  founder: { "@type": "Person", name: "서재홍" },
  award: "제5회 고용노동 공공데이터·인공지능 활용 공모전 장려상(2026)"
};

export default function AboutPage() {
  return (
    <div className="public-home">
      <a className="skip-link" href="#main">본문으로 바로가기</a>
      <LaunchHeader />
      <main id="main" tabIndex={-1}>
        <section className="landing-hero">
          <div className="landing-container hero-copy">
            <p className="hero-tag">만든 사람과 서비스</p>
            <h1 className="hero-title">SafeClaw 소개</h1>
            <p className="hero-desc">{DESCRIPTION}</p>
            <a className="btn-primary" href="/tools/risk-ledger">위험성평가표 시작하기</a>
          </div>
        </section>
        {riskLedgerEnabled(process.env) && <section className="landing-section landing-container" aria-labelledby="about-what">
          <h2 className="section-heading" id="about-what">하는 일</h2>
          <div className="features-grid">
            <article className="feature-card">
              <h3 className="feature-title">처음 만드는 평가표</h3>
              <p className="feature-body">{guestPreviewText()}</p>
            </article>
            <article className="feature-card">
              <h3 className="feature-title">우리 사업장의 평가표</h3>
              <p className="feature-body">내 엑셀 점검·저장·내려받기는 로그인 후에 할 수 있습니다. 평가표를 회차별로 확정해 기록을 남깁니다.</p>
            </article>
          </div>
        </section>}
        <section className="landing-section" aria-labelledby="about-who">
          <div className="landing-container faq-layout">
            <h2 className="section-heading" id="about-who">만든 사람</h2>
            <div>
              <p className="hero-desc">서재홍 노무사가 2012년부터 사업장에서 노동·안전 실무를 하며 만들었습니다. 엑셀에만 남아 있던 위험성평가 결과를 현장에서 함께 살펴보고 공유할 수 있도록 돕고 싶었습니다.</p>
              <ul className="flow-list">
                <li className="flow-step">숭실대학교 안전융합대학원 안전환경융합공학과 석사(2024년 2월)</li>
                <li className="flow-step">제5회 고용노동 공공데이터·인공지능 활용 공모전 장려상(2026년 7월, 고용노동부)</li>
                <li className="flow-step">스파크랩 1기 프로그램 참여</li>
              </ul>
            </div>
          </div>
        </section>
      </main>
      <LaunchFooter />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION_JSON_LD) }} />
    </div>
  );
}
