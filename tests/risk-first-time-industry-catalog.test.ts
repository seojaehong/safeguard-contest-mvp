import { describe, expect, it } from "vitest";
import { krasIndustryDefinition, restaurantDefinition } from "@/lib/risk-v0/first-time/industries";

const rows = [
  { sclsf_cd: "90001", sclsf_nm: "합성 서비스업", unit_cd: "P00001" },
  { sclsf_cd: "C00005", sclsf_nm: "합성 건설업", unit_cd: "P00010" },
  { sclsf_cd: "50106", sclsf_nm: "구역화물운수업", unit_cd: null }
];
const processes = [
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
    expect(definition?.jobs[1]).toMatchObject({ label: processes[1].name, displayLabel: expect.stringMatching(/…$/u) });
  });
  it("includes construction units and leaves an explicit row for known industries with no processes", () => {
    expect(krasIndustryDefinition("C00005", rows, processes)?.jobs[0].procCodes).toEqual(["T00010"]);
    expect(krasIndustryDefinition("50106", rows, processes)?.jobs).toEqual([{ id: "unlisted", label: "구역화물운수업 현장 확인", procCodes: [] }]);
    expect(krasIndustryDefinition("99999", rows, processes)).toBeUndefined();
    expect(restaurantDefinition("constructor")).toBeUndefined();
  });
});
