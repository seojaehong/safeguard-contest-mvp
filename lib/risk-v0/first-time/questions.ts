// 「처음 만들어요」 화면 — 미리보기 행을 위험마다 한 질문으로 묶고, 묶음 답을 행 답(열쇠 → 있음·없음·모르겠음)으로 푼다.
// 화면 번들용 순수 함수(공정 코드 없음). 묶음 열쇠는 서버가 준 group 을 그대로 쓴다 — 화면이 개념 ID 로 다시 묶지 않는다.
export type Presence = "yes" | "no" | "unknown";
export const MAX_CONCEPT_QUESTIONS = 40;
export type QuestionRow = {
  key: string; job: string; group: string; question: string;
  jobId?: string; harmCode?: string | null; harmLabel?: string; hazard?: string;
};
type QuestionItem = { key: string; job: string };
type DetailJob = { name: string; rowCount: number; items: { keys: string[]; text: string }[] };
export type Question = { group: string; text: string; items: QuestionItem[]; jobs?: DetailJob[] };
/** keys = 「어느 일에서요?」에서 고른 행 열쇠(「있어요」일 때만) */
export type GroupAnswer = { presence: Presence; keys?: string[]; leaves?: Record<string, "yes" | "no"> };

export function initialDetailLeaves(question: Question, mode: "yes" | "no"): Record<string, "yes" | "no"> {
  return detailInitialLeaves(question, mode, {});
}

export function detailInitialLeaves(
  question: Question, mode: "yes" | "no", presence: Readonly<Record<string, Presence | undefined>>,
): Record<string, "yes" | "no"> {
  const keys = question.jobs?.flatMap(job => job.items.flatMap(item => item.keys)) ?? [];
  const startOver = keys.every(key => presence[key] !== undefined && presence[key] !== mode);
  const leaves: Record<string, "yes" | "no"> = {};
  for (const key of keys) {
    const value = startOver ? mode : presence[key] ?? mode;
    if (value !== "unknown") leaves[key] = value;
  }
  return leaves;
}

export function skipDetailStep(question: Question): boolean {
  return (question.jobs ?? []).reduce((count, job) => count + job.items.length, 0) <= 1;
}

export function groupQuestions(rows: readonly QuestionRow[]): Question[] {
  const byGroup = new Map<string, Question>();
  for (const r of rows) {
    const q = byGroup.get(r.group) ?? { group: r.group, text: r.question, items: [] };
    q.items.push({ key: r.key, job: r.job });
    byGroup.set(r.group, q);
  }
  return [...byGroup.values()];
}

const harmPrompts: Readonly<Record<string, string>> = {
  "물체에 맞음(낙하·비래)": "떨어지거나 날아오는 물건에 맞을 수 있나요?",
  "넘어짐(미끄러짐·걸림)": "미끄러지거나 발이 걸려 넘어질 수 있나요?",
  "근골격계 부담": "몸에 무리가 가는 일이 있나요?",
  "떨어짐(추락)": "높은 곳에서 떨어질 수 있나요?",
  "깔림·뒤집힘(장비 전도)": "장비가 뒤집히거나 물건에 깔릴 수 있나요?",
  "끼임·말림": "몸이나 옷이 기계에 끼거나 말려들 수 있나요?",
  "감염·생물": "일하면서 병균이나 동식물 때문에 다칠 수 있나요?",
  "감전": "전기에 감전될 수 있나요?",
  "과로·작업시간": "너무 오래 일하거나 쉴 시간이 부족한가요?",
  "교통사고": "이동 중에 교통사고가 날 수 있나요?",
  "무너짐·붕괴": "쌓아 둔 물건이나 구조물이 무너질 수 있나요?",
  "방사선": "일하면서 방사선에 노출될 수 있나요?",
  "베임·찔림": "날카로운 것에 베이거나 찔릴 수 있나요?",
  "부딪힘·충돌": "사람이나 물건, 움직이는 장비에 부딪힐 수 있나요?",
  "분진 노출": "일하면서 먼지를 들이마실 수 있나요?",
  "소음": "큰 소리에 귀가 상할 수 있나요?",
  "시각(조명·눈부심)": "어둡거나 눈이 부셔서 잘 안 보이나요?",
  "심리사회(폭언·폭력·스트레스)": "폭언이나 폭력, 스트레스를 겪는 일이 있나요?",
  "안전관리 체계": "안전을 위해 정하거나 점검해야 할 일이 빠져 있나요?",
  "온열·한랭 환경": "너무 덥거나 추운 곳에서 일하나요?",
  "작업자 실수": "일하다가 실수하면 다칠 수 있나요?",
  "진동": "일할 때 손이나 몸에 심한 진동이 전해지나요?",
  "질식·산소결핍": "공기가 부족하거나 가스 때문에 숨을 쉬기 어려울 수 있나요?",
  "화상(고온·저온 접촉)": "뜨겁거나 차가운 것에 닿아 다칠 수 있나요?",
  "화재·폭발": "불이 나거나 폭발할 수 있나요?",
  "화학물질 노출(중독·피부)": "화학물질을 들이마시거나 피부에 묻을 수 있나요?"
};

export function planQuestions(rows: readonly QuestionRow[]): Question[] {
  const original = groupQuestions(rows);
  if (original.length <= MAX_CONCEPT_QUESTIONS) return original;

  const families = new Map<string, Question & { jobs: DetailJob[] }>();
  for (const row of rows) {
    // An older preview has no detail metadata. Its original questions are still answerable.
    if (!row.jobId) return original;
    const generic = !row.harmCode || ["OTHER", "UNKNOWN", "NONE"].includes(row.harmCode)
      || !row.harmLabel || ["기타", "그 밖의", "미분류", "기타 재해"].includes(row.harmLabel);
    const group = generic ? `concept:${row.group}` : `harm:${row.harmCode}`;
    let family = families.get(group);
    if (!family) {
      family = { group, text: generic ? row.question : harmPrompts[row.harmLabel ?? ""] ?? `${row.harmLabel} 위험이 있나요?`, items: [], jobs: [] };
      families.set(group, family);
    }
    family.items.push({ key: row.key, job: row.job });
    let job = family.jobs.find(j => j.name === row.job);
    if (!job) {
      job = { name: row.job, rowCount: 0, items: [] };
      family.jobs.push(job);
    }
    job.rowCount++;
    const text = row.hazard || row.question;
    const item = job.items.find(detail => detail.text === text);
    if (item) item.keys.push(row.key);
    else job.items.push({ keys: [row.key], text });
  }
  return [...families.values()];
}

export function presenceFromGroupAnswers(questions: readonly Question[], answers: Readonly<Record<string, GroupAnswer>>): Record<string, Presence> {
  const out: Record<string, Presence> = {};
  for (const q of questions) {
    const a = answers[q.group];
    if (!a) continue;
    if (q.jobs) {
      for (const item of q.items) {
        const value = a.leaves?.[item.key];
        if (value) out[item.key] = value;
      }
      continue;
    }
    // 「있어요」인데 일을 안 골랐으면 전부 있음 — 위험을 조용히 빼지 않는다
    const picked = a.presence === "yes" && a.keys && a.keys.length > 0 ? new Set(a.keys) : null;
    for (const item of q.items) {
      out[item.key] = a.presence === "yes" ? (picked && !picked.has(item.key) ? "no" : "yes") : a.presence;
    }
  }
  return out;
}
