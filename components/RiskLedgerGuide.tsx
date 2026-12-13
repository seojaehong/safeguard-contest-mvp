import styles from "./RiskLedgerGuide.module.css";

/**
 * 위험성평가표 화면 아래 안내(261213). 작업 화면은 브라우저에서 그려지므로
 * 검색엔진·AI 검색이 읽을 수 있는 설명과 자주 묻는 질문을 서버에서 그려 둔다.
 *
 * 법령 문구는 PRD v1.1 §3 원문 대조표 그대로만 쓴다.
 * - 「2027년부터 의무화」 표현 금지(의무는 이미 있고, 단계 시행되는 것은 과태료)
 * - 「빠진 칸」 금지(못 찾은 칸 ≠ 없는 칸) → 「확인할 칸」
 * - 적법·위법 판정, 확률, 자문 표방, 「노무사」·「AI」 낱말 금지
 * - 과태료 금액은 별표 원문 확인 전까지 쓰지 않는다
 */
export const RISK_LEDGER_FAQ: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: "위험성평가는 언제부터 해야 하나요?",
    a: "위험성평가는 이미 산업안전보건법 제36조에 따른 사업주의 의무예요. 새로 단계 시행되는 것은 과태료(법 제175조)로, 상시근로자 50명 이상 사업장(건설업은 공사금액 50억원 이상)은 2027년 1월 1일부터, 50명 미만 사업장은 2028년 1월 1일부터 적용돼요."
  },
  {
    q: "쓰던 위험성평가 엑셀이 있는데 그대로 써도 되나요?",
    a: "네. 쓰던 서식(xlsx)을 올리면 평가표로 묶고 확인할 칸부터 짚어 드려요. 저장과 내려받기는 로그인한 뒤에 할 수 있어요."
  },
  {
    q: "처음 만드는데 무엇부터 하나요?",
    a: "업종을 고르면 그 업종에서 흔한 일과 위험요인으로 만든 제안본을 먼저 보여 드려요. 로그인 없이 미리 볼 수 있고, 우리 현장에 맞게 고친 뒤 저장하면 돼요."
  },
  {
    q: "근로자 참여와 결과 공유는 어떻게 해야 하나요?",
    a: "산업안전보건법 시행규칙 제37조의2와 위험성평가 고시 제6조는 위험성평가에 근로자를 참여시키도록 정하고 있어요. SafeClaw는 회의 자료와 전파본, 교육 자료를 만들어 참여와 공유 기록을 남기는 데 도움을 드려요."
  },
  {
    q: "평가 결과는 얼마나 보관해야 하나요?",
    a: "산업안전보건법 시행규칙 제37조의4제2항과 위험성평가 고시 제21조에 따라 3년 동안 보존해요. SafeClaw에 저장한 평가표는 회차별로 남아요."
  },
  {
    q: "비용이 드나요?",
    a: "지금은 무료로 쓸 수 있어요."
  }
];

const FAQ_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: RISK_LEDGER_FAQ.map((item) => ({
    "@type": "Question",
    name: item.q,
    acceptedAnswer: { "@type": "Answer", text: item.a }
  }))
};

export function RiskLedgerGuide() {
  return (
    <section className={styles.guide} aria-labelledby="risk-ledger-guide-title">
      <h2 id="risk-ledger-guide-title" className={styles.title}>SafeClaw 위험성평가표로 할 수 있는 일</h2>
      <ul className={styles.list}>
        <li>쓰던 위험성평가표(xlsx)를 올려 확인할 칸부터 짚어 보기</li>
        <li>처음이면 업종을 골라 제안본으로 시작하기</li>
        <li>평가표를 저장하고 다음 회차로 이어 쓰기</li>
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
