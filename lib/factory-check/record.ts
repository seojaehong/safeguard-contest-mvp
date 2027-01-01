import type { FactoryCheckItem } from "./content";
import type { Answer, CheckArea, FactoryCheckState } from "./result";

// 점검 답을 문서로 옮긴다. 인쇄와 엑셀이 이 기록 하나를 함께 쓴다.
// 정해진 제출 서식은 없다. 개선 계획의 칸은 산업안전보건법 시행규칙 제37조의3제2호의 순서(요인 → 대책 → 이행 결과)를 따랐다.
// 이 점검에는 근로자 참여와 위험성 결정이 없으므로 「위험성평가 기록」이라고 부르지 않는다.

export type RecordText = { title: string; fileName: string; source: string; lawNote: string };
export type RecordRow = { no: number; area: string; question: string; answer: string; laws: string };
export type RecordPlan = RecordRow & { /** 문항 이름. 사진을 찾을 때 쓴다 */ id: string; today: string; fix: string; proof: string };
export type CheckRecord = RecordText & {
  answeredOn: string;
  rows: RecordRow[];
  plans: RecordPlan[];
  /** 0인 것은 뺀 답별 개수 */
  counts: [string, number][];
  notes: string[];
};

export const ANSWER_LABEL: Record<Answer, string> = { yes: "괜찮아요", no: "고쳐야 해요", unsure: "모르겠어요", skip: "해당 없음" };
/** 문서에는 노동부 「한랭질환 예방 및 휴게시설 사전점검표」의 답 칸(적정 / 개선 필요)과 같은 말을 쓴다. 「모르겠어요」는 그 표에 없어 「확인 필요」로 적는다 */
const RECORD_ANSWER: Record<Answer, string> = { yes: "적정", no: "개선 필요", unsure: "확인 필요", skip: "해당 없음" };
const UNANSWERED = "미응답";
const NOT_CHECKED = "미점검";

export const NO_PLAN = "「개선 필요」나 「확인 필요」로 답한 문항이 없습니다. 「미응답」과 「미점검」 문항은 점검 기록에 있습니다.";

export const LAW_NAME = "안전보건규칙은 산업안전보건기준에 관한 규칙을 줄인 말입니다.";

const RULE = "산업안전보건기준에 관한 규칙";

/** 같은 법령이 이어지면 법령 이름은 처음 한 번만 적는다 */
export function lawText(item: FactoryCheckItem) {
  const name = (index: number) => (item.laws[index] ? (item.laws[index].law ?? RULE) : "");
  return item.laws
    .map((law, index) => `${name(index) === name(index - 1) ? "" : `${name(index)} `}${law.article}(${law.title})`)
    .join(", ");
}

/** 표 안에서는 조 제목을 빼고 법령마다 묶는다 */
export function lawCell(item: FactoryCheckItem) {
  const groups = new Map<string, string[]>();
  for (const { law = RULE, article } of item.laws) {
    const name = law === RULE ? "안전보건규칙" : law;
    groups.set(name, [...(groups.get(name) ?? []), article]);
  }
  return [...groups].map(([law, articles]) => `${law} ${articles.join("·")}`).join(", ");
}

export function buildRecord(state: FactoryCheckState, areas: readonly CheckArea[], text: RecordText): CheckRecord {
  const entries = areas
    .flatMap((area) => area.items.map((item) => ({ area, item, answer: state.areas.includes(area.id) ? state.answers[item.id] : undefined })))
    .map(({ area, item, answer }, index) => ({
      area,
      item,
      answer,
      row: {
        no: index + 1,
        area: area.label,
        question: item.question,
        answer: answer ? RECORD_ANSWER[answer] : state.areas.includes(area.id) ? UNANSWERED : NOT_CHECKED,
        laws: lawCell(item),
      },
    }));
  const plan = (wanted: Answer): RecordPlan[] =>
    entries
      .filter(({ answer }) => answer === wanted)
      .map(({ item, row }) =>
        wanted === "no"
          ? { ...row, id: item.id, today: item.today, fix: item.fix, proof: item.proof }
          : { ...row, id: item.id, today: `먼저 현장에서 확인하세요. ${item.how}`, fix: "", proof: "" },
      );
  const rows = entries.map(({ row }) => row);
  return {
    ...text,
    // 고르지 않은 위험의 옛 답만 남아 있으면 그 날짜를 적지 않는다
    answeredOn: entries.some(({ answer }) => answer) ? (state.answeredOn ?? "") : "",
    rows,
    plans: [...plan("no"), ...plan("unsure")],
    counts: [RECORD_ANSWER.no, RECORD_ANSWER.unsure, RECORD_ANSWER.yes, UNANSWERED, RECORD_ANSWER.skip, NOT_CHECKED]
      .map((label): [string, number] => [label, rows.filter((row) => row.answer === label).length])
      .filter(([, count]) => count > 0),
    notes: areas
      .filter((area) => area.note && entries.some((entry) => entry.area === area && (entry.answer === "no" || entry.answer === "unsure")))
      .map((area) => `${area.label}: ${area.note}`),
  };
}
