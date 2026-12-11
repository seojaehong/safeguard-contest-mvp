import { expect, it } from "vitest";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { buildFirstTimeDraft } from "@/lib/risk-v0/first-time/draft";
import { krasIndustryDefinition } from "@/lib/risk-v0/first-time/industries";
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

it("localizes both stored fields for reviewed and field-check rows and searches either name", async () => {
  const def = definition("22406", [["T04574", "FRAME가공"], ["T06859", "BLANK작업"]]);
  const concept = "C-CAUGHT_IN-MIXER_CRUSHER-CHEM_HANDLING";
  const input = { answers: { business: def.id, jobs: [], presence: {} }, readIndustry: async () => def,
    suggest: async (code: string) => code === "T04574" ? [suggestion(concept, "원문")] : [] };
  const { rows } = await firstTimeDraft(input);
  expect(rows[0].fields).toMatchObject({ process: "프레임 가공", hazard: expect.stringMatching(/^프레임 가공 설비의/u) });
  expect(rows[1].fields).toMatchObject({ process: "블랭킹 작업", hazard: expect.stringMatching(/^블랭킹 작업 — 준비된 질문/u) });
  expect((await firstTimePreview(input)).rows[0].hazard).toBe(rows[0].fields.hazard);
  const options = await firstTimeJobs(def.id, input.readIndustry);
  for (const term of ["BLANK작업", "블랭킹 작업"]) {
    expect(findJobs(options, term).map(job => [job.id, job.label])).toEqual([["T06859", "블랭킹 작업"]]);
  }
});

it("keeps translated name collisions separate and answers every row for the same checkbox label", async () => {
  const def = definition("22406", [["T001", "FRAME가공"], ["T002", "프레임 가공"]]);
  const preview = await firstTimePreview({
    answers: { business: def.id, jobs: [] }, readIndustry: async () => ({ ...def, fitGroup: "restaurant" }),
    suggest: async () => Array.from({ length: 41 }, (_, i) =>
      suggestion(`C-TEST-${i}`, i % 2 ? "넘어질 위험" : "넘어질 수 있다."))
  });
  const [family] = planQuestions(preview.rows);
  expect(family.jobs?.map(job => [job.name, job.items.length, job.items[0].text])).toEqual([
    ["프레임 가공", 1, "넘어질 수 있어요"], ["프레임 가공", 1, "넘어질 수 있어요"]
  ]);
  const keys = family.jobs![0].items[0].keys;
  const answers = presenceFromGroupAnswers([family], { [family.group]: {
    presence: "no", leaves: Object.fromEntries(keys.map(key => [key, "no" as const]))
  } });
  expect(Object.keys(answers)).toEqual(Array.from({ length: 41 }, (_, i) => `T001:C-TEST-${i}`));
  expect(family.jobs![1].items[0].keys).toEqual(Array.from({ length: 41 }, (_, i) => `T002:C-TEST-${i}`));
});

const fumes = suggestion("C-OTHER-NONE-COOKING", "급식 조리실에서 조리흄을 들이마실 수 있다.");
const kitchen = "주방에서 조리흄을 들이마실 수 있다.";

it.each(["T07280", "T07287"])("localizes the reviewed 91002 restaurant alias %s", async code => {
  const def = definition("91002", [[code, "조리"]]);
  const input = { answers: { business: def.id, jobs: [code], presence: {} },
    readIndustry: async () => def, suggest: async () => [fumes] };
  expect((await firstTimePreview(input)).rows[0].hazard).toBe(kitchen);
  expect((await firstTimeDraft(input)).rows[0].fields.hazard).toBe(kitchen);
});

it.each([["91002", "T07309"], ["90714", "T07258"], ["50106", "T1"], ["50109", "T1"], ["10301", "T1"]])(
  "keeps the source sentence for %s:%s", (business, code) => {
    const def = definition(business, [[code, "일"]]);
    const reviewed = { ...fumes, source: "kosha" as const, citation: "fixture" };
    const { rows } = buildFirstTimeDraft({ business, jobs: [], presence: {} }, new Map([[code, [reviewed]]]), def);
    expect(rows[0].fields.hazard).toBe(fumes.hazard);
  }
);

it("uses the same restaurant wording for custom candidates and the selected draft", async () => {
  const input = { answers: { business: "korean", jobs: [], customOnly: true as const, customJob: "조리 보조", presence: {} },
    suggest: async () => [], searchLibrary: async () => [{ concept: fumes.id, hazard: fumes.hazard }] };
  expect((await firstTimePreview(input)).customJobCandidates).toEqual([{ concept: fumes.id, hazard: kitchen }]);
  expect((await firstTimeDraft({ ...input, answers: { ...input.answers, customConcept: fumes.id } })).rows[0].fields)
    .toMatchObject({ process: "조리 보조", hazard: kitchen });
  const preview = await firstTimePreview({ answers: { business: "korean", jobs: ["cooking"] }, suggest: async () => [fumes] });
  expect(planQuestions(preview.rows)[0].text).toBe("주방에서 조리흄을 들이마실 수 있나요?");
});
