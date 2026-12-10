import { describe, expect, it } from "vitest";
import { krasIndustryDefinition, restaurantDefinition } from "@/lib/risk-v0/first-time/industries";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { industryOptions } from "@/lib/risk-v0/first-time/industry-options";
import rawOptions from "@/lib/risk-v0/first-time/industry-options.json";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";

const rows = [
  { sclsf_cd: "90001", sclsf_nm: "합성 서비스업", unit_cd: "P00001" },
  { sclsf_cd: "C00005", sclsf_nm: "합성 건설업", unit_cd: "P00010" },
  { sclsf_cd: "99998", sclsf_nm: "빈 업종", unit_cd: null },
  { sclsf_cd: "50108", sclsf_nm: "특수화물운수업", unit_cd: null },
  { sclsf_cd: "10301", sclsf_nm: "석회석광업", unit_cd: "P00001" },
  { sclsf_cd: "10309", sclsf_nm: "쇄석채취업", unit_cd: "P00020" }
];
const processes = [
  { parent_kind: "sclsf", parent_cd: "50108", proc_cd: "T05301", seq: 1, name: "예약/검사" },
  { parent_kind: "unit", parent_cd: "P00020", proc_cd: "T00020", seq: 1, name: "쇄석" },
  { parent_kind: "unit", parent_cd: "P00001", proc_cd: "T00001", seq: 1, name: "접수" },
  { parent_kind: "sclsf", parent_cd: "90001", proc_cd: "T00002", seq: 2, name: "이용자의 신청을 접수하고 처리 결과를 전달하는 일" },
  { parent_kind: "sclsf", parent_cd: "90001", proc_cd: "T00001", seq: 1, name: "접수" },
  { parent_kind: "construction_unit", parent_cd: "P00010", proc_cd: "T00010", seq: 1, name: "반입" }
];

describe("first-time KRAS catalog", () => {
  it("uses both parent keys, a stable order, and one job per process", () => {
    const definition = krasIndustryDefinition("90001", rows, processes);
    expect(definition?.jobs.map(j => j.id)).toEqual(["T00001", "T00002"]);
    expect(definition).toEqual(krasIndustryDefinition("90001", rows.toReversed(), processes.toReversed()));
    expect(definition?.jobs[1]).toMatchObject({ label: "이용자의 신청을 접수하고 처리 결과를 전달하는 일", displayLabel: expect.stringMatching(/…$/u) });
  });
  it("includes construction units and leaves an explicit row for known industries with no processes", () => {
    expect(krasIndustryDefinition("C00005", rows, processes)?.jobs[0].procCodes).toEqual(["T00010"]);
    expect(krasIndustryDefinition("99998", rows, processes)?.jobs).toEqual([{ id: "unlisted", label: "빈 업종 현장 확인", procCodes: [] }]);
    expect(krasIndustryDefinition("99999", rows, processes)).toBeUndefined();
    expect(restaurantDefinition("constructor")).toBeUndefined();
  });

  it.each([
    ["50106", "50108", "T05301"], ["50109", "50108", "T05301"], ["10301", "10309", "T00020"]
  ])("%s keeps its identity and uses %s jobs, reviewed hazards and question count", async (business, source, job) => {
    const option = industryOptions.find(row => row.id === business);
    const donor = industryOptions.find(row => row.id === source);
    expect(option?.label).not.toBe(donor?.label);
    expect(option?.questionCount).toBeGreaterThan(0);
    // 질문 수는 업종마다 따로 잰 값이다 — 빌리는 업종은 공급 업종 고유의 K 공정을 받지 않으니 공급 업종보다 많을 수 없다
    expect(option?.questionCount).toBe(rawOptions.find(row => row.id === business)?.questionCount);
    expect(option!.questionCount).toBeLessThanOrEqual(donor!.questionCount);

    const readIndustry = async (code: string) => krasIndustryDefinition(code, rows, processes);
    const jobs = await firstTimeJobs(business, readIndustry);
    expect(jobs.map(row => row.id)).toEqual([job]);
    // 빌려 쓰는 것은 공급 업종의 KRAS 공정뿐 — 공급 업종 고유의 KOSHA 카탈로그 공정(K…)은 따라가지 않는다
    const donorKras = (await firstTimeJobs(source, readIndustry)).filter(row => !row.id.startsWith("K"));
    expect(jobs).toEqual(donorKras);

    const item: HazardSuggestion = {
      source: "library", id: "C-COLLISION-NONE-GENERAL", hazard: "충돌", measures: ["통로 확보"],
      harm: null, agent: null, task: null, hazardGroup: null, severity: 2, legalBasis: [], sources: [],
      status: "overlap_passed", statusLabel: null, restricted: null, weight: 1
    };
    const suggest = async (proc: string) => proc === job ? [item] : [];
    const preview = await firstTimePreview({ answers: { business, jobs: [] }, suggest, readIndustry });
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows).toEqual((await firstTimePreview({ answers: { business: source, jobs: [] }, suggest, readIndustry })).rows
      .filter(row => !row.key.startsWith("K")));
    const draft = await firstTimeDraft({ answers: { business, jobs: [], presence: {} }, suggest, readIndustry });
    expect(draft.rows[0].origin).toMatchObject({ business, jobId: job, conceptId: item.id });
  });
});
