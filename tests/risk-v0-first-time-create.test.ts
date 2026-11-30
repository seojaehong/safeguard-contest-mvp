import { describe, expect, it } from "vitest";
import { createFirstTimeCycle, parseFirstTimeAnswers, FIRST_TIME_SCALE } from "@/lib/risk-v0/first-time/create";
import type { HazardSuggestion, HazardSuggestionReader, HazardSuggestQuery } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import type { LedgerService } from "@/lib/risk-v0/ledger-service";

function item(id: string, hazard: string): HazardSuggestion {
  return {
    source: "library", id, hazard, measures: [`${hazard} 대책`], harm: null, agent: null, task: null, hazardGroup: null,
    severity: 2, legalBasis: [], sources: [], status: "overlap_passed", statusLabel: null, restricted: null, weight: 1
  };
}

function fakes() {
  const calls: string[] = [];
  const queries: HazardSuggestQuery[] = [];
  const service = {
    async createCycle(_u: string, _s: unknown, input: { cycleLabel: string; assessmentType: string }) {
      calls.push(`cycle:${input.cycleLabel}:${input.assessmentType}`);
      return { cycle: { id: "cy-1" } };
    },
    async addAssessment(_u: string, _s: unknown, input: { cycleId: string; fields: Record<string, unknown> }) {
      calls.push(`row:${input.cycleId}:${String(input.fields.process)}:${String(input.fields.hazard)}:${String(input.fields.identificationMethod)}`);
      return { assessmentId: `a-${calls.length}` };
    },
    async setCycleScale(_u: string, _s: unknown, input: { cycleId: string; choice: unknown }) {
      calls.push(`scale:${input.cycleId}:${JSON.stringify(input.choice)}`);
      return {};
    }
  };
  const suggest = async (query: HazardSuggestQuery) => {
    queries.push(query);
    const map: Record<string, HazardSuggestion[]> = {
      T07287: [item("C-C", "화상")],
      T07289: [item("C-E", "미끄러짐")]
    };
    return { items: map[query.procCd ?? ""] ?? [], counts: { library: 0, pending: 0, excludedRestricted: 0 } };
  };
  return { calls, queries, service, suggest };
}

const scope = { organizationId: "o", siteId: "s" };

describe("라우터 — GET workplace · POST first-time", () => {
  const req = (method: string, action: string, q = "", body: unknown = {}) => ({ method, segments: [action], query: new URLSearchParams(q), body });

  it("번호가 틀리면 400, 조회 실패는 200 + 사유, 성공은 인원 구간·음식점 힌트를 붙인다", async () => {
    const service = fakes().service as unknown as LedgerService;
    expect((await handleLedgerApi(service, "u", req("GET", "workplace", "bizNo=123"))).status).toBe(400);
    const none = await handleLedgerApi(service, "u", req("GET", "workplace", "bizNo=101-81-00001"), { lookupWorkplaces: async () => ({ ok: false, reason: "none" }) });
    expect(none).toEqual({ status: 200, body: { ok: false, reason: "none" } });
    const seen: string[] = [];
    const ok = await handleLedgerApi(service, "u", req("GET", "workplace", "bizNo=101-81-00001"), {
      lookupWorkplaces: async (n) => {
        seen.push(n);
        return { ok: true, rows: [{ bizNo: n, name: "합성식당", address: "가상시", headcount: 7, since: null, industry: "한식 일반 음식점업" }] };
      }
    });
    expect(seen).toEqual(["1018100001"]);
    expect(ok.body.rows).toEqual([expect.objectContaining({ name: "합성식당", band: "5to49", restaurant: true })]);
  });

  it("참고표 연결이 없으면 503, 있으면 회차를 만들고 응답에 공정 코드를 싣지 않는다", async () => {
    const f = fakes();
    const service = f.service as unknown as LedgerService;
    const body = { ...scope, answers: { business: "korean", jobs: ["cooking"], presence: {} } };
    expect((await handleLedgerApi(service, "u", req("POST", "first-time", "", body))).status).toBe(503);
    const reader = {
      libraryLinks: async () => [{ concept_id: "C-C", link_kind: "kras_process", ref: "T07287", ref2: null, weight: 1 }],
      library: async () => [{ concept_id: "C-C", hazard: "화상", measures: ["대책"], status: "overlap_passed", severity: 2, legal_basis: [], sources: [], restricted: null }],
      taxonomy: async () => []
    } as unknown as HazardSuggestionReader;
    const res = await handleLedgerApi(service, "u", req("POST", "first-time", "", body), { hazards: reader });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ok: true, cycleId: "cy-1", rowCount: 1 });
    expect(JSON.stringify(res.body)).not.toMatch(/T0\d{4}/u);
  });
});

describe("처음 만들어요 — 초안을 새 최초 회차로", () => {
  it("공정마다 한 번 조회하고, 최초 회차를 만든 뒤 행을 넣고 기본 척도를 건다", async () => {
    const f = fakes();
    const out = await createFirstTimeCycle(f.service, f.suggest, "u", scope, {
      answers: { business: "korean", jobs: ["cooking", "washing"], presence: { "washing:C-E": "unknown" } },
      today: "2026-11-30"
    });
    expect(f.queries.map((q) => q.procCd)).toEqual(["T07287", "T07289"]);
    expect(f.calls).toEqual([
      "cycle:2026 최초 위험성평가:initial",
      "row:cy-1:조리:화상:정해진 질문 목록(있음)",
      "row:cy-1:설거지·세척:미끄러짐:정해진 질문 목록(있는지 모르겠음 — 현장 확인 필요)",
      `scale:cy-1:${JSON.stringify({ kind: "builtin", id: FIRST_TIME_SCALE })}`
    ]);
    expect(out).toEqual({ cycleId: "cy-1", rowCount: 2, needsCheck: 1, qsetVersion: "qset-restaurant-v0" });
  });

  it("고른 일에 행이 하나도 없으면 회차를 만들지 않고 거부한다", async () => {
    const f = fakes();
    await expect(
      createFirstTimeCycle(f.service, f.suggest, "u", scope, { answers: { business: "korean", jobs: ["delivery"], presence: {} }, today: "2026-11-30" })
    ).rejects.toThrow();
    expect(f.calls).toEqual([]);
  });

  it("요청 본문의 답은 선택지 코드만 받는다", () => {
    expect(parseFirstTimeAnswers({ business: "korean", jobs: ["cooking"], presence: { "cooking:C-C": "no" } })).toEqual({
      business: "korean",
      jobs: ["cooking"],
      presence: { "cooking:C-C": "no" }
    });
    expect(() => parseFirstTimeAnswers({ business: "korean", jobs: "cooking" })).toThrow();
    expect(() => parseFirstTimeAnswers({ business: "korean", jobs: [], presence: { "cooking:C-C": "maybe" } })).toThrow();
    expect(() => parseFirstTimeAnswers({ business: "korean", jobs: [], presence: { [`cooking:${"x".repeat(200)}`]: "no" } })).toThrow();
  });
});
