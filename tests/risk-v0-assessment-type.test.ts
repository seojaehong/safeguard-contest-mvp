// B1-① 회차 만들기의 평가 종류(최초·정기·수시·상시) — 화면이 쓰는 순수 함수와 원장 API 왕복.
// 값은 전부 합성이다(실제 사업장·사용자 없음).
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { CycleRow } from "@/lib/risk-v0/ledger-store";
import { ASSESSMENT_TYPE_LABEL, ASSESSMENT_TYPES, cycleLabelPlaceholder, cycleOptionText, DEFAULT_ASSESSMENT_TYPE, defaultCycleLabel, newCycleRequest } from "@/lib/risk-v0/result-view";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

const USER = "00000000-0000-4000-8000-0000000000aa";
const ORG = "00000000-0000-4000-8000-00000000a001";
const SITE = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG, siteId: SITE };
const TODAY = "2026-11-28";
const ENUM_TEXT = /initial|regular|ad_hoc|continuous/u;

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG, name: "합성 조직", owner_id: USER }], [{ id: SITE, organization_id: ORG, name: "합성 사업장" }]);
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []), scopeReader: ledger.reader, newId: randomUUID });
  return (method: string, path: string, body: unknown = {}, query = "") =>
    handleLedgerApi(service, USER, { method, segments: path.split("/"), query: new URLSearchParams(query), body });
}

type Made = Pick<CycleRow, "id" | "status" | "assessment_type" | "previous_cycle_id" | "cycle_label">;

describe("평가 종류 이름", () => {
  it("4종 = 최초·정기·수시·상시, 화면 이름에 영문 값이 없다", () => {
    expect(ASSESSMENT_TYPES).toEqual(["initial", "regular", "ad_hoc", "continuous"]);
    expect(ASSESSMENT_TYPES.map((t) => ASSESSMENT_TYPE_LABEL[t])).toEqual(["최초", "정기", "수시", "상시"]);
    for (const t of ASSESSMENT_TYPES) expect(ASSESSMENT_TYPE_LABEL[t]).not.toMatch(ENUM_TEXT);
  });
});

describe("자동 회차 이름이 고른 종류와 맞는다", () => {
  it("종류를 안 주면 지금처럼 「YYYY 정기」", () => {
    expect(defaultCycleLabel(TODAY, [])).toBe("2026 정기");
  });
  it("4종 각각 「YYYY 종류」, 겹치면 뒤에 번호", () => {
    for (const t of ASSESSMENT_TYPES) {
      const label = ASSESSMENT_TYPE_LABEL[t];
      expect(defaultCycleLabel(TODAY, [], t)).toBe(`2026 ${label}`);
      expect(defaultCycleLabel(TODAY, [`2026 ${label}`], t)).toBe(`2026 ${label} (2)`);
    }
    // 다른 종류 이름과는 겹치지 않는다
    expect(defaultCycleLabel(TODAY, ["2026 정기"], "ad_hoc")).toBe("2026 수시");
  });
});

describe("새 회차 이름 칸 예시 문구가 고른 종류를 따른다", () => {
  it("4종 각각 「예: YYYY 종류」", () => {
    for (const t of ASSESSMENT_TYPES) expect(cycleLabelPlaceholder(TODAY, [], t)).toBe(`예: 2026 ${ASSESSMENT_TYPE_LABEL[t]}`);
    expect(cycleLabelPlaceholder(TODAY, [], "ad_hoc")).toBe("예: 2026 수시");
  });
  it("예시는 저절로 만들어질 이름과 같다(겹치면 번호)", () => {
    for (const t of ASSESSMENT_TYPES) {
      const existing = [`2026 ${ASSESSMENT_TYPE_LABEL[t]}`];
      expect(cycleLabelPlaceholder(TODAY, existing, t)).toBe(`예: ${defaultCycleLabel(TODAY, existing, t)}`);
    }
  });
  it("회차를 만든 뒤 돌아갈 기본 종류는 정기", () => {
    expect(DEFAULT_ASSESSMENT_TYPE).toBe("regular");
    expect(cycleLabelPlaceholder(TODAY, [], DEFAULT_ASSESSMENT_TYPE)).toBe("예: 2026 정기");
  });
});

describe("회차 만들기 요청", () => {
  const confirmed = { id: "c-confirmed", status: "confirmed" };
  const draft = { id: "c-draft", status: "draft" };

  it("고른 종류를 그대로 싣는다", () => {
    for (const t of ASSESSMENT_TYPES) expect(newCycleRequest({ label: " 이름 ", type: t, cycles: [] })).toEqual({ cycleLabel: "이름", assessmentType: t, previousCycleId: null });
  });
  it("최초는 확정 회차가 있어도 전 회차를 달지 않는다", () => {
    expect(newCycleRequest({ label: "2026 최초", type: "initial", cycles: [draft, confirmed] }).previousCycleId).toBeNull();
  });
  it("최초 밖의 종류는 지금처럼 확정 회차를 전 회차로 단다", () => {
    for (const t of ["regular", "ad_hoc", "continuous"] as const) expect(newCycleRequest({ label: "x", type: t, cycles: [draft, confirmed] }).previousCycleId).toBe("c-confirmed");
    expect(newCycleRequest({ label: "x", type: "regular", cycles: [draft] }).previousCycleId).toBeNull();
  });
});

describe("원장 API 왕복(기존 서버 동작 고정)", () => {
  it("4종 각각 201, 원장 값이 고른 종류", async () => {
    const api = setup();
    for (const t of ASSESSMENT_TYPES) {
      const res = await api("POST", "cycles", { ...A, ...newCycleRequest({ label: defaultCycleLabel(TODAY, [], t), type: t, cycles: [] }) });
      expect(res.status).toBe(201);
      expect((res.body.cycle as Made).assessment_type).toBe(t);
    }
    const list = (await api("GET", "cycles", {}, `organizationId=${ORG}&siteId=${SITE}`)).body.cycles as Made[];
    expect(list.map((c) => c.assessment_type).sort()).toEqual([...ASSESSMENT_TYPES].sort());
  });

  it("최초 회차는 확정 회차가 있어도 전 회차가 비어 저장된다", async () => {
    const api = setup();
    const first = (await api("POST", "cycles", { ...A, cycleLabel: "2025 정기", assessmentType: "regular" })).body.cycle as Made;
    const cycles = [{ ...first, status: "confirmed" }];
    const initial = (await api("POST", "cycles", { ...A, ...newCycleRequest({ label: "2026 최초", type: "initial", cycles }) })).body.cycle as Made;
    expect(initial.assessment_type).toBe("initial");
    expect(initial.previous_cycle_id).toBeNull();
    const adHoc = (await api("POST", "cycles", { ...A, ...newCycleRequest({ label: "2026 수시", type: "ad_hoc", cycles }) })).body.cycle as Made;
    expect(adHoc.previous_cycle_id).toBe(first.id);
  });

  it("모르는 종류·빈 종류는 400", async () => {
    const api = setup();
    for (const assessmentType of ["special", "", "Regular"]) {
      const res = await api("POST", "cycles", { ...A, cycleLabel: "x", assessmentType });
      expect(res.status).toBe(400);
    }
  });
});

describe("회차 목록에 종류를 보인다", () => {
  it("「이름 (종류 · 상태)」", () => {
    expect(cycleOptionText({ cycle_label: "2026 수시", assessment_type: "ad_hoc", status: "draft" })).toBe("2026 수시 (수시 · 초안)");
    expect(cycleOptionText({ cycle_label: "2025 최초", assessment_type: "initial", status: "confirmed" })).toBe("2025 최초 (최초 · 확정)");
  });
  it("모르는 종류 값은 화면에 내보내지 않는다", () => {
    const text = cycleOptionText({ cycle_label: "옛 회차", assessment_type: "legacy_kind", status: "draft" });
    expect(text).toBe("옛 회차 (초안)");
    for (const t of ASSESSMENT_TYPES) expect(cycleOptionText({ cycle_label: "x", assessment_type: t, status: "draft" })).not.toMatch(ENUM_TEXT);
  });
});
