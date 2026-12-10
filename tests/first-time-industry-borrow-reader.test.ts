// 운영 조회기(supabaseHazardSuggestionReader.firstTimeIndustry)가 공정을 빌려 쓰는 업종에서 제공 업종 코드로 KRAS 를 읽는지 —
// 이 줄이 되돌려지면 50106·50109·10301 이 「업종을 다시 골라 주세요」(400)가 된다(261208 3모델 검토 지적).
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";

type Call = { table: string; op: string; args: unknown[] };

function fakeClient(tables: Record<string, Array<Record<string, unknown>>>, calls: Call[]): SupabaseClient {
  const query = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let range: [number, number] | null = null;
    const q: Record<string, unknown> = {
      select: (...args: unknown[]) => { calls.push({ table, op: "select", args }); return q; },
      eq: (col: string, value: unknown) => { calls.push({ table, op: "eq", args: [col, value] }); rows = rows.filter(r => r[col] === value); return q; },
      in: (col: string, values: unknown[]) => { calls.push({ table, op: "in", args: [col, values] }); rows = rows.filter(r => values.includes(r[col])); return q; },
      order: () => q,
      range: (from: number, to: number) => { range = [from, to]; return q; },
      then: (resolve: (v: { data: unknown; error: null }) => unknown) =>
        resolve({ data: range ? rows.slice(range[0], range[1] + 1) : rows, error: null })
    };
    return q;
  };
  return { from: (table: string) => query(table) } as unknown as SupabaseClient;
}

const industries = [
  { sclsf_cd: "50108", sclsf_nm: "특수화물운수업", unit_cd: null },
  { sclsf_cd: "50107", sclsf_nm: "기타화물운수업", unit_cd: "P00175" },
  { sclsf_cd: "50106", sclsf_nm: "구역화물운수업", unit_cd: null }
];
const processes = [
  { id: 3, parent_kind: "sclsf", parent_cd: "50108", proc_cd: "T05301", name: "예약/검사", seq: 1 },
  { id: 4, parent_kind: "sclsf", parent_cd: "50108", proc_cd: "T05302", name: "적기/적재", seq: 2 },
  { id: 1, parent_kind: "unit", parent_cd: "P00175", proc_cd: "T05295", name: "집화", seq: 1 },
  { id: 2, parent_kind: "unit", parent_cd: "P00175", proc_cd: "T05296", name: "간선수송(1차)", seq: 2 }
];

describe("운영 조회기 — 공정 빌려 쓰기", () => {
  it("50106 을 읽으면 KRAS 는 50108 로 조회하고 일 목록이 비지 않는다(업종 코드는 50106 그대로)", async () => {
    const calls: Call[] = [];
    const reader = supabaseHazardSuggestionReader(fakeClient({ kras_industries: industries, kras_processes: processes }, calls));
    const def = await reader.firstTimeIndustry!("50106");
    expect(calls.find(c => c.table === "kras_industries" && c.op === "eq")?.args).toEqual(["sclsf_cd", "50108"]);
    expect(def).toBeDefined();
    expect(def!.jobs.map(job => job.id)).toEqual(["T05301", "T05302"]);
    expect(def!.id).toBe("50106");
  });

  it("빌려 쓰지 않는 업종은 자기 코드로 조회한다", async () => {
    const calls: Call[] = [];
    const reader = supabaseHazardSuggestionReader(fakeClient({ kras_industries: industries, kras_processes: processes }, calls));
    await reader.firstTimeIndustry!("50107");
    expect(calls.find(c => c.table === "kras_industries" && c.op === "eq")?.args).toEqual(["sclsf_cd", "50107"]);
  });
});
