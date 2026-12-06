import { FIRST_TIME_JOBS } from "@/lib/risk-v0/first-time/choices";
import { describe, expect, it } from "vitest";
import { buildFirstTimeDraft, FirstTimeInputError, QSET_VERSION, procCodesFor, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/draft";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";
import fitData from "@/lib/risk-v0/first-time/industry-fit.json";

function item(id: string, hazard: string, extra: Partial<HazardSuggestion> = {}): HazardSuggestion {
  return {
    source: "library",
    id,
    hazard,
    measures: [`${hazard} 대책 1`, `${hazard} 대책 2`],
    harm: { code: "BURN", label: "화상" },
    agent: null,
    task: null,
    hazardGroup: null,
    severity: 3,
    legalBasis: [{ law: "산업안전보건기준에 관한 규칙", article: "제3조" }],
    sources: [],
    status: "overlap_passed",
    statusLabel: null,
    restricted: null,
    weight: 1,
    ...extra
  };
}

// 공정 코드별 제안(엔진 정렬 순서 그대로)
const byProc = new Map<string, HazardSuggestion[]>([
  ["T07285", [item("C-A", "냉장고 문에 손 끼임"), item("C-B", "무거운 식자재 들다 허리 다침")]],
  ["T07287", [item("C-C", "뜨거운 국물에 화상"), item("C-D", "칼에 베임")]],
  ["T07289", [item("C-E", "젖은 바닥에 미끄러짐")]],
  ["T07280", [item("C-C", "뜨거운 국물에 화상"), item("C-F", "웍 불꽃에 화상")]]
]);

const base: FirstTimeAnswers = { business: "korean", jobs: ["storage", "cooking", "washing"], presence: {} };

describe("처음 만들어요 — 답 → 초안", () => {
  it("한식 업종은 한식 공정 코드만, 그 밖의 음식점은 한식·중식을 합친다", () => {
    expect(procCodesFor("korean", "cooking")).toEqual(["T07287"]);
    expect(procCodesFor("chinese", "cooking")).toEqual(["T07280"]);
    expect(procCodesFor("other", "cooking")).toEqual(["T07287", "T07280"]);
  });

  it("고른 일의 순서는 질문 목록 순서(고정)이고, 공정 안 순서는 엔진 순서를 따른다", () => {
    const draft = buildFirstTimeDraft({ ...base, jobs: ["washing", "storage", "cooking"] }, byProc);
    expect(draft.rows.map((r) => r.conceptId)).toEqual(["C-A", "C-B", "C-C", "C-D", "C-E"]);
    expect(draft.rows.map((r) => r.fields.process)).toEqual(["재료 받아 보관", "재료 받아 보관", "조리", "조리", "설거지·세척"]);
  });

  it("같은 답이면 같은 초안이다(재현)", () => {
    const a = buildFirstTimeDraft(base, byProc);
    const b = buildFirstTimeDraft(base, byProc);
    expect(a).toEqual(b);
    expect(a.qsetVersion).toBe(QSET_VERSION);
  });

  it("「없음」 행은 빠지고 「모르겠음」 행은 남아 확인할 곳이 된다", () => {
    const draft = buildFirstTimeDraft({ ...base, presence: { "cooking:C-D": "no", "storage:C-B": "unknown" } }, byProc);
    expect(draft.rows.map((r) => r.conceptId)).toEqual(["C-A", "C-B", "C-C", "C-E"]);
    expect(draft.rows.find((r) => r.conceptId === "C-B")?.needsCheck).toBe(true);
    // 답하지 않은 행도 「모르겠음」(확인할 곳)이다 — 「있음」으로 확정하지 않는다
    expect(draft.rows.find((r) => r.conceptId === "C-A")?.needsCheck).toBe(true);
    expect(draft.rows.find((r) => r.conceptId === "C-A")?.origin).toMatchObject({ presence: "unknown", answered: false });
    expect(draft.excluded).toBe(1);
  });

  it("「있음」으로 답한 행만 확인 완료이고, 재현 기록에 답·판이 남는다", () => {
    const draft = buildFirstTimeDraft({ ...base, jobs: ["storage"], presence: { "storage:C-A": "yes" } }, byProc);
    expect(draft.rows[0]).toMatchObject({ needsCheck: false, origin: { kind: "first_time", qsetVersion: QSET_VERSION, jobId: "storage", conceptId: "C-A", presence: "yes", answered: true } });
  });

  it("보여 주지 않은 행에 대한 답은 거부한다(열쇠 오타로 「없음」이 사라지지 않게)", () => {
    expect(() => buildFirstTimeDraft({ ...base, presence: { "cookin:C-C": "no" } }, byProc)).toThrow(FirstTimeInputError);
  });

  it("분류표 확인대기 행은 초안에 넣지 않는다", () => {
    const withPending = new Map(byProc);
    withPending.set("T07289", [item("P-1", "확인 중 문장", { source: "safeclaw_taxonomy", statusLabel: "확인 중" }), item("C-E", "젖은 바닥에 미끄러짐")]);
    expect(buildFirstTimeDraft({ ...base, jobs: ["washing"] }, withPending).rows.map((r) => r.conceptId)).toEqual(["C-E"]);
  });

  it("법령 제목이 있어도 법령명·조번호를 함께 적는다", () => {
    const m = new Map([["T07287", [item("C-T", "넘어짐", { legalBasis: [{ law: "산업안전보건기준에 관한 규칙", article: "제3조", title: "전도의 방지" }] })]]]);
    expect(buildFirstTimeDraft({ ...base, jobs: ["cooking"] }, m).rows[0].fields.legalRequirement).toBe("(참고) 산업안전보건기준에 관한 규칙 제3조 — 전도의 방지");
  });

  it("그 밖의 음식점에서 한식·중식에 같은 개념이 있으면 한 일 안에서 한 행으로 합친다", () => {
    const draft = buildFirstTimeDraft({ ...base, business: "other", jobs: ["cooking"] }, byProc);
    expect(draft.rows.map((r) => r.conceptId)).toEqual(["C-C", "C-D", "C-F"]);
  });

  it("행 문장은 라이브러리 원문 그대로, 위험성 수준·담당·기한은 빈칸이다", () => {
    const [row] = buildFirstTimeDraft({ ...base, jobs: ["cooking"] }, byProc).rows;
    expect(row.fields.hazard).toBe("뜨거운 국물에 화상");
    expect(row.fields.controlMeasure).toBe("뜨거운 국물에 화상 대책 1\n뜨거운 국물에 화상 대책 2");
    expect(row.fields.accidentType).toBe("화상");
    expect(row.fields.legalRequirement).toBe("(참고) 산업안전보건기준에 관한 규칙 제3조");
    expect(row.fields.owner).toBeUndefined();
    expect(Object.keys(row.fields).sort()).toEqual(["accidentType", "controlMeasure", "hazard", "identificationMethod", "legalRequirement", "process"]);
  });

  it("일을 하나도 고르지 않았거나 「모르겠어요」면 일곱 가지 전부로 진행한다", () => {
    const draft = buildFirstTimeDraft({ ...base, jobs: [] }, byProc);
    expect(draft.jobs).toEqual(FIRST_TIME_JOBS.map((j) => j.id));
  });

  it("모르는 업종·일 코드는 거부한다", () => {
    expect(() => buildFirstTimeDraft({ ...base, business: "cafe" as never }, byProc)).toThrow();
    expect(() => buildFirstTimeDraft({ ...base, jobs: ["mining" as never] }, byProc)).toThrow();
  });
});

describe("처음 만들어요 — 음식점에 맞지 않는 문장은 바꾸되 위험은 남긴다(261201 interrogate 3인)", () => {
  const mixed = new Map<string, HazardSuggestion[]>([
    ["T07291", [item("C-TRAFFIC-NONE-GENERAL", "지게차 후진 중 보행자 충돌", { harm: { code: "TRAFFIC", label: "교통사고" } })]],
    ["T07285", [
      item("C-FALL_HEIGHT-LIFT-GENERAL", "곤돌라·리프트 운반구에 타거나", { harm: { code: "FALL_HEIGHT", label: "떨어짐" } }),
      item("C-STRUCK_FALLING-STRUCTURE-MATERIAL_HANDLING", "화물차에서 원목 묶음을", { harm: { code: "STRUCK_FALLING", label: "물체에 맞음" } }),
      item("C-COLLISION-STRUCTURE-GENERAL", "파일 더미 사이 지게차", { harm: { code: "STRUCK_FALLING", label: "물체에 맞음" } }),
      item("C-A", "냉장고 문에 손 끼임")
    ]]
  ]);

  it("맞지 않는 문장 대신 「일 — 위험 이름, 현장 확인」 행을 남기고 그 문장의 대책·법령은 싣지 않는다", () => {
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["delivery"], presence: {} }, mixed);
    expect(draft.rows).toHaveLength(1);
    const [row] = draft.rows;
    expect(row.fields.hazard).toBe("배달 중 교통사고 위험 — 어떤 상황인지 현장에서 확인해 적어 주세요");
    expect(row.fields.hazard).not.toContain("지게차");
    expect(row.fields.controlMeasure).toBeUndefined();
    expect(row.fields.legalRequirement).toBeUndefined();
    expect(row.fields.accidentType).toBe("교통사고");
    expect(row.needsCheck).toBe(true);
    expect(row.origin.libraryVersion).toBeNull();
  });

  it("한 일 안에서 같은 위험 이름은 한 행으로 묻고, 「없어요」로 답할 수 있다", () => {
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["storage"], presence: {} }, mixed);
    expect(draft.rows.map((r) => r.fields.hazard)).toEqual([
      "재료 받아 보관 중 떨어짐 위험 — 어떤 상황인지 현장에서 확인해 적어 주세요",
      "재료 받아 보관 중 물체에 맞음 위험 — 어떤 상황인지 현장에서 확인해 적어 주세요",
      "냉장고 문에 손 끼임"
    ]);
    const no = buildFirstTimeDraft({ business: "korean", jobs: ["storage"], presence: { "storage:C-FALL_HEIGHT-LIFT-GENERAL": "no" } }, mixed);
    expect(no.rows).toHaveLength(2);
    expect(no.excluded).toBe(1);
  });

  it("고른 일에 준비된 질문이 하나도 없으면 그 일은 「현장 확인 필요」 한 행으로 남는다(질문으로는 묻지 않는다)", () => {
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["waste", "delivery"], presence: {} }, mixed);
    const waste = draft.rows.filter((r) => r.jobId === "waste");
    expect(waste).toHaveLength(1);
    expect(waste[0].fields.hazard).toBe("쓰레기 버리기 — 준비된 질문이 없어요. 이 일의 위험을 현장에서 확인해 적어 주세요");
    expect(waste[0].needsCheck).toBe(true);
    expect(waste[0].placeholder).toBe(true);
    expect(() => buildFirstTimeDraft({ business: "korean", jobs: ["waste"], presence: { ["waste:" + waste[0].conceptId]: "no" } }, mixed)).toThrow(FirstTimeInputError);
  });

  it("맞지 않는 문장 대신 넣은 행은 「있어요」라고 답해도 현장 확인할 곳으로 남는다(위험요인 칸이 아직 빈 문장이다)", () => {
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["delivery"], presence: { "delivery:C-TRAFFIC-NONE-GENERAL": "yes" } }, mixed);
    expect(draft.rows[0].needsCheck).toBe(true);
    expect(draft.rows[0].origin.presence).toBe("yes");
  });

  it("질문 목록 판을 올렸다(261201 일 × 개념 적합표로 질문이 바뀌었다)", () => {
    expect(QSET_VERSION).toBe("qset-kras-v3");
  });
});

describe("처음 만들어요 — 적합은 일 × 개념 단위로 본다(261201 운영 고치기 화면 실측)", () => {
  const slip = (id: string) => item(id, "식자재 창고 입구의 물기 젖은 바닥을 상자를 들고 지나다 미끄러짐", { harm: { code: "SLIP_TRIP", label: "넘어짐" } });
  const shared = new Map<string, HazardSuggestion[]>([
    ["T07285", [slip("C-SLIP_TRIP-STAIR_FLOOR-GENERAL")]],
    ["T07286", [slip("C-SLIP_TRIP-STAIR_FLOOR-GENERAL")]]
  ]);

  it("같은 개념이라도 보관에는 문장 그대로, 다듬기에는 「현장 확인」 행으로 들어간다", () => {
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["storage", "prep"], presence: {} }, shared);
    const [storage, prep] = draft.rows;
    expect(storage.fields.hazard).toContain("식자재 창고 입구");
    expect(storage.fields.controlMeasure).toBeTruthy();
    expect(prep.fields.hazard).toBe("다듬기·썰기 중 넘어짐 위험 — 어떤 상황인지 현장에서 확인해 적어 주세요");
    expect(prep.fields.controlMeasure).toBeUndefined();
  });

  it("같은 일에 같은 위험 이름의 맞는 문장이 있으면 「현장 확인」 행을 따로 만들지 않는다", () => {
    const m = new Map<string, HazardSuggestion[]>([
      ["T07287", [
        item("C-FIRE_EXPLOSION-NONE-OPERATION", "장비에 연료를 넣는 중", { harm: { code: "FIRE", label: "화재·폭발" } }),
        item("C-FIRE_EXPLOSION-NONE-COOKING", "튀김기 기름 과열로 불", { harm: { code: "FIRE", label: "화재·폭발" } })
      ]]
    ]);
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["cooking"], presence: {} }, m);
    expect(draft.rows.map((r) => r.fields.hazard)).toEqual(["튀김기 기름 과열로 불"]);
  });

  it("「기타」 위험 이름으로는 묻지도 행을 만들지도 않는다(질문으로 뜻이 없다 — 261201 재홍님)", () => {
    const m = new Map<string, HazardSuggestion[]>([
      ["T07290", [item("C-OTHER-NONE-GENERAL", "가정 방문 돌봄", { harm: { code: "OTHER", label: "기타" } })]]
    ]);
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["waste"], presence: {} }, m);
    expect(draft.rows).toHaveLength(1);
    expect(draft.rows[0].placeholder).toBe(true);
  });

  it("적합표는 질문 목록의 일만 쓰고, 쌍이 겹치지 않으며, 안 맞는 쌍에는 이유가 있다", () => {
    const jobs = new Set<string>(FIRST_TIME_JOBS.map((j) => j.id));
    const keys = fitData.pairs.filter((p) => p.industry === "restaurant").map((p) => `${p.job}:${p.concept}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const p of fitData.pairs.filter((p) => p.industry === "restaurant")) {
      expect(jobs.has(p.job)).toBe(true);
      if (!p.fit) expect((p as { why?: string }).why).toBeTruthy();
    }
  });

  it("음식점에 안 맞는 제조 문장(원료 포대·히터 단자함·장비 연료 주입)은 문장으로 싣지 않는다", () => {
    const factory = new Map<string, HazardSuggestion[]>([
      ["T07285", [item("C-MSD-HEAVY_LOAD-GENERAL", "원료 포대를 바닥에서 허리를 굽혀", { harm: { code: "MSD", label: "근골격계" } })]],
      ["T07289", [item("C-ELECTRIC-ELECTRICAL-CHEM_HANDLING", "가열·건조 설비 히터 단자함", { harm: { code: "ELECTRIC", label: "감전" } })]],
      ["T07287", [item("C-FIRE_EXPLOSION-NONE-OPERATION", "장비에 연료를 넣는 중", { harm: { code: "FIRE", label: "화재·폭발" } })]]
    ]);
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["storage", "cooking", "washing"], presence: {} }, factory);
    for (const r of draft.rows) {
      expect(r.fields.hazard).toMatch(/현장에서 확인해 적어 주세요$/);
      expect(r.fields.controlMeasure).toBeUndefined();
    }
  });
});

describe("처음 만들어요 — 위험마다 한 번 묻기(261201 재홍님 결정)", () => {
  const multi = new Map<string, HazardSuggestion[]>([
    ["T07285", [item("C-A", "냉장고 문에 손 끼임"), item("C-MSD-HEAVY_LOAD-GENERAL", "원료 포대 들기", { harm: { code: "MSD", label: "근골격계" } })]],
    ["T07287", [item("C-A", "냉장고 문에 손 끼임"), item("C-C", "뜨거운 국물에 화상")]],
    ["T07288", [item("C-MSD-NONE-GENERAL", "부품 상자 들기", { harm: { code: "MSD", label: "근골격계" } })]]
  ]);

  it("여러 일에 같은 위험이 있으면 같은 질문 묶음으로 묶는다 — 맞는 문장은 개념, 바꾼 문장은 위험 이름 기준", () => {
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["storage", "cooking", "serving"], presence: {} }, multi);
    const q = draft.rows.map((r) => [r.jobId, r.question.group, r.question.text]);
    expect(q).toEqual([
      ["storage", "C-A", "냉장고 문에 손 끼임"],
      ["storage", "harm:근골격계", "근골격계 위험"],
      ["cooking", "C-A", "냉장고 문에 손 끼임"],
      ["cooking", "C-C", "뜨거운 국물에 화상"],
      ["serving", "harm:근골격계", "근골격계 위험"]
    ]);
  });

  it("자리 행은 질문 묶음이 없다", () => {
    const draft = buildFirstTimeDraft({ business: "korean", jobs: ["waste"], presence: {} }, multi);
    expect(draft.rows[0].question.group).toBe("");
  });
});
