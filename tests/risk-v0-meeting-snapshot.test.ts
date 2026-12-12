import { describe, expect, it } from "vitest";
import { compareRevisions } from "@/lib/risk-v0/compare";
import { MIXED_SCALE_ID, buildMeetingSnapshot, type MeetingSnapshotInput } from "@/lib/risk-v0/meeting-snapshot";
import type { MeetingSnapshot } from "@/lib/risk-v0/office-contract";
import type { RiskV0Row } from "@/lib/risk-v0/row";

// 합성 행 — 실제 사업장 자료가 아니다.
function row(overrides: Partial<RiskV0Row> & Pick<RiskV0Row, "hazardId">): RiskV0Row {
  return {
    location: "합성 작업장",
    process: "합성 공정",
    task: "합성 작업",
    equipment: "",
    hazardCategory: "기계적",
    cause: "합성 원인",
    accidentType: "끼임",
    hazard: "합성 위험요인",
    identificationMethod: "",
    workerReported: null,
    currentControls: "",
    method: "빈도·강도 3×3",
    scaleId: "kosha_3x3_v1",
    acceptable: "unknown",
    raw: { likelihood: 2, severity: 2 },
    controlMeasure: "",
    controlStage: null,
    legalRequirement: "",
    interimMeasure: "",
    owner: "",
    due: "",
    completedDate: "",
    verificationChecker: "",
    verificationDate: "",
    workerRepConfirmed: null,
    ...overrides
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value as Record<string, unknown>)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

function base(overrides: Partial<MeetingSnapshotInput> = {}): MeetingSnapshotInput {
  return {
    kind: "pre",
    site: "합성 사업장",
    cycle: "2026 정기",
    basisDate: "2026-11-01",
    status: { label: "초안" },
    rows: [],
    ...overrides
  };
}

/** 엔진 P8(meeting.ts 495~501행)이 스스로 수치 증감을 내는 쌍 — 같은 id · scaleId 일치 · 양쪽 숫자. */
function engineNumericPairs(snapshot: MeetingSnapshot): string[] {
  const hz = new Map(snapshot.hazards.map((h) => [h.id, h]));
  const out: string[] = [];
  for (const p of snapshot.prior) {
    const cur = hz.get(p.id);
    if (!cur || p.scaleId !== snapshot.scaleId) continue;
    if (typeof p.frequency === "number" && typeof p.severity === "number" && typeof cur.frequency === "number" && typeof cur.severity === "number") {
      out.push(p.id);
    }
  }
  return out;
}

describe("buildMeetingSnapshot", () => {
  it("확정 전 행(위험요인 id 없음)은 앵커 키를 id 로 쓰고, 앵커 칸이 없으면 R행으로 표시", () => {
    const sha = "b".repeat(64);
    const rows = [row({ sourceAnchor: { fileSha256: sha, sheet: "평가표", row: 12 } })];
    const snap = buildMeetingSnapshot(base({ rows }));
    expect(snap.hazards.map((h) => h.id)).toEqual(["bbbbbbbbbbbb:평가표:12"]);
    expect(snap.hazards[0].anchors).toEqual(["bbbbbbbbbbbb:평가표!R12"]);
    expect(snap.anchors).toEqual([{ id: "bbbbbbbbbbbb:평가표!R12", source: sha, location: "평가표!R12" }]);
  });

  it("hazards[].id = hazardId, anchors 는 sourceAnchor 문자열이고 snapshot.anchors 에 한 번만", () => {
    const anchor = { fileSha256: "abcdef012345".padEnd(64, "0"), sheet: "평가표", row: 7, cell: "B7" };
    const prev = [row({ hazardId: "H1", sourceAnchor: anchor })];
    const next = [row({ hazardId: "H1", sourceAnchor: anchor }), row({ hazardId: "H2" })];
    const snap = buildMeetingSnapshot(deepFreeze(base({ rows: next, prevRows: prev })));
    expect(snap.hazards.map((h) => h.id)).toEqual(["H1", "H2"]);
    const h1 = snap.hazards[0];
    expect(h1.anchors).toEqual(["abcdef012345:평가표!B7"]);
    expect(snap.prior[0].anchors).toEqual(["abcdef012345:평가표!B7"]);
    expect(snap.anchors.map((a) => a.id)).toEqual(["abcdef012345:평가표!B7"]);
    // sourceAnchor 없는 행(생성기 행)은 anchors 키가 없다
    expect("anchors" in snap.hazards[1]).toBe(false);
    expect(h1.situation).toBe("합성 위험요인");
  });

  it("frequency·severity 는 숫자 척도이고 숫자일 때만 — 체크리스트·3단계·direct·문자열 원값은 비운다", () => {
    const rows = [
      row({ hazardId: "K", raw: { likelihood: 3, severity: 2 } }),
      row({ hazardId: "C", scaleId: "checklist_v1", method: "체크리스트", raw: { result: "보완" } }),
      row({ hazardId: "T", scaleId: "three_level_v1", method: "3단계 판단", raw: { level: "상" } }),
      row({ hazardId: "D", scaleId: "direct_v1", method: "OPS·직접 결정", raw: {} }),
      row({ hazardId: "S", raw: { likelihood: "높음 (6)", severity: "2" } }),
      row({ hazardId: "R", scaleId: "kras_5x4", method: "빈도·강도 5×4", raw: { likelihood: 4, severity: 3 } })
    ];
    const snap = buildMeetingSnapshot(deepFreeze(base({ rows })));
    const byId = new Map(snap.hazards.map((h) => [h.id, h]));
    expect(byId.get("K")).toMatchObject({ frequency: 3, severity: 2, grade: "높음" });
    for (const id of ["C", "T", "D", "S"]) {
      const h = byId.get(id)!;
      expect("frequency" in h).toBe(false);
      expect("severity" in h).toBe(false);
    }
    expect(byId.get("T")?.grade).toBe("상");
    // kras_5x4: 숫자를 싣고 등급은 후보 구간(KOSHA GUIDE X-14-2014 표4, 원문 대조 전)으로 — 4×3 = 12 약간높음
    expect(byId.get("R")).toMatchObject({ frequency: 4, severity: 3, grade: "약간높음" });
  });

  it("척도가 둘 이상이면 scaleName 혼합 — 엔진이 같은 척도 쌍에서도 증감을 내지 못한다", () => {
    const rows = [row({ hazardId: "A" }), row({ hazardId: "B", scaleId: "three_level_v1", method: "3단계 판단", raw: { level: "중" } })];
    const snap = buildMeetingSnapshot(base({ rows, prevRows: [row({ hazardId: "A", raw: { likelihood: 1, severity: 1 } })] }));
    expect(snap.scaleName).toBe("혼합");
    expect(snap.scaleId).toBe(MIXED_SCALE_ID);
    expect(engineNumericPairs(snap)).toEqual([]);
  });

  it("단일 척도면 그 scaleId·방법 이름", () => {
    const snap = buildMeetingSnapshot(base({ rows: [row({ hazardId: "A" })] }));
    expect(snap.scaleId).toBe("kosha_3x3_v1");
    expect(snap.scaleName).toBe("빈도·강도 3×3");
  });

  it("엔진이 수치 증감을 내는 쌍은 compareRevisions 가 notCompared 없이 본 항목뿐", () => {
    const prev = [
      row({ hazardId: "SAME", raw: { likelihood: 1, severity: 2 } }),
      row({ hazardId: "SCALE", scaleId: "safeclaw_5x5", method: "빈도·강도 5×5", raw: { likelihood: 2, severity: 2, riskLevel: "low" } }),
      row({ hazardId: "TEXT", raw: { likelihood: "상", severity: "중" } })
    ];
    const next = [
      row({ hazardId: "SAME", raw: { likelihood: 3, severity: 2 } }),
      row({ hazardId: "SCALE", raw: { likelihood: 2, severity: 2 } }),
      row({ hazardId: "TEXT", raw: { likelihood: 2, severity: 2 } })
    ];
    const snap = buildMeetingSnapshot(base({ rows: next, prevRows: prev }));
    const compared = compareRevisions(prev, next)
      .filter((item) => item.kind !== "new" && item.kind !== "removed" && !item.notCompared)
      .map((item) => item.hazardId);
    expect(compared).toEqual(["SAME"]);
    expect(engineNumericPairs(snap)).toEqual(["SAME"]);
    // prior.scaleId 는 전 회차 실제 척도
    expect(snap.prior.find((p) => p.id === "SCALE")?.scaleId).toBe("safeclaw_5x5");
  });

  it("hazards[].kind 는 compareRevisions 결과(new·changed·unchanged)", () => {
    const prev = [row({ hazardId: "U" }), row({ hazardId: "C" })];
    const next = [row({ hazardId: "U" }), row({ hazardId: "C", hazard: "바뀐 문구" }), row({ hazardId: "N" })];
    const snap = buildMeetingSnapshot(base({ rows: next, prevRows: prev }));
    expect(snap.hazards.map((h) => [h.id, h.kind])).toEqual([
      ["U", "unchanged"],
      ["C", "changed"],
      ["N", "new"]
    ]);
  });

  it("status: 초안 → {label:초안}, 확정 → {label:확정, version}", () => {
    expect(buildMeetingSnapshot(base()).status).toEqual({ label: "초안" });
    expect(buildMeetingSnapshot(base({ status: { label: "확정", version: 2 } })).status).toEqual({ label: "확정", version: 2 });
  });

  it("kind final 이면 decisions·actions·deferred 를 채운다", () => {
    const rows = [
      row({ hazardId: "BAD", acceptable: "unacceptable", controlMeasure: "방호덮개 설치", controlStage: "engineering", owner: "설비팀", due: "2026-12-31", verificationChecker: "안전관리자" }),
      row({ hazardId: "OK", acceptable: "acceptable" }),
      row({ hazardId: "TBD", acceptable: "unknown" })
    ];
    const snap = buildMeetingSnapshot(deepFreeze(base({ kind: "final", status: { label: "확정", version: 1 }, rows })));
    expect(snap.kind).toBe("final");
    expect(snap.decisions?.length).toBeGreaterThanOrEqual(1);
    expect(snap.decisions?.find((d) => d.targetIds?.includes("BAD"))?.decision).toBe("허용 불가");
    expect(snap.actions).toEqual([
      { id: "BAD", targetId: "BAD", hazard: "합성 위험요인", measure: "방호덮개 설치", owner: "설비팀", due: "2026-12-31", verifier: "안전관리자" }
    ]);
    expect(snap.deferred?.map((d) => d.id)).toEqual(["TBD"]);
    // 엔진 validate 에 걸리지 않는다: measure·reason 공백 없음, id 중복 없음
    for (const a of snap.actions ?? []) expect(a.measure.trim()).not.toBe("");
    for (const d of snap.deferred ?? []) expect(d.reason.trim()).not.toBe("");
    const ids = (list: { id: string }[] | undefined) => (list ?? []).map((x) => x.id);
    for (const list of [ids(snap.decisions), ids(snap.actions), ids(snap.deferred)]) expect(new Set(list).size).toBe(list.length);
  });

  it("허용 불가인데 대책이 비면 action 이 아니라 deferred(감소대책 미정)", () => {
    const rows = [row({ hazardId: "X", acceptable: "unacceptable", controlMeasure: "  " })];
    const snap = buildMeetingSnapshot(base({ kind: "final", status: { label: "확정", version: 1 }, rows }));
    expect(snap.actions).toEqual([]);
    expect(snap.deferred).toEqual([{ id: "X", hazard: "합성 위험요인", reason: "감소대책 미정" }]);
  });

  it("pre keeps the master question count for unchanged completed rows and trims current card fields", () => {
    const completed = row({ hazardId: "A", acceptable: "acceptable", completedDate: "2026-12-01",
      controlMeasure: "  덮개 설치 ", owner: " 설비팀 ", due: " 2026-12-31 " });
    const blank = row({ hazardId: "B", controlMeasure: "  ", owner: "  ", due: " " });
    const snap = buildMeetingSnapshot(base({ rows: [completed, blank], prevRows: [completed, blank] }));
    expect(snap.questions).toEqual([]);
    expect(snap.hazards[0]).toMatchObject({ kind: "unchanged", owner: "설비팀", due: "2026-12-31" });
    expect(snap.hazards[0].measures).toEqual({ unclassified: "덮개 설치" });
    for (const key of ["measures", "owner", "due"]) expect(snap.hazards[1]).not.toHaveProperty(key);
    expect(snap.prior[0]).not.toHaveProperty("measures");
  });

  it("pre 이면 decisions·actions·deferred 키가 없다", () => {
    const snap = buildMeetingSnapshot(base({ rows: [row({ hazardId: "A", acceptable: "acceptable" })] }));
    expect("decisions" in snap).toBe(false);
    expect("actions" in snap).toBe(false);
    expect("deferred" in snap).toBe(false);
  });

  it("확정본인데 status 가 초안이면 거부, 같은 회차 hazardId 중복이면 거부", () => {
    expect(() => buildMeetingSnapshot(base({ kind: "final" }))).toThrow(/확정/);
    expect(() => buildMeetingSnapshot(base({ rows: [row({ hazardId: "D" }), row({ hazardId: "D" })] }))).toThrow(/중복/);
  });

  it("표시 번호(displayId) = 기본 엑셀 「번호」 — 이번 회차·전 회차 각각 목록 순서 1부터, id 는 그대로(PR C2)", () => {
    const prev = [row({ hazardId: "B" }), row({ hazardId: "A" })];
    const next = [row({ hazardId: "A" }), row({ hazardId: "C" }), row({ hazardId: "B" })];
    const snap = buildMeetingSnapshot(deepFreeze(base({ rows: next, prevRows: prev, numbered: { current: true, prior: true } })));
    expect(snap.hazards.map((h) => [h.id, h.displayId])).toEqual([["A", "1"], ["C", "2"], ["B", "3"]]);
    expect(snap.prior.map((p) => [p.id, p.displayId])).toEqual([["B", "1"], ["A", "2"]]);
  });

  it("올린 서식 되쓰기 회차(numbered false)·지정 없음이면 displayId 를 붙이지 않는다 — 원본 번호 체계와 섞지 않음", () => {
    const prev = [row({ hazardId: "A" })];
    const next = [row({ hazardId: "A" }), row({ hazardId: "B" })];
    const none = buildMeetingSnapshot(base({ rows: next, prevRows: prev }));
    expect([...none.hazards, ...none.prior].some((x) => "displayId" in x)).toBe(false);
    const mixed = buildMeetingSnapshot(base({ rows: next, prevRows: prev, numbered: { current: false, prior: true } }));
    expect(mixed.hazards.some((h) => "displayId" in h)).toBe(false);
    expect(mixed.prior.map((p) => p.displayId)).toEqual(["1"]);
  });
});
