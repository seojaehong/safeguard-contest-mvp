import { FACTORY_CHECK_AREAS, FACTORY_CHECK_DATES, type FactoryCheckItem } from "./content";

/** skip = 우리 공장에는 해당하지 않는 문항 */
export type Answer = "yes" | "no" | "unsure" | "skip";
export type FactoryCheckState = { areas: string[]; answers: Record<string, Answer>; /** 마지막으로 답을 고친 한국 날짜 */ answeredOn?: string };

/** 한 화면에 묶어 묻는 문항. 6+1 의 위험이나 한파 수칙 하나 */
export type CheckArea = { id: string; label: string; pick: string; note?: string; items: FactoryCheckItem[] };

export const EMPTY_STATE: FactoryCheckState = { areas: [], answers: {} };

const ANSWERS: readonly unknown[] = ["yes", "no", "unsure", "skip"];

export function visibleItems(state: FactoryCheckState, areas: readonly CheckArea[] = FACTORY_CHECK_AREAS): FactoryCheckItem[] {
  return areas.filter((area) => state.areas.includes(area.id)).flatMap((area) => area.items);
}

export function summarize(state: FactoryCheckState, areas: readonly CheckArea[] = FACTORY_CHECK_AREAS) {
  const visible = visibleItems(state, areas);
  const items = visible.filter((item) => state.answers[item.id] !== "skip");
  const withAnswer = (answer: Answer | undefined) => items.filter((item) => state.answers[item.id] === answer);
  const unanswered = withAnswer(undefined);
  return {
    total: items.length,
    skipped: visible.length - items.length,
    answered: items.length - unanswered.length,
    yes: withAnswer("yes").length,
    todo: withAnswer("no"),
    unsure: withAnswer("unsure"),
    unanswered,
    complete: visible.length > 0 && unanswered.length === 0,
  };
}

/** 브라우저에 남은 답을 읽는다. 깨졌거나 모르는 값은 버리고 절대 던지지 않는다. */
export function parseState(raw: string | null, known: readonly CheckArea[] = FACTORY_CHECK_AREAS): FactoryCheckState {
  let saved: { areas?: unknown; answers?: unknown; answeredOn?: unknown } | null = null;
  try {
    saved = JSON.parse(raw ?? "null");
  } catch {
    // 깨진 값은 처음 상태로 본다
  }
  const areas = Array.isArray(saved?.areas) ? saved.areas : [];
  const answers = (saved?.answers && typeof saved.answers === "object" ? saved.answers : {}) as Record<string, unknown>;
  const kept = Object.fromEntries(
    known.flatMap((area) => area.items)
      .filter((item) => ANSWERS.includes(answers[item.id]) && (answers[item.id] !== "skip" || item.skip))
      .map((item) => [item.id, answers[item.id] as Answer]),
  );
  const answeredOn = saved?.answeredOn;
  return {
    areas: known.map((area) => area.id).filter((id) => areas.includes(id)),
    answers: kept,
    ...(typeof answeredOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(answeredOn) ? { answeredOn } : {}),
  };
}

/** today = 한국 날짜 YYYY-MM-DD */
export const koreanToday = (now = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(now);

/** 집중감독이 끝나는 날까지만 크게 알린다. 그 뒤에는 화면 아래 한 줄로 돌아간다. */
export function factoryPromoOpen(today: string) {
  return today <= FACTORY_CHECK_DATES.inspection[1];
}

export function periodNotice(today: string): string {
  const { precheck, inspection } = FACTORY_CHECK_DATES;
  if (today < precheck[0]) return "노동부가 1월 4일부터 8일까지를 사전점검 기간으로 잡았고, 집중감독은 1월 11일에 시작해요.";
  if (today <= precheck[1]) return "지금은 사전점검 기간이에요(1월 8일까지). 집중감독은 1월 11일에 시작해요.";
  if (today < inspection[0]) return "사전점검 기간이 끝났고, 집중감독은 1월 11일에 시작해요.";
  if (today <= inspection[1]) return "지금은 집중감독 기간이에요(1월 22일까지).";
  return "2027년 1월 집중감독 기간은 끝났어요. 점검은 언제든 다시 할 수 있어요.";
}
