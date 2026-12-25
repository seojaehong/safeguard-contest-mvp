import { expect, it } from "vitest";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { buildFirstTimeDraft } from "@/lib/risk-v0/first-time/draft";
import { krasIndustryDefinition } from "@/lib/risk-v0/first-time/industries";
import names from "@/lib/risk-v0/first-time/process-names.json";
import { displayProcessName } from "@/lib/risk-v0/first-time/process-names";
import { findJobs } from "@/lib/risk-v0/first-time/industry-search";
import { processIndustryCode } from "@/lib/risk-v0/first-time/industry-borrow";
import { planQuestions, presenceFromGroupAnswers } from "@/lib/risk-v0/first-time/questions";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";

function suggestion(id: string, hazard: string): HazardSuggestion {
  return {
    id, hazard, source: "library", harm: { code: "FALL", label: "넘어짐" }, agent: null, task: null,
    measures: [], hazardGroup: null, severity: 3, legalBasis: [], sources: [], status: "published",
    statusLabel: null, restricted: null, weight: 1, libraryVersion: 1
  };
}

function definition(id: string, processes: [string, string][]) {
  const source = processIndustryCode(id);
  return krasIndustryDefinition(id, [{ sclsf_cd: source, sclsf_nm: source, unit_cd: null }],
    processes.map(([proc_cd, name], seq) => ({ parent_kind: "sclsf", parent_cd: source, proc_cd, name, seq })))!;
}

it("serves every display name with the original search alias and unchanged code", async () => {
  const entries = Object.entries(names);
  expect(entries).toHaveLength(629);
  const def = definition("99888", entries.map(([label], i) => ["T" + String(i).padStart(5, "0"), label]));
  const options = await firstTimeJobs(def.id, async () => def);
  // 고친 이름이 같은 일은 한 줄로 합치되, 코드와 원래 이름 검색은 하나도 잃지 않는다
  expect(options).toHaveLength(new Set(entries.map(([, label]) => label)).size);
  expect(options.flatMap(option => option.codes ?? [option.id]).sort()).toEqual(def.jobs.map(job => job.id).sort());
  for (const [index, [original, label]] of entries.entries()) {
    const option = options.find(item => (item.codes ?? [item.id]).includes(def.jobs[index].id))!;
    expect(displayProcessName(" " + original + " ")).toBe(label);
    expect(option.label).toBe(label);
    expect(option.displayLabel ?? option.label).toBe(label);
    for (const term of [original, label]) expect(findJobs([option], term)).toEqual([option]);
  }
  for (const key of ["__proto__", "constructor", "toString", "  입력한 일  "]) expect(displayProcessName(key)).toBe(key);
});

it("preserves ordinary words in hazard sentences even when they are also process names", () => {
  const def = definition("99888", [["T00001", "차량"]]);
  const hazard = "차량이 후진하거나 옆 차량과 부딪힐 수 있다.";
  const reviewed = { ...suggestion("C-TEST", hazard), source: "kosha" as const, citation: "fixture" };
  const { rows } = buildFirstTimeDraft({ business: def.id, jobs: [], presence: {} }, new Map([["T00001", [reviewed]]]), def);
  expect(rows[0].fields).toMatchObject({ process: names["차량"], hazard });
  expect(rows[0].question.text).toBe(hazard);
});

it("localizes both stored fields for reviewed and field-check rows and searches either name", async () => {
  const def = definition("22406", [["T04574", "FRAME가공"], ["T06859", "BLANK작업"]]);
  const concept = "C-CAUGHT_IN-MIXER_CRUSHER-CHEM_HANDLING";
  const input = { answers: { business: def.id, jobs: [], presence: {} }, readIndustry: async () => def,
    suggest: async (code: string) => code === "T04574" ? [suggestion(concept, "원문")] : [] };
  const { rows } = await firstTimeDraft(input);
  expect(rows[0].fields).toMatchObject({ process: "프레임 가공", hazard: expect.stringMatching(/^프레임 가공 설비의/u) });
  expect(rows[1].fields).toMatchObject({ process: "블랭킹 작업", hazard: "이 일에서 다칠 수 있는 상황을 적어 주세요" });
  expect((await firstTimePreview(input)).rows[0].hazard).toBe(rows[0].fields.hazard);
  const options = await firstTimeJobs(def.id, input.readIndustry);
  for (const term of ["BLANK작업", "블랭킹 작업"]) {
    expect(findJobs(options, term).map(job => [job.id, job.label])).toEqual([["T06859", "블랭킹 작업"]]);
  }
});

it("같은 문장은 일과 열쇠가 달라도 한 줄, 한 질문으로 합친다", async () => {
  const def = definition("22406", [["T001", "FRAME가공"], ["T002", "프레임 가공"]]);
  const preview = await firstTimePreview({
    answers: { business: def.id, jobs: [] }, readIndustry: async () => ({ ...def, fitGroup: "restaurant" }),
    suggest: async () => Array.from({ length: 41 }, (_, i) => suggestion(`C-TEST-${i}`, "넘어질 위험"))
  });
  const plan = planQuestions(preview.rows);
  expect(plan).toHaveLength(1);
  const keys = ["T001:C-TEST-0"];
  expect(plan[0].items.map(i => i.key)).toEqual(keys);
  expect(Object.keys(presenceFromGroupAnswers(plan, { [plan[0].group]: { presence: "no" } }))).toEqual(keys);
});

const fumes =suggestion("C-OTHER-NONE-COOKING", "급식 조리실에서 조리흄을 들이마실 수 있다.");
const kitchen = "주방에서 조리흄을 들이마실 수 있다.";

it.each(["T07280", "T07287"])("localizes the reviewed 91002 restaurant alias %s", async code => {
  const def = definition("91002", [[code, "조리"]]);
  const input = { answers: { business: def.id, jobs: [code], presence: {} },
    readIndustry: async () => def, suggest: async () => [fumes] };
  expect((await firstTimePreview(input)).rows).toEqual([]);
  await expect(firstTimeDraft({ ...input, answers: { ...input.answers, presence: { [`${code}:${fumes.id}`]: "yes" } } })).rejects.toThrow(/새로고침|초안에 없는 행/); // delta_12 §2
  const draft = buildFirstTimeDraft(input.answers, new Map([[code, [fumes]]]), def);
  expect(draft.rows[0].fields.hazard).toBe(kitchen);
});

it.each([["91002", "T07309"], ["90714", "T07258"], ["50106", "T1"], ["50109", "T1"], ["10301", "T1"]])(
  "keeps the source sentence for %s:%s", (business, code) => {
    const def = definition(business, [[code, "일"]]);
    const reviewed = { ...fumes, source: "kosha" as const, citation: "fixture" };
    const { rows } = buildFirstTimeDraft({ business, jobs: [], presence: {} }, new Map([[code, [reviewed]]]), def);
    expect(rows[0].fields.hazard).toBe(fumes.hazard);
  }
);
