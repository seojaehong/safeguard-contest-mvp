import { RISK_LEDGER_FAQ } from "@/lib/risk-ledger-faq";
import styles from "./RiskLedgerGuide.module.css";

export function RiskLedgerGuide() {
  const FAQ_JSON_LD = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: RISK_LEDGER_FAQ.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a }
    }))
  };
  return (
    <section className={styles.guide} aria-labelledby="risk-ledger-guide-title">
      <h2 id="risk-ledger-guide-title" className={styles.title}>SafeClaw 위험성평가표로 할 수 있는 일</h2>
      <ul className={styles.list}>
        <li>로그인 없이 견본 평가표 살펴보기</li>
        <li>로그인 후 내 엑셀을 점검하고 저장·내려받기</li>
        <li>로그인 후 현장 사진을 올려 위험요인 후보 찾기</li>
        <li>평가표를 회차별로 확정해 기록 남기기</li>
        <li>회의 자료·전파본·교육 자료로 근로자 참여와 공유 기록 남기기</li>
      </ul>
      <p className={styles.note}>계산과 정리를 도와드리는 도구예요. 개별 사안의 법적 판단은 전문가와 확인해 주세요.</p>

      <h2 className={styles.title}>자주 묻는 질문</h2>
      <div className={styles.faq}>
        {RISK_LEDGER_FAQ.map((item) => (
          <details key={item.q} className={styles.item}>
            <summary className={styles.question}>{item.q}</summary>
            <p className={styles.answer}>{item.a}</p>
          </details>
        ))}
      </div>
      <p className={styles.note}>
        만든 곳: <a href="/about">SafeClaw 소개</a>
      </p>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(FAQ_JSON_LD) }} />
    </section>
  );
}
