import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import RiskLedgerPage from "@/app/tools/risk-ledger/page";
import { RiskLedgerWorkspace } from "@/components/RiskLedgerWorkspace";
import { industryOptions as options } from "@/lib/risk-v0/first-time/industry-options";
import rawCatalog from "@/lib/risk-v0/first-time/industry-options.json";
import { libraryReview } from "@/lib/risk-v0/first-time/library-review";
import { businessType } from "@/lib/risk-v0/first-time/business-types";
import { firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { parseFirstTimeAnswers } from "@/lib/risk-v0/first-time/create";
import { readCarry, saveCarry } from "@/lib/risk-v0/first-time/carry";
import { findBusinessType, findIndustries } from "@/lib/risk-v0/first-time/industry-search";

describe("업종 제안", () => {
  it("matches type lookup by complete normalized aliases without shipping process or hazard data", () => {
    for (const term of ["미용실", "헤어- 샵", "네일"]) {
      expect(findBusinessType(options, term)?.industry.id).toBe("90504");
    }
    expect(findBusinessType(options, "재생수지")?.type.label).not.toBe("생수");
    expect(findBusinessType(options, "미용실 주변")).toBeUndefined();
    expect(findBusinessType(options, "학원")?.type.id).toBe("academy");
    expect(JSON.stringify(options)).not.toMatch(/processes|concept_id|K90504-02|T07298|hazards/);
  });
  it("keeps split business types separate and carries the selected type and row keys until saved", async () => {
    const selections = [
      ["미용실", "beauty", /샴푸/, /네일|아세톤/],
      ["네일", "nail", /네일/, /샴푸|염색/],
      ["가사도우미", "care", /청소/, /목욕|거동/],
      ["방문목욕", "home-care", /목욕/, /식사 준비/],
      ["장례식장", "funeral", /조문객/, /벌초/],
    ] as const;
    for (const [query, typeId, include, exclude] of selections) {
      const match = findBusinessType(options, query);
      expect(match?.type.id).toBe(typeId);
      const business = match!.industry.id;
      const jobs = (await firstTimeJobs(business, undefined, typeId)).filter(j => j.initial).flatMap(j => j.codes ?? [j.id]);
      const answers = { business, typeId, jobs };
      const preview = await firstTimePreview({ answers, guest: true, suggest: async () => [] });
      const text = preview.rows.map(r => r.job + r.hazard).join(" ");
      expect(text).toMatch(include);
      expect(text).not.toMatch(exclude);
      const values = new Map<string, string>();
      const storage = {
        setItem: (key: string, value: string) => values.set(key, value),
        getItem: (key: string) => values.get(key) ?? null,
        removeItem: (key: string) => values.delete(key)
      };
      const key = preview.rows[0].key;
      saveCarry(storage, { ...answers, presence: { [key]: "no" } }, 100);
      expect(readCarry(storage, 101, () => true)).toMatchObject({ ...answers, rowAnswers: { [key]: { value: "no" } } });
      expect(readCarry(storage, 102, () => true)).toMatchObject({ business: answers.business });
    }
  });

  it("preserves every process and every supplemental hazard for all business types", async () => {
    const { default: hazards } = await import("@/lib/risk-v0/first-time/type-hazards.json");
    const { default: plans } = await import("@/lib/risk-v0/first-time/type-processes.json");
    let seen = 0, offeredBefore = 0;
    for (const entry of plans) {
      for (const type of entry.types) {
        const business = entry.industry;
        const typeId = type.id;
        const jobs = await firstTimeJobs(business, undefined, typeId);
        const codes = jobs.flatMap(j => [...(j.codes ?? [j.id]), ...(j.twins ?? [])]).filter(id => !id.startsWith("S-"));
        const source = businessType(business, typeId)!;
        const catalog = source.definition.jobs.map(j => j.id).filter(id => !id.startsWith("S-"));
        expect(catalog.sort()).toEqual([...entry.order].sort());
        // 공용 검수에서 그 사업이 하지 않는다고 본 일만 고르기에서 빠진다.
        const { hidden, initial } = libraryReview(business, typeId);
        const offered = source.menu ? source.menu.flatMap(j => j.codes).filter(id => !id.startsWith("S-")).sort() : catalog;
        expect(codes.sort()).toEqual(offered.filter(id => source.menu || !hidden.has(id)));
        const selected = jobs.filter(j => j.initial).flatMap(j => j.codes ?? [j.id]);
        expect(selected.filter(id => !id.startsWith("S-")).sort()).toEqual(source.menu
          ? source.menu.filter(j => j.initial).flatMap(j => j.codes).filter(id => !id.startsWith("S-")).sort()
          : [...new Set([...type.processes, ...initial])].filter(id => !id.startsWith("S-") && !hidden.has(id)).sort());
        const added = hazards.find(h => h.industry === business && h.id === typeId);
        if (!added) continue;
        const answers = { business, typeId, jobs: selected };
        const preview = await firstTimePreview({ answers, suggest: async () => [] });
        // 공용 검수에서 더한 큰 사고는 따로 대조한다.
        const missing = source.menu ? [] : selected.flatMap(id => libraryReview(business, typeId).adds(id).map(item => id + ":" + item.id));
        const isAdded = (key: string) => missing.includes(key);
        expect(preview.rows.filter(row => isAdded(row.key))).toHaveLength(missing.length);
        const visible = preview.rows.filter(row => row.key.startsWith("S-") && !isAdded(row.key));
        // Check all legacy sentences and keys, including those no longer offered by default.
        const extras = source.menu ? [...source.extra].flatMap(([job, items]) => items.map(item => ({
          key: job + ":" + item.id, hazard: item.hazard, controlMeasure: item.measures.join("\n")
        }))) : visible;
        const sourceJobs: { hazards: { hazard: string; measure: string; concept_id: string | null }[] }[] = added.jobs;
        // 따로 검수하지 않은 사업은 공용 검수(감춘 일·뺀 문장·고친 문장)를 거친 것과 같아야 한다.
        const extraIds = [...source.extra.keys()];
        const original = sourceJobs.flatMap((job, n) => source.menu ? job.hazards : hidden.has(extraIds[n]) ? [] : job.hazards.flatMap(item => {
          const fixed = libraryReview(business, typeId).find(extraIds[n], item.hazard, item.measure);
          return fixed === null ? [] : fixed ? [{ ...item, hazard: fixed[0], measure: fixed[1] }] : [item];
        }));
        // 이름이 같은 일은 표에서 한곳에 모이므로 순서가 아니라 줄로 견준다
        const byHazard = (a: { hazard: string }, b: { hazard: string }) => a.hazard < b.hazard ? -1 : a.hazard > b.hazard ? 1 : 0;
        extras.sort(byHazard);
        original.sort(byHazard);
        offeredBefore += sourceJobs.flatMap(job => job.hazards).length;
        expect(extras.map(row => row.hazard)).toEqual(original.map(row => row.hazard));
        expect(new Set(extras.map(row => row.key)).size).toBe(original.length);
        for (const [i, row] of extras.entries()) {
          expect(row.controlMeasure).toBe(original[i].measure);
          if (original[i].concept_id) expect(row.key.split(":")[1]).toBe(original[i].concept_id);
        }
        parseFirstTimeAnswers({ ...answers, presence: Object.fromEntries(visible.map(row => [row.key, "yes"])) }, { allIndustries: true });
        seen += original.length;
      }
    }
    expect(offeredBefore).toBe(1156);
    expect(seen).toBeGreaterThan(900);
  });
  it("서버 플래그가 정확히 true일 때만 화면에 업종 목록을 보낸다", () => {
    try {
      vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
      for (const value of [undefined, "false", "1", "true"]) {
        vi.stubEnv("SAFECLAW_FIRST_TIME_ALL_INDUSTRIES", value);
        // 261213 — 화면 아래에 안내·FAQ가 붙어 자식이 여럿이므로 작업 화면을 찾아 읽는다.
        const workspace = [RiskLedgerPage().props.children].flat().find(child => child?.type === RiskLedgerWorkspace);
        expect(workspace.props.industries).toBe(value === "true" ? options : undefined);
      }
    } finally { vi.unstubAllEnvs(); }
  });
  it("1단계 모집단과 질문 수를 코드별로 대조한다", () => {
    const source = ["restaurant", "all"].flatMap(scope => {
      const { reports }: { reports: { business: string; label: string; questionCount: number }[] } =
        JSON.parse(readFileSync(`evaluation/first-time-all-industries/repro-${scope}.json`, "utf8"));
      return reports.map(({ business: id, label, questionCount }) => ({ id, label, questionCount }));
    });
    expect(rawCatalog).toEqual(source);
  });
  it("정확 일치, 겹친 낱말 수, 같은 경우 코드 순이다", () => {
    const list = ["창고", "냉장 창고", "냉장 창고 관리", "냉장고", "인쇄"].map((label, i) => ({ id: String(i), label, questionCount: 0 }));
    for (const input of [list, [...list].reverse()]) {
      expect(findIndustries(input, "냉장 창고", true).map(x => x.id)).toEqual(["1", "2", "0", "3"]);
      expect(findIndustries(input, "창고 냉장").map(x => x.id)).toEqual(["1", "2"]);
    }
    expect(findIndustries(options, "한식 일반 음식점업", true).map(x => x.id)).toContain("91002");
    expect(findIndustries(options, "해당없음", true)).toEqual([]);
  });
});

it.each([
  ["빵 공장", "20004"], ["제과", "20004"], ["토사채취", "10310"], ["모래 채취", "10310"], ["어선", "70001"], ["고기잡이", "70001"],
  ["어업", "70001"], ["콘크리트 공장", "21801"], ["인쇄소", "20604"], ["옥상 방수", "C00013"], ["샷시", "C00017"], ["물류창고", "50006"], ["돼지 농장", "80005"],
  ["고깃배", "70001"], ["밭농사", "80001"], ["금형집", "22417"], ["타일 시공", "C00014"]
])("세부 유형이 없는 업종을 일상 말 「%s」로 찾는다", (word, id) => {
  expect(findIndustries(options, word).slice(0, 3).map(option => option.id)).toContain(id);
});

it("일상 말은 사업장 조회로 찾은 정식 업종 이름에는 쓰지 않는다", () => {
  const pair = [{ ...options[0], id: "1", label: "어류포획업", types: undefined, search: ["어선"] }, { ...options[0], id: "2", label: "어선건조업", types: undefined }];
  expect(findIndustries(pair, "어선").map(option => option.id)).toContain("1");
  expect(findIndustries(pair, "어선", true).map(option => option.id)).not.toContain("1");
});

it.each([["프레스 공장", "21827", "press"], ["네일아트", "90504", "nail"], ["간병", "90504", "home-care"]])("세부 유형을 일상 말 「%s」로 찾는다", (word, id, type) => {
  const found = findBusinessType(options, word);
  expect([found?.industry.id, found?.type.id]).toEqual([id, type]);
});
