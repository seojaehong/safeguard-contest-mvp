import type { Metadata } from "next";
import { redirect } from "next/navigation";

import brand from "@/components/BrandPage.module.css";
import { BrandDoor, BrandPoster } from "@/components/BrandPoster";
import { LaunchHeader, LaunchFooter } from "@/components/LaunchShell";
import shell from "@/components/LaunchShell.module.css";
import { SafeClawLanding } from "@/components/SafeClawLanding";
import { LAUNCH_HOME } from "@/lib/launch-home";
import { SAFECLAW_OG_IMAGE } from "@/lib/og-image";
import { guestAccessText, RISK_LEDGER_FAQ } from "@/lib/risk-ledger-faq";
import { riskLedgerEnabled } from "@/lib/risk-v0/ledger-enabled";

export const dynamic = "force-dynamic";

const TITLE = "위험성평가표 양식 점검·작성 — 쓰던 엑셀 그대로 | SafeClaw";
const DESCRIPTION =
  "쓰던 위험성평가표 엑셀 양식을 로그인 후 점검하고 같은 서식으로 내려받을 수 있습니다. 견본은 로그인 없이 볼 수 있습니다.";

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

const FLOW = [
  { title: "업종만\n고르고", photo: "/home/pick.webp", width: 900, height: 1200, focus: "42% 20%", tone: "water", paper: false },
  { title: "작업자와\n정하고", photo: "/home/meet.webp", width: 1800, height: 1012, focus: "62% 30%", tone: "orange", paper: false },
  { title: "엑셀로\n받아요", photo: "/factory/ledger.webp", width: 1600, height: 1073, focus: "50% 50%", tone: "blue", paper: true }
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
              <th scope="col">개선대책</th>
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
              <td data-label="개선대책">보행 통로 분리 및 후진 <span className="keep-dot">경광등·</span>유도자 배치</td>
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
              <td data-label="개선대책" className="cell-revise">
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
              <td data-label="개선대책">고임목 설치 및 안전모 착용 확인</td>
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
  const enabled = riskLedgerEnabled(process.env);
  if (params.q !== undefined || params.scenario !== undefined) {
    const query = new URLSearchParams();
    if (params.q !== undefined) query.set("q", params.q);
    if (params.scenario !== undefined) query.set("scenario", params.scenario);
    redirect(`${enabled ? LAUNCH_HOME : "/workspace"}?${query.toString()}`);
  }

  if (showComposer(enabled, params.composer)) return <SafeClawLanding />;

  const assessmentHref = enabled ? LAUNCH_HOME : "/?composer=1";
  const doors = (note?: string) => (
    <div className={brand.doors}>
      <BrandDoor tone="first" href={assessmentHref} note={note}>위험성평가표 시작하기</BrandDoor>
      <BrandDoor tone="other" href="/factory">제조업 6+1 사전점검</BrandDoor>
    </div>
  );

  return (
    <div className="public-home">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(WEBSITE_JSON_LD) }} />
      <a className="skip-link" href="#main">본문으로 바로가기</a>
      <div className={shell.frame}>
        <LaunchHeader assessmentHref={assessmentHref} />

        <main id="main" tabIndex={-1} aria-label="SafeClaw 첫 화면" className={brand.page}>
          <div>
            <BrandPoster photo="/home/worker.webp" width={1200} height={1600} focus="50% 16%"><h1><span>위험성평가,</span> 쉽네.</h1></BrandPoster>
            {doors(enabled ? "저장은 로그인 뒤 · 올린 엑셀 원본은 바뀌지 않아요" : undefined)}
          </div>

          <section className={brand.show} aria-labelledby="sample-heading">
            <h2 id="sample-heading">{enabled ? "쓰던 평가표 그대로, 확인할\u00a0칸부터 짚어\u00a0드립니다" : "작업 내용을 적고 안전 문서를 만드세요"}</h2>
            {enabled && <p>{guestAccessText()}</p>}
            {enabled && <AssessmentSample />}
          </section>

          {enabled && <ol className={brand.flow} aria-label="평가하는 순서">
            {FLOW.map((step) => (
              <li key={step.photo} className={step.paper ? `${brand[step.tone]} ${brand.paper}` : brand[step.tone]}>
                <p>{step.title}</p>
                <img src={step.photo} alt="" width={step.width} height={step.height} style={{ objectPosition: step.focus }} loading="lazy" />
              </li>
            ))}
          </ol>}

          <section className={brand.dates} aria-label="위험성평가 과태료 시행일">
            <dl>
              <div><dt>50명 이상, 건설업은 공사금액 50억 원 이상</dt><dd>2027년 1월 1일</dd></div>
              <div><dt>50명 미만</dt><dd>2028년 1월 1일</dd></div>
            </dl>
            <p>위험성평가는 이미 산업안전보건법 제36조에 따른 사업주의 의무이고, 위 날짜부터 과태료가 적용돼요. 출처: 고용노동부 「2027 제도 개편을 반영한 위험성평가 안내서」(2026.12.) 7쪽</p>
          </section>

          {enabled && <>
            <section className={brand.split} aria-labelledby="faq-heading">
              <h2 id="faq-heading">자주 묻는 질문</h2>
              <div className="safeclaw-faq-list">
                {RISK_LEDGER_FAQ.map(({ q, a }) => (
                  <details className="safeclaw-faq-item" key={q}>
                    <summary className="safeclaw-faq-button">{q}</summary>
                    <p className="safeclaw-faq-panel">{a}</p>
                  </details>
                ))}
              </div>
            </section>

            <div>
              {doors()}
              <div className={brand.last}><img className={brand.mark} src="/brand/safeclaw-white.svg" alt="" width={1394} height={286} loading="lazy" /></div>
            </div>
          </>}
          <p className={brand.credit}>작업자 사진은 AI로 만든 이미지예요.</p>
        </main>

        <LaunchFooter assessmentHref={assessmentHref} />
      </div>
    </div>
  );
}
