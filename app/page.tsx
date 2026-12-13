import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { PublicHomeAccountLink } from "@/components/PublicHomeAccountLink";
import { SafeClawLanding } from "@/components/SafeClawLanding";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { SAFECLAW_OG_IMAGE } from "@/lib/og-image";
import { RISK_LEDGER_FAQ } from "@/lib/risk-ledger-faq";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";

export const dynamic = "force-dynamic";

const TITLE = "위험성평가표 점검·작성 — 쓰던 서식 그대로 | SafeClaw";
const DESCRIPTION =
  "쓰던 위험성평가표(엑셀)를 올리면 확인할 칸을 표시해 같은 서식으로 돌려 드립니다. 업종을 고르면 제안 평가표에서 시작하고, 참여·공유 기록 자료까지 만듭니다.";

const WEBSITE_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "SafeClaw",
  url: "https://www.safeclaw.kr"
};

const landingMetadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: {
    canonical: "/"
  },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: "/",
    type: "website",
    locale: "ko_KR",
    siteName: "SafeClaw",
    images: [SAFECLAW_OG_IMAGE]
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [SAFECLAW_OG_IMAGE.url]
  },
  robots: {
    index: true,
    follow: true
  }
};

type HomeProps = { searchParams: Promise<{ q?: string; scenario?: string; composer?: string }> };

function showComposer(enabled: boolean, composer?: string) {
  return !enabled && composer === "1";
}

export async function generateMetadata({ searchParams }: HomeProps): Promise<Metadata> {
  // The legacy composer inherits the original document metadata from app/layout.tsx.
  return showComposer(riskLedgerEnabled(process.env), (await searchParams).composer) ? {} : landingMetadata;
}

const FEATURES = [
  {
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <rect x="2.25" y="2.75" width="13.5" height="12.5" rx="1.25" stroke="currentColor" strokeWidth="1.5"/>
        <path d="M2.25 6.75H15.75M6.75 6.75V15.25M11.25 6.75V15.25" stroke="currentColor" strokeWidth="1.5"/>
      </svg>
    ),
    title: "쓰던 서식 그대로",
    body: "엑셀 평가표를 올리면 칸 구조를 그대로 두고, 같은 서식으로 다시 내려받습니다."
  },
  {
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <rect x="3" y="2.25" width="9.5" height="11.5" rx="1.25" stroke="currentColor" strokeWidth="1.5"/>
        <path d="M5.75 6H9.75M5.75 8.75H9.75M5.75 11.5H8.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
        <path d="M12.5 5.25H14C14.69 5.25 15.25 5.81 15.25 6.5V14.5C15.25 15.19 14.69 15.75 14 15.75H6.5C5.81 15.75 5.25 15.19 5.25 14.5V13.75" stroke="currentColor" strokeWidth="1.5"/>
      </svg>
    ),
    title: "확인할 칸 표시",
    body: "위험요인·감소대책·담당·기한 가운데 비어 있거나 다시 볼 칸을 표시합니다."
  },
  {
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <path d="M4 2.25H10.75L14.25 5.75V14.5C14.25 15.19 13.69 15.75 13 15.75H4C3.31 15.75 2.75 15.19 2.75 14.5V3.5C2.75 2.81 3.31 2.25 4 2.25Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
        <path d="M10.5 2.25V6H14.25" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
        <path d="M5.5 9.25H11.5M5.5 12H11.5M8.5 9.25V13.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
    ),
    title: "처음이면 제안 평가표부터",
    body: "업종을 고르면 흔한 작업과 위험요인을 담은 평가표를 제안합니다. 빼고 더해 확정합니다."
  },
  {
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
        <path d="M4 2.25H10.75L14.25 5.75V14.5C14.25 15.19 13.69 15.75 13 15.75H4C3.31 15.75 2.75 15.19 2.75 14.5V3.5C2.75 2.81 3.31 2.25 4 2.25Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
        <path d="M10.5 2.25V6H14.25" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
        <path d="M8.5 8.5V13M8.5 13L6.25 10.75M8.5 13L10.75 10.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    ),
    title: "참여·공유 기록까지",
    body: "확정한 평가표로 회의 자료·전파본·교육 교안·TBM 자료를 만들고, 근로자 참여와 결과 공유 기록을 남깁니다."
  }
] as const;

const STEPS = [
  "쓰던 평가표를 올리거나, 업종을 골라 제안 평가표를 받습니다.",
  "표시된 칸을 확인하고 고친 뒤 회차를 확정합니다.",
  "같은 서식의 엑셀과 공유·교육 자료를 내려받고, 다음 회차로 이어 씁니다."
] as const;

function AssessmentSample() {
  return (
    <div className="specimen-stage">
      <article className="form-sheet" aria-label="위험성평가표 작성 예시">
        <header className="sheet-head">
          <div className="sheet-title-group">
            <div className="sheet-title-row">
              <span className="sheet-title"><strong>위험성평가표</strong></span>
              <span className="sheet-sample-tag">합성 예시</span>
            </div>
            <div className="sheet-meta">
              <span className="sheet-meta-item"><strong>공정</strong> 입출고·포장(예시)</span>
              <span className="sheet-meta-item"><strong>평가일</strong> 2026.12.10</span>
            </div>
          </div>
          <div className="sign-box" role="group" aria-label="확인 서명란 예시">
            <div className="sign-box-col">
              <div className="sign-box-label">작성</div>
              <div className="sign-box-slot"></div>
            </div>
            <div className="sign-box-col">
              <div className="sign-box-label">확인</div>
              <div className="sign-box-slot"></div>
            </div>
          </div>
        </header>

        <table className="assessment-table" aria-label="위험성평가표 합성 예시">
          <colgroup>
            <col className="col-task" />
            <col className="col-hazard" />
            <col className="col-risk" />
            <col className="col-measure" />
            <col className="col-owner" />
            <col className="col-due" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">작업</th>
              <th scope="col">위험요인</th>
              <th scope="col" className="col-center">위험성</th>
              <th scope="col">감소대책</th>
              <th scope="col" className="col-center">담당</th>
              <th scope="col" className="col-center">기한</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-label="작업">
                <span className="cell-task-main">원자재 입고</span>
                <span className="cell-task-sub">지게차 운반</span>
              </td>
              <td data-label="위험요인">지게차 후진 시 보행자 충돌</td>
              <td data-label="위험성" className="cell-num">
                <span className="risk-calc">높음</span>
              </td>
              <td data-label="감소대책">보행 통로 분리 및 후진 <span className="keep-dot">경광등·</span>유도자 배치</td>
              <td data-label="담당" className="cell-owner">입고담당</td>
              <td data-label="기한" className="cell-date">2026.<wbr />12.15</td>
            </tr>
            <tr>
              <td data-label="작업">
                <span className="cell-task-main">포장</span>
                <span className="cell-task-sub">절단기 작업</span>
              </td>
              <td data-label="위험요인">절단날 접촉으로 인한 손가락 베임</td>
              <td data-label="위험성" className="cell-num">
                <span className="risk-calc">높음</span>
              </td>
              <td data-label="감소대책" className="cell-revise">
                작업 시 주의 당부
                <span className="mark-row">
                  <span className="mark-badge mark-badge-revise">보완</span>
                  <span className="mark-note">구체 조치 기재</span>
                </span>
              </td>
              <td data-label="담당" className="cell-owner">포장담당</td>
              <td data-label="기한" className="cell-date">2026.<wbr />12.18</td>
            </tr>
            <tr>
              <td data-label="작업">
                <span className="cell-task-main">출고</span>
                <span className="cell-task-sub">상하차 작업</span>
              </td>
              <td data-label="위험요인">적재함 승하차 시 추락·미끄러짐</td>
              <td data-label="위험성" className="cell-num">
                <span className="risk-calc">보통</span>
              </td>
              <td data-label="감소대책">고임목 설치 및 안전모 착용 확인</td>
              <td data-label="담당" className="cell-owner">출고담당</td>
              <td data-label="기한" className="cell-check">
                <span className="mark-badge mark-badge-check">확인할 칸</span>
                <span className="check-dash">미기재</span>
              </td>
            </tr>
          </tbody>
        </table>

        <footer className="sheet-foot">
          <div className="sheet-legend" role="group" aria-label="점검 표시 범례">
            <span className="legend-item">
              <span className="legend-swatch legend-swatch-check" aria-hidden="true"></span>
              <span>확인할 칸</span>
            </span>
            <span className="legend-item">
              <span className="legend-swatch legend-swatch-revise" aria-hidden="true"></span>
              <span>보완</span>
            </span>
          </div>
          <span>합성 예시</span>
        </footer>
      </article>
    </div>
  );
}

export default async function HomePage({ searchParams }: HomeProps) {
  const params = await searchParams;
  if (params.q || params.scenario) {
    const query = new URLSearchParams();
    if (params.q) query.set("q", params.q);
    if (params.scenario) query.set("scenario", params.scenario);
    redirect(`/workspace?${query.toString()}`);
  }

  const enabled = riskLedgerEnabled(process.env);
  if (showComposer(enabled, params.composer)) return <SafeClawLanding />;

  const assessmentHref = enabled ? LAUNCH_HOME : "/?composer=1";
  const startLink = <Link className="btn-primary" href={assessmentHref}>위험성평가표 시작하기</Link>;

  return (
    <div className="public-home">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(WEBSITE_JSON_LD) }} />
      <a className="skip-link" href="#main">본문으로 바로가기</a>
      <header className="site-header">
        <div className="landing-container header-inner">
          <Link className="brand-link" href="/" aria-label="SafeClaw 홈">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="brand-wordmark" src="/brand/Wordmark.svg" alt="safeclaw" width={210} height={42} />
          </Link>
          <nav className="site-nav" aria-label="SafeClaw 메뉴">
            <Link className="nav-link" href={assessmentHref}>위험성평가표</Link>
            <PublicHomeAccountLink assessmentHref={assessmentHref} />
          </nav>
        </div>
      </header>

      <main id="main" tabIndex={-1} aria-label="SafeClaw 첫 화면">
        <section className="landing-hero" aria-labelledby="home-title">
          <div className="landing-container hero-grid">
            <div className="hero-copy">
              <p className="hero-tag">산업안전 · 위험성평가</p>
              <h1 id="home-title" className="hero-title">쓰던 평가표 그대로, 확인할 칸부터 짚어 드립니다</h1>
              <p className="hero-desc">쓰던 위험성평가표(엑셀)를 올리면 확인할 칸을 표시해, 같은 서식으로 돌려 드립니다. 평가표가 없으면 업종을 골라 제안 평가표에서 시작합니다.</p>
              {startLink}
            </div>
            <AssessmentSample />
          </div>
        </section>

        <section className="legal-note" aria-label="위험성평가 제도 안내">
          <div className="landing-container">
            <p>위험성평가는 이미 산업안전보건법 제36조에 따른 사업주의 의무입니다. 과태료는 상시근로자 50명 이상(건설업 공사금액 50억 원 이상) 2027년 1월 1일, 50명 미만 2028년 1월 1일부터 적용됩니다. <span>— 출처: 고용노동부 「2027 제도 개편을 반영한 위험성평가 안내서」(2026.12.) 7쪽</span></p>
          </div>
        </section>

        <section className="landing-section" aria-labelledby="features-heading">
          <div className="landing-container">
            <h2 id="features-heading" className="section-heading">핵심 기능</h2>
            <ul className="features-grid">
              {FEATURES.map((feature, index) => (
                <li key={feature.title} className="feature-card">
                  <div className="feature-top" aria-hidden="true">
                    <span className="feature-num">{String(index + 1).padStart(2, "0")}</span>
                    <div className="feature-icon">{feature.icon}</div>
                  </div>
                  <h3 className="feature-title">{feature.title}</h3>
                  <p className="feature-body">{feature.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="landing-section" aria-labelledby="flow-heading">
          <div className="landing-container">
            <h2 id="flow-heading" className="section-heading">사용 흐름</h2>
            <ol className="flow-list">
              {STEPS.map((step, index) => (
                <li key={step} className="flow-step">
                  <div className="flow-step-head">
                    <span className="flow-step-num" aria-hidden="true">{index + 1}</span>
                  </div>
                  <p>{step}</p>
                </li>
              ))}
            </ol>
            <div className="flow-cta">{startLink}</div>
          </div>
        </section>

        <section className="landing-section" aria-labelledby="faq-heading">
          <div className="landing-container faq-layout">
            <h2 id="faq-heading" className="section-heading">자주 묻는 질문</h2>
            <div className="safeclaw-faq-list">
              {RISK_LEDGER_FAQ.map(({ q, a }) => (
                <details className="safeclaw-faq-item" key={q}>
                  <summary className="safeclaw-faq-button">{q}</summary>
                  <p className="safeclaw-faq-panel">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="landing-container">
          <div className="footer-top">
            <div className="footer-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="footer-wordmark" src="/brand/Wordmark.svg" alt="safeclaw" width={180} height={36} />
              <p className="footer-tagline">현장관리자를 위한 산업안전 문서 작업공간</p>
            </div>
            <nav className="footer-nav" aria-label="푸터 메뉴">
              <Link className="footer-link" href={assessmentHref}>위험성평가표</Link>
              <Link className="footer-link" href="/about">SafeClaw 소개</Link>
            </nav>
          </div>
          <div className="footer-meta">
            <p>서비스와 개인정보 문의는 <Link href="/privacy">개인정보 처리방침</Link>에 적힌 연락처로 보내 주세요.</p>
            <p>© {new Date().getFullYear()} safeclaw · 안전 문서는 사람의 검토를 전제로 합니다.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
