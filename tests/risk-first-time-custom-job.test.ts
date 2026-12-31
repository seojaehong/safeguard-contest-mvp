import { describe, expect, it } from "vitest";
import { buildFirstTimeDraft } from "@/lib/risk-v0/first-time/draft";
import { parseFirstTimeAnswers } from "@/lib/risk-v0/first-time/create";
import { firstTimePreview, firstTimeDraft } from "@/lib/risk-v0/first-time/assessment";
import { saveCarry, readCarry } from "@/lib/risk-v0/first-time/carry";
import { groupRisks, stripGuide } from "@/lib/risk-v0/first-time/review";

describe("first-time custom job", () => {
  const request = { business: "korean", jobs: ["washing"], presence: {} };

  it("keeps a field-check row after the selected work even without a keyword match", () => {
    const answers = parseFirstTimeAnswers({ ...request, customJob: "  후드 청소  " });
    const draft = buildFirstTimeDraft(answers, new Map());
    expect(draft.jobs).toEqual(["washing", "custom"]);
    expect(draft.rows.at(-1)).toMatchObject({
      fields: { process: "후드 청소" }, needsCheck: true, placeholder: true,
      origin: { jobId: "custom", answered: false, libraryVersion: null },
    });
  });

  it("counts Unicode characters and rejects overlong or multiline job names", () => {
    const parse = (customJob: unknown) => parseFirstTimeAnswers({ ...request, customJob });
    expect(parse("가".repeat(30)).customJob).toBe("가".repeat(30));
    for (const invalid of ["가".repeat(31), "청소\n배달", {}, 7]) expect(() => parse(invalid)).toThrow();
  });


});

const names = ["재고 조사", "디자이너 채용·급여·교육", "후드 세척", "발주", "거래처 방문"];
const custom = { business: "korean", jobs: [], customOnly: true as const, presence: {} };
const suggest = async () => [];
const parse = (customJobs: string[]) => parseFirstTimeAnswers({ ...custom, customJobs }, { allIndustries: true });

it("keeps five distinct custom jobs for guest, member and carry", async () => {
  const answers = parse(names);
  let packet = "";
  const storage = { getItem: () => packet, setItem: (_: string, value: string) => { packet = value; }, removeItem: () => { packet = ""; } };
  saveCarry(storage, answers, 10);
  expect(readCarry(storage, 11, () => true)).toMatchObject({ customJobs: names });
  for (const guest of [true, undefined] as const) {
    const draft = await firstTimeDraft({ answers, suggest, guest });
    expect(draft.rows.map(row => row.fields.process)).toEqual(names);
    expect(new Set(draft.rows.map(row => row.origin.jobId)).size).toBe(5);
  }
  expect(parse(["발주", " 발주 "])).toMatchObject({ customJobs: ["발주"] });
  expect(() => parse([...names, "운반"])).toThrow();
  saveCarry(storage, { ...custom, customJob: "발주" }, 12);
  expect(readCarry(storage, 13, () => true)).toMatchObject({ customJob: "발주" });
});
it("ignores legacy concepts and does not query or return candidates", async () => {
  for (const legacy of [{ customJob: names[1], customConcept: "C-A" }, { customJobs: names, customConcepts: [null, null, "C-B", null, null] }]) {
    const storage = { getItem: () => JSON.stringify({ v: 3, savedAt: 10, answers: { ...custom, ...legacy, rowAnswers: {} } }), removeItem: () => undefined };
    const saved = readCarry(storage, 11, () => true);
    expect(saved).toMatchObject("customJob" in legacy ? { customJob: names[1] } : { customJobs: names });
    expect(saved).not.toHaveProperty("customConcept");
    expect(saved).not.toHaveProperty("customConcepts");
    const answers = parseFirstTimeAnswers({ ...custom, ...legacy }, { allIndustries: true });
    let calls = 0;
    const input = { answers, suggest, searchLibrary: async () => { calls++; return []; } };
    const preview = await firstTimePreview(input);
    expect(preview).not.toHaveProperty("customJobCandidates");
    expect(preview).not.toHaveProperty("candidatesByJob");
    expect((await firstTimeDraft(input)).rows.every(r => r.placeholder)).toBe(true);
    expect(calls).toBe(0);
  }
});

it("groups each field check by its own work, including old saved rows", async () => {
  const { rows } = await firstTimeDraft({ answers: parse(names), suggest });
  const items = rows.map(row => ({ id: row.jobId, fields: row.fields, scale: {} }));
  expect(groupRisks(items).map(g => g.name)).toEqual(names);
  for (const { fields } of items) {
    expect(fields.hazard).toBe("이 일에서 다칠 수 있는 상황을 적어 주세요");
    expect(stripGuide(fields.hazard!)).toBe("");
  }
  const old = "청소 — 준비된 질문이 없어요. 이 일의 위험을 현장에서 확인해 적어 주세요";
  expect(groupRisks([{ id: "old", fields: { process: "청소", hazard: old }, scale: {} }])[0].name).toBe("청소");
  expect(stripGuide(old)).toBe("청소");
});
