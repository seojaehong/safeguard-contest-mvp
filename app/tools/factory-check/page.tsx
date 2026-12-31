import type { Metadata } from "next";
import Link from "next/link";

import { FactoryCheck } from "@/components/FactoryCheck";
import { FactoryStartLink } from "@/components/FactoryStartLink";
import { LaunchShell } from "@/components/LaunchShell";
import { FACTORY_CHECK_AREAS, FACTORY_CHECK_DATES } from "@/lib/factory-check/content";
import { factoryPromoOpen, koreanToday } from "@/lib/factory-check/result";
import { SAFECLAW_OG_IMAGE } from "@/lib/og-image";

import styles from "./page.module.css";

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

const shortDate = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`;
const sample = FACTORY_CHECK_AREAS[0].items[0];

export default function FactoryCheckPage() {
  const { precheck, inspection } = FACTORY_CHECK_DATES;
  const upcoming = factoryPromoOpen(koreanToday());
  return (
    <LaunchShell>
      <div className={styles.page}>
        <header className={styles.hero}>
          <div>
            <p className={styles.who}>50인 미만 제조업 공장이라면</p>
            <h1>제조업 6+1 사전점검</h1>
            <p className={styles.lead}>우리 공장에 있는 위험만 골라 답하면, 오늘 할 일과 고칠 일을 한 장으로 정리해 드려요.</p>
            <FactoryStartLink className={styles.start} />
            <p className={styles.free}>로그인 없이 무료 · 답은 이 브라우저에만 남아요</p>
          </div>
          {upcoming && <dl className={styles.dates}>
            <div><dt>노동부 사전점검 기간</dt><dd>{shortDate(precheck[0])}~{shortDate(precheck[1])}</dd></div>
            <div><dt>집중감독</dt><dd>{shortDate(inspection[0])}~{shortDate(inspection[1])}</dd></div>
          </dl>}
        </header>
        <div className={styles.body}>
          <div id="check"><FactoryCheck /></div>
          <aside className={styles.sample} aria-labelledby="factory-sample">
            <h2 id="factory-sample">이렇게 정리해 드려요</h2>
            <p>「고쳐야 해요」라고 답한 문항마다 이런 카드가 나와요.</p>
            <div className={styles.card}>
              <p>{FACTORY_CHECK_AREAS[0].label}</p>
              <h3>{sample.question}</h3>
              <dl>
                <dt>오늘 할 일</dt><dd>{sample.today}</dd>
                <dt>제대로 고치기</dt><dd>{sample.fix}</dd>
                <dt>남길 기록</dt><dd>{sample.proof}</dd>
              </dl>
            </div>
          </aside>
        </div>
        <section className={styles.faq} aria-labelledby="factory-faq">
          <h2 id="factory-faq">자주 묻는 것</h2>
          <details>
            <summary>점검을 마치면 감독 대상에서 빠지나요?</summary>
            <p>아니에요. 스스로 위험을 찾아 고치는 데 쓰는 자체 점검이고, 노동부에 내는 서류가 아니에요.</p>
          </details>
          <details>
            <summary>답한 내용을 SafeClaw가 볼 수 있나요?</summary>
            <p>볼 수 없어요. 답은 지금 쓰는 브라우저에만 남아요. 다른 기기에서 이어서 하려면 결과를 인쇄해 두세요.</p>
          </details>
          <details>
            <summary>위험성평가를 대신하나요?</summary>
            <p>대신하지 않아요. 여기서 찾은 위험을 <Link prefetch={false} href="/tools/risk-ledger">위험성평가표</Link>에 옮겨 적고 작업자와 함께 살펴보세요.</p>
          </details>
        </section>
      </div>
    </LaunchShell>
  );
}
