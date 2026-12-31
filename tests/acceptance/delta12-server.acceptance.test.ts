import { expect, it } from "vitest";
import { cover, defaults, direct, fixture, restaurant, workbook, type Preview } from "./helpers/delta11";
import { planQuestions, presenceFromGroupAnswers, type QuestionRow } from "@/lib/risk-v0/first-time/questions";

it.each([undefined, "all", "korean", "chinese", "other"])(
  "§2 결함 · 옛 유형 %s에서 현재 후보에 없는 제외 키는 새로고침을 요구한다",
  async typeId => {
    const f = fixture();
    const answers = typeId === undefined || typeId === "all"
      ? { ...restaurant, typeId, jobs: ["T05538", "T07284"] }
      : { business: typeId, jobs: ["cooking"], presence: {} };
    const preview = await f.guest("preview", { answers });
    expect(preview.status, JSON.stringify(preview.body).slice(0, 300)).toBe(200);
    const rows = (preview.body as { rows: Preview[] }).rows;
    expect(rows.length).toBeGreaterThan(0);
    const absent = "T07284:C-TRAFFIC-VEHICLE-DRIVING-FOOD";
    expect(rows.map(row => row.key)).not.toContain(absent);
    const stale = { ...answers, presence: { [absent]: "no" } };
    const draft = await f.guest("draft", { answers: stale });
    const created = await f.write("first-time", { answers: stale, defaults });
    expect.soft(draft.status).toBe(400);
    expect.soft(JSON.stringify(draft.body)).toMatch(/새로고침/u);
    expect.soft(created.status).toBe(400);
    expect.soft(JSON.stringify(created.body)).toMatch(/새로고침/u);
    expect.soft(f.db.tables.cycles).toHaveLength(0);
    expect.soft(f.db.tables.assessments).toHaveLength(0);
  },
);

it("§2 정상 · 현재 후보와 같은 제외 키만 빼고 나머지를 초안과 원장에 남긴다", async () => {
  const f = fixture();
  const preview = await f.guest("preview", { answers: restaurant });
  const rows = (preview.body as { rows: Preview[] }).rows;
  expect(rows.length).toBeGreaterThan(2);
  const [excluded, retained] = rows;
  const answers = { ...restaurant, presence: { [excluded.key]: "no", [retained.key]: "yes" } };
  const draft = await f.guest("draft", { answers });
  expect(draft.status).toBe(200);
  const id = await f.make(answers);
  const hazards = (await f.rows(id)).map(row => row.fields.hazard);
  expect(hazards).toContain(retained.hazard);
  expect(hazards).not.toContain(excluded.hazard);
  expect(JSON.stringify(draft.body)).toContain(retained.hazard);
  expect(JSON.stringify(draft.body)).not.toContain(excluded.hazard);
});

it("§3 정상 · 처음 만들기 직후 평가자와 평가일이 원장과 표지에 저장돼 있다", async () => {
  const f = fixture();
  const id = await f.make(direct);
  expect(f.db.tables.cycles.find(row => row.id === id)).toMatchObject({
    person_in_charge: defaults.personInCharge, conducted_from: defaults.conductedFrom,
  });
  const book = await workbook(await f.exportBytes(id));
  expect(cover(book, "평가 담당자").text).toBe(defaults.personInCharge);
  expect(cover(book, "실시 기간").text).toContain(defaults.conductedFrom);
});

it("§5 한식당 · 실제 미리보기의 질문마다 하나의 위험 문장만 연결된다", async () => {
  const f = fixture();
  const preview = await f.guest("preview", { answers: restaurant });
  expect(preview.status).toBe(200);
  const rows = (preview.body as { rows: QuestionRow[] }).rows;
  expect(rows.length).toBeGreaterThan(10);
  expect(rows.every(row => Boolean(row.hazard))).toBe(true);
  const byKey = new Map(rows.map(row => [row.key, row.hazard]));
  const questions = planQuestions(rows);
  expect(questions.flatMap(question => question.items.map(item => item.key)).sort()).toEqual([...byKey.keys()].sort());
  for (const question of questions) {
    expect(new Set(question.items.map(item => byKey.get(item.key))).size, question.text).toBe(1);
  }
});

const material: QuestionRow = { key: "T06645:qa", group: "same-concept", job: "가공",
  question: "무거운 소재를 기계에 올릴 때 허리를 다칠 수 있나요?",
  hazard: "무거운 소재를 기계에 올릴 때 허리를 다칠 수 있다." };
const loading: QuestionRow = { ...material, key: "T06649:qa", job: "납품",
  question: "납품 차량에 부품을 실을 때 허리를 다칠 수 있나요?",
  hazard: "납품 차량에 부품을 실을 때 허리를 다칠 수 있다." };

it("§5 결함 · 같은 개념이어도 보인 위험의 없음이 다른 위험을 제외하지 않는다", () => {
  const questions = planQuestions([material, loading]);
  const first = questions.find(q => q.items.some(item => item.key === material.key));
  expect(first).toBeDefined();
  expect.soft(questions).toHaveLength(2);
  expect.soft(first?.text).toMatch(/소재.*기계/u);
  expect(presenceFromGroupAnswers(questions, { [first!.group]: { presence: "no" } }))
    .toEqual({ [material.key]: "no" });
});

it("§5 정상 · 같은 위험 문장의 두 원장 키는 한 답을 함께 받는다", () => {
  const same = { ...material, key: "second:qa", job: "같은 위험의 다른 일" };
  const questions = planQuestions([material, same]);
  expect(questions).toHaveLength(1);
  expect(presenceFromGroupAnswers(questions, { [questions[0].group]: { presence: "no" } }))
    .toEqual({ [material.key]: "no", [same.key]: "no" });
});

async function restore(f: ReturnType<typeof fixture>, bytes: Buffer) {
  const id = String(((await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 엑셀 재업로드" })).cycle as { id: string }).id);
  const fileName = "QA 표준 엑셀.xlsx";
  const destination = await f.post("uploads", { cycleId: id, fileName }, 200);
  f.files.put((destination.upload as { url: string }).url, bytes);
  const registered = await f.post("sources", { cycleId: id, fileName, path: destination.path });
  expect(registered.standard).toBe(true);
  const binding = (registered.proposals as { sheet: string; binding: { columns: { col: string; target: string }[] } }[])
    .find(item => item.sheet === "3 위험성평가표")?.binding;
  if (!binding) throw Error("Standard assessment binding missing");
  await f.post("bindings", {
    ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (registered.sourceFile as { id: string }).id, sheetDecisions: registered.sheetDecisions, useCoverType: true,
  });
  return { id };
}

it.each([["결함 · 시각 포함", "09"], ["정상 · 자정", "00"]])(
  "§11 %s 표지 날짜 셀을 같은 실시일로 복원한다", async (_name, hour) => {
    const f = fixture();
    const source = await workbook(await f.exportBytes(await f.make()));
    const date = cover(source, "실시 기간");
    const input = "2026-12-17T" + hour + ":00:00.000Z";
    date.value = new Date(input);
    date.numFmt = "yyyy-mm-dd";
    const bytes = Buffer.from(await source.xlsx.writeBuffer());
    expect(cover(await workbook(bytes), "실시 기간").value).toEqual(new Date(input));
    const { id } = await restore(f, bytes);
    expect((await f.rows(id)).length).toBeGreaterThan(0);
    expect(f.db.tables.cycles.find(cycle => cycle.id === id)).toMatchObject({
      conducted_from: "2026-12-17", conducted_to: "2026-12-17",
    });
  },
);
