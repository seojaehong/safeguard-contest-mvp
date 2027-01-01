import Link from "next/link";
import type { ReactNode } from "react";

import { FACTORY_CHECK_AREAS, FACTORY_CHECK_DATES } from "@/lib/factory-check/content";
import { factoryPromoOpen } from "@/lib/factory-check/result";

import styles from "./FactoryLanding.module.css";

const shortDate = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`;
const sample = FACTORY_CHECK_AREAS[0].items[0];

// 주소에 #이 붙으면 점검 단계의 뒤로 가기가 어긋나서 자리만 옮긴다
function toCheck() {
  const check = document.getElementById("check");
  check?.focus({ preventScroll: true });
  check?.scrollIntoView({ block: "start" });
}

/** 점검을 시작하기 전에만 보이는 안내. 문항과 결과 화면에는 그리지 않는다. */
export function FactoryLanding({ check, today }: { check: ReactNode; today: string }) {
  const { precheck, inspection } = FACTORY_CHECK_DATES;
  const upcoming = factoryPromoOpen(today);
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div>
          <p className={styles.who}>50인 미만 제조업 공장을 위한</p>
          <h1>제조업 6+1 사전점검</h1>
          <p className={styles.lead}>우리 공장에 있는 위험만 골라 답하면, 오늘 할 일과 고칠 일을 정리해 드려요.</p>
          <button type="button" className={styles.start} onClick={toCheck}>우리 공장 점검하기</button>
          <p className={styles.free}>로그인 없이 무료 · 답은 이 브라우저에만 남아요</p>
        </div>
        {upcoming && <dl className={styles.dates}>
          <div><dt>노동부 사전점검 기간</dt><dd>{shortDate(precheck[0])}~{shortDate(precheck[1])}</dd></div>
          <div><dt>집중감독</dt><dd>{shortDate(inspection[0])}~{shortDate(inspection[1])}</dd></div>
        </dl>}
      </header>
      <div className={styles.body}>
        <div id="check" tabIndex={-1} className={styles.check}>{check}</div>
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
          <p>볼 수 없어요. 답은 지금 쓰는 브라우저에만 남아요. 다른 기기에서는 이어서 할 수 없으니 결과를 엑셀로 받거나 인쇄해 두세요.</p>
        </details>
        <details>
          <summary>위험성평가를 대신하나요?</summary>
          <p>대신하지 않아요. 여기서 찾은 위험을 <Link prefetch={false} href="/tools/risk-ledger">위험성평가표</Link>에 옮겨 적고 작업자와 함께 살펴보세요.</p>
        </details>
      </section>
    </div>
  );
}
