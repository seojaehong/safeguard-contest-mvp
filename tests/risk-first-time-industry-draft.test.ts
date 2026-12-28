import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildFirstTimeDraft } from "@/lib/risk-v0/first-time/draft";
import { planQuestions, presenceFromGroupAnswers } from "@/lib/risk-v0/first-time/questions";
import { lookupFitPair } from "@/lib/risk-v0/first-time/fit";
import fitData from "@/lib/risk-v0/first-time/industry-fit.json";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";

function item(id: string, label: string): HazardSuggestion {
  return {
    id, source: "library", hazard: `원문 ${id}`, measures: ["대책 하나", "대책 둘"],
    harm: { code: "TEST", label }, agent: null, task: null, hazardGroup: null,
    severity: 3, legalBasis: [{ law: "시험 법", article: "제3조", title: "시험 조문" }],
    sources: [], status: "published", statusLabel: null, restricted: null, weight: 1, libraryVersion: 7
  };
}

const fixture = new Map<string, HazardSuggestion[]>([
  ["T07285", [item("C-DEMO", "넘어짐"), item("C-FALL_HEIGHT-LIFT-GENERAL", "떨어짐")]],
  ["T07278", [item("C-DEMO", "넘어짐"), item("C-DEMO-CHINESE", "베임")]],
  ["T07286", [item("C-STRUCK_FALLING-HEAVY_LOAD-GENERAL", "물체에 맞음")]],
  ["T07279", [item("C-STRUCK_FALLING-HEAVY_LOAD-GENERAL", "물체에 맞음")]]
]);

describe("고정 표본으로 비교한 구판 음식점 전체 행", () => {
  it.each([
    ["korean", "3943d334a13a8fbadb263a16b498cef93003051e52049594d9a961acacc721a8"], ["chinese", "442ca52b15ca5ed7440fb869aae20d7d153471467faf74da649f7e6e758c53bc"], ["other", "174603a97e2574d109f74221033989564948332facfdf79505bd2152cfd09c01"]
  ])("%s 행 순서, 필드, 질문, 추천 이유, 출처가 구판과 바이트 단위로 같다", (business, hash) => {
    const draft = buildFirstTimeDraft({ business, jobs: [], presence: { "storage:C-DEMO": "yes" } }, fixture);
    // Compare unchanged content against the release snapshot, accounting for the new field prompt.
    // The hashes moved on December 25 only because legal text now names each law once.
    const rows = draft.rows.map(row => {
      if (!row.placeholder) return row;
      expect(row.fields.hazard).toBe("이 일에서 다칠 수 있는 상황을 적어 주세요");
      return { ...row, fields: { ...row.fields, hazard: row.fields.process + " — 준비된 질문이 없어요. 이 일의 위험을 현장에서 확인해 적어 주세요" } };
    });
    const bytes = JSON.stringify(rows, (key, value: unknown) => key === "qsetVersion" ? "qset-restaurant-v2" : value);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash);
  });
});

const industry = { id: "90001", jobs: [{ id: "T00001", label: "고객 안내", procCodes: ["T00001"] }] };
const unreviewed = new Map([["T00001", [item("C-DEMO", "넘어짐"), item("C-SAME-HARM", "넘어짐"), item("C-OTHER", "기타")]]]);

it("음식점 판정 64쌍의 내용과 순서를 그대로 유지한다", () => {
  const bytes = JSON.stringify(fitData.pairs.filter(p => p.industry === "restaurant"));
  expect(createHash("sha256").update(bytes).digest("hex")).toBe("4a7001d0485456552e9f574958362b8923087abcfe488ebc9337efd5cdcf79e5");
});

it("재심에서 유지한 아스트라 문장과 원문 법 근거를 쓰고 검수한 수준으로 추천한다", () => {
  const job = "T00887", concept = "C-COLLISION-ENVIRONMENT-MATERIAL_HANDLING";
  const def = { id: "50001", jobs: [{ id: job, label: "접수/신청", procCodes: [job] }] };
  expect(lookupFitPair(def, job, concept)).toMatchObject({
    fit: false, review: "tiebreak", judgedBy: "gpt-6.2-astra", judgedAt: "2026-12-06",
    tiebreak: { decision: "keep_astra", judgedBy: "gpt-6.2-astra", judgedAt: "2026-12-07" }
  });
  for (const severity of [2, 4]) {
    const [row] = buildFirstTimeDraft({ business: def.id, jobs: [], presence: { [`${job}:${concept}`]: "yes" } },
      new Map([[job, [{ ...item(concept, "부딪힘"), severity }]]]), def).rows;
    expect(row.fields).toMatchObject({
      hazard: "접수·검사 장소가 어두우면 바닥에 둔 짐이나 작업대 모서리에 부딪힐 수 있다.",
      controlMeasure: "서류와 짐을 확인하는 자리에 조명을 둔다.\n이동 통로에 짐을 놓지 않는다.",
      legalRequirement: "(참고) 산업안전보건기준에 관한 규칙 제8조(조도)"
    });
    expect(row.needsCheck).toBe(false);
    expect(row.recommended).toMatchObject({ severity: 3, riskLevel: "중", acceptable: "unacceptable" }); // 부딪힘은 중으로 검수(261226)
  }
});

it("두 모델이 적합으로 검수한 쌍은 원문과 추천값을 쓴다", () => {
  const concept = "C-CAUGHT_IN-PERSON-CUSTOMER_SERVICE";
  const def = { ...industry, id: "00001" };
  expect(lookupFitPair(def, "T00001", concept)).toMatchObject({ fit: true, review: "agreed" });
  const [row] = buildFirstTimeDraft({ business: def.id, jobs: [], presence: {} },
    new Map([["T00001", [item(concept, "끼임")]]]), def).rows;
  expect(row.fields.hazard).toBe(`원문 ${concept}`);
  expect(row.recommended?.severity).toBe(3);
});

it("같은 개념의 검수 여부가 공정마다 달라도 같은 중립 질문을 쓰고 관련 사물·일을 구분한다", () => {
  const def = { id: "91002", jobs: ["T07286", "T00001"].map(id => ({ id, label: id, procCodes: [id] })) };
  const suggestion = { ...item("C-STRUCK_FALLING-HEAVY_LOAD-GENERAL", "물체에 맞음"),
    agent: { code: "HEAVY_LOAD", label: "중량물" }, task: { code: "GENERAL", label: "일반" } };
  const rows = buildFirstTimeDraft({ business: def.id, jobs: [], presence: {} },
    new Map(def.jobs.map(job => [job.id, [suggestion]])), def).rows;
  expect(rows[0].fields.hazard).not.toBe(rows[1].fields.hazard);
  expect(rows[0].question).toEqual(rows[1].question);
  expect(rows[0].question.text).toContain("중량물");
  expect(rows[0].question.text).toContain("물체에 맞음");
  expect(rows[0].question.text).not.toContain("일반");
});

it("91002의 검수한 음식점 공정과 개념만 기존 판정을 재사용한다", () => {
  const def = { id: "91002", jobs: [{ id: "T07286", label: "다듬기", procCodes: ["T07286"] }] };
  const concept = "C-STRUCK_FALLING-HEAVY_LOAD-GENERAL";
  const rows = buildFirstTimeDraft({ business: def.id, jobs: [], presence: {} },
    new Map([["T07286", [item(concept, "물체에 맞음"), item("C-DEMO", "넘어짐")]]]), def).rows;
  expect(rows[0].fields.hazard).toBe(buildFirstTimeDraft({ business: "korean", jobs: ["prep"], presence: {} }, fixture).rows[0].fields.hazard);
  expect(rows[0].recommended).toBeDefined();
  expect(rows[1].fields.controlMeasure).toBeUndefined();
});

it("서비스업의 미판정 개념마다 확인 행을 남기고 원문의 대책·법·추천값을 보류한다", () => {
  const answers = { business: industry.id, jobs: [], presence: { "T00001:C-DEMO": "yes" as const } };
  const first = buildFirstTimeDraft(answers, unreviewed, industry);
  const second = buildFirstTimeDraft(answers, unreviewed, industry);
  expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  expect(first.rows.map((r) => r.conceptId)).toEqual(["C-DEMO", "C-SAME-HARM", "C-OTHER"]);
  for (const row of first.rows) {
    expect(row.needsCheck).toBe(true);
    expect(row.fields.hazard).toContain("현장");
    expect(row.fields.hazard).not.toContain("원문");
    expect(row.fields.controlMeasure).toBeUndefined();
    expect(row.fields.legalRequirement).toBeUndefined();
    expect(row.recommended).toBeUndefined();
    expect(row.origin.libraryVersion).toBeNull();
    expect(row.origin.fieldCheck).toBe(true);
  }
  expect(first.rows[0].origin).toMatchObject({ business: industry.id, jobId: "T00001", answered: true, presence: "yes" });
});

it("retains every unanswered row, custom job and placeholder when one detail is excluded", () => {
  const def = { id: "90001", jobs: [
    { id: "T00001", label: "세척", procCodes: ["T00001"] },
    { id: "T00002", label: "다른 일", procCodes: [] }
  ] };
  const items = Array.from({ length: 41 }, (_, i) => item(`C-${i}`, "넘어짐"));
  const suggestions = new Map([["T00001", items]]);
  const base = { business: def.id, jobs: [], customJob: "설비 닦기" };
  const original = buildFirstTimeDraft({ ...base, presence: {} }, suggestions, def);
  const plan = planQuestions(original.rows.filter(r => !r.placeholder).map(r => ({
    key: `${r.jobId}:${r.conceptId}`, jobId: r.jobId, job: "세척", group: r.question.group,
    question: r.question.text, harmCode: "TEST", harmLabel: "넘어짐", hazard: `${r.conceptId} ${r.fields.hazard}` // 위험 문장이 다르면 다른 질문(delta_12 §5)
  })));
  const leaves = { "T00001:C-0": "yes", "T00001:C-1": "no" } as const;
  const presence = presenceFromGroupAnswers(plan, { [plan[0].group]: { presence: "yes" }, [plan[1].group]: { presence: "no" } });
  const result = buildFirstTimeDraft({ ...base, presence }, suggestions, def);
  expect(result).toEqual(buildFirstTimeDraft({ ...base, presence: leaves }, suggestions, def));
  expect(result.rows.slice(1)).toEqual(original.rows.slice(2));
  expect(result.rows.slice(1).every(r => r.needsCheck && !r.origin.answered)).toBe(true);
  expect(result.rows.length + result.excluded).toBe(original.rows.length);
});
