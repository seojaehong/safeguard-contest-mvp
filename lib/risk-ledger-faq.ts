/**
 * 위험성평가표 화면 아래 안내(261213). 작업 화면은 브라우저에서 그려지므로
 * 검색엔진·AI 검색이 읽을 수 있는 설명과 자주 묻는 질문을 서버에서 그려 둔다.
 *
 * 법령 문구는 PRD v1.1 §3 원문 대조표 그대로만 쓴다.
 * - 「2027년부터 의무화」 표현 금지(의무는 이미 있고, 단계 시행되는 것은 과태료)
 * - 「빠진 칸」 금지(못 찾은 칸 ≠ 없는 칸) → 「확인할 칸」
 * - 그 밖의 금지어는 AGENTS.md·PRD v1.1 목록을 따른다
 * - 과태료 금액은 별표 원문 확인 전까지 쓰지 않는다
 */
export function guestPreviewText() {
  const guest = process.env.SAFECLAW_RISK_LEDGER_ENABLED === "true" && process.env.SAFECLAW_FIRST_TIME_GUEST === "true";
  const all = process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true";
  const subject = guest ? (all ? "견본과 업종별 제안본" : "견본과 음식점 제안본") : "견본";
  return `${subject}은 로그인 없이 볼 수 있습니다.`;
}

export function guestAccessText() {
  return `${guestPreviewText()} 내 엑셀 점검·저장·내려받기는 로그인 후에 할 수 있습니다.`;
}

export const RISK_LEDGER_FAQ: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: "위험성평가는 언제부터 해야 하나요?",
    a: "위험성평가는 이미 산업안전보건법 제36조에 따른 사업주의 의무예요. 새로 단계 시행되는 것은 과태료(법 제175조)로, 상시근로자 50명 이상 사업장(건설업은 공사금액 50억원 이상)은 2027년 1월 1일부터, 50명 미만 사업장은 2028년 1월 1일부터 적용돼요."
  },
  {
    q: "쓰던 위험성평가 엑셀이 있는데 그대로 써도 되나요?",
    a: "네. 로그인 후 쓰던 엑셀(xlsx)을 올리면 확인할 칸부터 짚어 드려요. 고친 평가표를 저장하고 같은 서식으로 내려받을 수 있어요."
  },
  {
    q: "처음 만드는데 무엇부터 하나요?",
    get a() {
      const choice = process.env.SAFECLAW_FIRST_TIME_ALL_INDUSTRIES === "true" ? "업종을" : "음식점 종류를";
      const start = process.env.SAFECLAW_FIRST_TIME_GUEST === "true" ? "‘처음 만들어요’를" : "로그인 후 ‘처음 만들어요’를";
      return start + " 누르고 " + choice + " 고르세요. 현장에 맞는 일을 선택한 뒤 제안본을 확인해요.";
    }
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
