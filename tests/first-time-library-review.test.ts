import { describe, expect, it } from "vitest";
import { buildFirstTimeDraft } from "@/lib/risk-v0/first-time/draft";
import { hazardId, libraryReview, pairId } from "@/lib/risk-v0/first-time/library-review";
import { businessType } from "@/lib/risk-v0/first-time/business-types";
import data from "@/lib/risk-v0/first-time/library-review.json";
import { firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { createFirstTimeSuggest, supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { snapshotClient } from "./acceptance/helpers/batch-snapshot";
import reviews from "@/lib/risk-v0/first-time/type-review.json";

type Data = {
  copies: Record<string, string[]>; drops: Record<string, Record<string, string[]>>;
  hidden: Record<string, string[]>; initial: Record<string, string[]>;
  levels: Record<string, string>; fills: Record<string, string[] | null>;
  adds: Record<string, Record<string, { hazard: string; measure: string; level: string }[]>>;
};
const blank = /현장에서 확인해|상황을 적어/u;
const review = data as Data;

describe("공용 위험 문장 검수 자료", () => {
  it("고친 문장은 위험과 대책이 모두 있고 대책은 한 줄씩 끝맺는다", () => {
    for (const [id, pair] of Object.entries(review.copies)) {
      expect(id).toMatch(/^[\da-f]{12}$/u);
      expect(pair).toHaveLength(2);
      const [hazard, measure] = pair;
      expect(hazard.trim().length, id).toBeGreaterThan(5);
      expect(hazard, id).not.toContain("\n");
      for (const line of measure.split("\n")) expect(line, id).toMatch(/다$/u);
    }
  });

  it("따로 검수한 사업에는 공용 검수를 겹쳐 적용하지 않는다", () => {
    const done = new Set(reviews.map(item => `${item.industry}/${item.typeId}`));
    for (const part of [review.drops, review.hidden, review.initial, review.adds]) {
      expect(Object.keys(part).filter(key => done.has(key))).toEqual([]);
    }
  });

  it("처음부터 골라 둘 일은 감춘 일이 아니고 그 사업에 있는 일이다", () => {
    for (const [key, jobs] of Object.entries(review.initial)) {
      const [industry, typeId] = key.split("/");
      const selected = businessType(industry, typeId);
      expect(selected, key).toBeTruthy();
      for (const id of jobs) {
        expect(review.hidden[key] ?? [], key).not.toContain(id);
        expect(selected?.initial.has(id), key).toBe(true);
      }
    }
  });

  it("자료에 없는 문장은 그대로 두고, 뺄 문장은 null, 고친 문장은 새 글로 준다", () => {
    expect(libraryReview("없는업종").find("T00000", "가", "나")).toBeUndefined();
    const [id, pair] = Object.entries(review.copies)[0] ?? [];
    expect(pairId("가\n\"나", "다")).toBe("4e1b9a7d2fc8");
    if (id) expect(pair).toHaveLength(2);
    const [key, jobs] = Object.entries(review.drops)[0] ?? [];
    if (key) {
      const [industry, typeId] = key.split("/");
      expect(libraryReview(industry, typeId === "all" ? undefined : typeId)).toBeTruthy();
      expect(Object.values(jobs).flat().every(value => /^[\da-f]{12}$/u.test(value))).toBe(true);
    }
  });

  it("채운 줄과 더한 사고는 위험·대책·수준이 모두 있고, 같은 일에 같은 위험을 두 번 더하지 않는다", () => {
    const ok = (hazard: string, measure: string, level: string) => {
      expect(hazard.trim().length, hazard).toBeGreaterThan(5);
      expect(hazard).not.toMatch(/\n/u);
      expect(hazard).not.toMatch(blank);
      expect(["상", "중", "하"], hazard).toContain(level);
      for (const line of measure.split("\n")) expect(line, hazard).toMatch(/다$/u);
    };
    for (const [key, row] of Object.entries(review.fills)) {
      expect(key).toMatch(/^[TS][-\da-f]+:C-/u);
      if (row) ok(row[0], row[1], row[2]);
    }
    for (const [key, jobs] of Object.entries(review.adds)) for (const [job, rows] of Object.entries(jobs)) {
      expect(review.hidden[key] ?? [], key).not.toContain(job);
      expect(new Set(rows.map(row => row.hazard)).size, `${key} ${job}`).toBe(rows.length);
      for (const row of rows) ok(row.hazard, row.measure, row.level);
    }
    for (const [id, level] of Object.entries(review.levels)) {
      expect(id).toMatch(/^[\da-f]{12}$/u);
      expect(["상", "중", "하"]).toContain(level);
    }
  });

  const draft = (job: string, items: { id: string; hazard: string; source?: string }[], presence: Record<string, "yes" | "no"> = {}) => buildFirstTimeDraft(
    { business: "51002", jobs: [job], customOnly: false, presence } as never,
    new Map([[job, items.map(row => ({ source: "supplement", ...row, measures: ["바로 치운다"], task: null, agent: null, harm: null, severity: 3, legalBasis: [] }))]]) as never,
    { id: "51002", jobs: [{ id: job, label: "원고편집", procCodes: [job] }] } as never, true
  );

  it("같은 일에 같은 위험이 두 번 있으면 한 번만 싣고, 없어요로 뺀 위험은 다른 열쇠로 돌아오지 않는다", () => {
    const rows = [{ id: "C-A", hazard: "바닥에 늘어진 전선에 걸려 넘어질 위험" }, { id: "C-B", hazard: "바닥에 늘어진 전선에 걸려 넘어질 위험" }];
    expect(draft("T99999", rows).rows.filter(row => row.fields.hazard === rows[0].hazard)).toHaveLength(1);
    expect(draft("T99999", rows, { "T99999:C-A": "no" }).rows.filter(row => row.fields.hazard === rows[0].hazard)).toHaveLength(0);
  });

  it("빼기로 한 줄에 예전 답이 남아 있어도 오류 없이 그 줄만 뺀다", () => {
    const [key] = Object.entries(review.fills).find(([, row]) => row === null)!;
    const at = key.indexOf(":"), job = key.slice(0, at), id = key.slice(at + 1);
    const library = libraryReview("51002");
    expect(library.fill(job, id)).toBeNull();
    const made = draft(job, [{ id, hazard: "다른 현장의 문장", source: "library" }, { id: "C-A", hazard: "남는 줄" }], { [key]: "yes" });
    expect(made.rows.map(row => row.conceptId)).toEqual(["C-A"]);
    expect(library.fill("T99999", "C-A")).toBeUndefined();
    expect(library.level("검수 자료에 없는 문장")).toBeUndefined();
    const [saved] = Object.keys(review.levels);
    expect(hazardId("가")).not.toBe(saved);
  });
});

it("이름이 같은 일의 줄은 번호가 달라도 표에서 한곳에 모인다", async () => {
  const jobs = (await firstTimeJobs("91001", undefined, "supply")).filter(job => job.initial).flatMap(job => job.codes ?? [job.id]);
  const { rows } = await firstTimePreview({ answers: { business: "91001", typeId: "supply", jobs },
    suggest: createFirstTimeSuggest(supabaseHazardSuggestionReader(snapshotClient().client), { excludeNoncommercial: true }) });
  const names = rows.map(row => row.job);
  const runs = names.filter((name, i) => name !== names[i - 1]);
  expect(names.length).toBeGreaterThan(20);
  expect(runs).toHaveLength(new Set(names).size);
}, 60_000);
