import { createClient } from "@supabase/supabase-js";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { describe, expect, it } from "vitest";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { firstTimePreview } from "@/lib/risk-v0/first-time/assessment";

import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import type { LedgerService } from "@/lib/risk-v0/ledger-service";
import { createFirstTimeSuggest, hazardSuggestDefaultsFromEnv, parseHazardSuggestQuery, suggestHazards, type HazardSuggestion, type HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { referenceServer } from "./helpers/hazard-reference-server";
import { fakeHazardReader, libraryRow, link, taxonomyRow, type FakeHazardData } from "./helpers/hazard-taxonomy-fakes";

/** 정렬·흡수 시험은 비상업 행(OIRA)까지 넣고 본다 — 서버가 명시적으로 허용한 내부 검토 설정 */
const ALLOW_NONCOMMERCIAL = { excludeNoncommercial: false } as const;

// 위험요인 제안 — 입력(공정·업종·건설 이름·서비스)을 내부 연결표(021 _links)로 개념에 잇고
// 화면용 라이브러리(021 safeclaw_hazard_library) 행을 돌려준다. KRAS 원문 문장·KRAS 코드는 응답에 싣지 않는다.
// 라이브러리가 흡수하지 않은 우리 가공 분류표(019) 확인대기 행만 「확인 중」으로 뒤에 붙인다.

// 응답 어디에도 나오면 안 되는 것 — KRAS 원문 문장과 KRAS 코드(공정 T…, 요인 번호)
const KRAS_SENTENCE = "회전체에 손이 말려 들어가 끼임";
const KRAS_CODE = /T\d{3,}|kras:|factor_no|proc_cd|procCd|krasRefs|\b101\b/u;

const CRANE = libraryRow({
  concept_id: "C-STRUCK_FALLING-CRANE-LIFTING",
  harm_code: "STRUCK_FALLING",
  agent_code: "CRANE",
  task_code: "LIFTING",
  harm_label: "물체에 맞음",
  agent_label: "크레인",
  task_label: "양중",
  hazard: "줄걸이가 훅에서 벗겨져 아래 작업자가 맞음",
  measures: ["해지장치 확인", "인양 구역 출입 통제"],
  hazard_group: "기계적",
  severity: 4,
  legal_basis: [{ law: "산업안전보건기준에 관한 규칙", article: "제149조", paragraph: null, item: null, title: "해지장치의 사용", url: "https://www.law.go.kr/x", verified_at: "2026-11-25" }],
  sources: [
    { id: "C-STRUCK_FALLING-CRANE-LIFTING", kind: "own_research", title: "개념에서 새로 작성", publisher: "SafeClaw", license: "자체 저작", url: null, jurisdiction: "KR", retrieved_at: "2026-11-25", note: "내부 메모 T001 101" }
  ]
});
const SLIP = libraryRow({ concept_id: "C-SLIP-NONE-GENERAL", hazard: "바닥 물기로 미끄러져 넘어짐", severity: 2 });
const DRAFT = libraryRow({ concept_id: "C-DRAFT", hazard: "아직 검사 전 문장", status: "draft", severity: 4 });
const RETIRED = libraryRow({ concept_id: "C-RETIRED", hazard: "폐기된 문장", status: "retired", severity: 4 });
const OIRA = libraryRow({ concept_id: "F-OIRA-1", origin: "foreign", hazard: "비상업 자료 기반 문장", restricted: "noncommercial", severity: 3 });

// KRAS 원문을 그대로 옮긴 「KRAS 매핑」 행 — 라이브러리가 흡수했다
const MAPPED = taxonomyRow({ id: "M-1", kras_proc_cd: "T001", hazard: KRAS_SENTENCE, note: "KRAS 매핑 — 새 위험 행이 아니라 연결.; KRAS 매핑: T001/101" });

function processData(): FakeHazardData {
  return {
    library: [CRANE, SLIP, DRAFT, RETIRED, OIRA],
    links: [
      link(CRANE.concept_id, "kras_process", "T001"),
      link(CRANE.concept_id, "kras_std_factor", "101", "T001"),
      link(SLIP.concept_id, "kras_process", "T001"),
      link(SLIP.concept_id, "kras_std_factor", "102", "T001"),
      link(SLIP.concept_id, "kras_std_factor", "103", "T001"),
      link(DRAFT.concept_id, "kras_process", "T001"),
      link(RETIRED.concept_id, "kras_process", "T001"),
      link(OIRA.concept_id, "kras_process", "T001"),
      link(CRANE.concept_id, "taxonomy", "M-1"),
      link(CRANE.concept_id, "kras_process", "T002")
    ],
    taxonomy: [MAPPED]
  };
}

const service = {} as LedgerService;
const request = (query: string) => ({ method: "GET", segments: ["hazard-suggestions"], query: new URLSearchParams(query), body: {} });

describe("위험요인 제안(suggestHazards) — 화면용 라이브러리", () => {
  it("공정 코드 → 연결표로 개념을 잇고 라이브러리 행을 돌려준다", async () => {
    const result = await suggestHazards(fakeHazardReader(processData()), { procCd: "T001" }, ALLOW_NONCOMMERCIAL);
    expect(result.items.map((i) => i.id)).toEqual([CRANE.concept_id, OIRA.concept_id, SLIP.concept_id]);
    expect(result.items[0]).toEqual({
      source: "library",
      id: CRANE.concept_id,
      hazard: CRANE.hazard,
      measures: CRANE.measures,
      harm: { code: "STRUCK_FALLING", label: "물체에 맞음" },
      agent: { code: "CRANE", label: "크레인" },
      task: { code: "LIFTING", label: "양중" },
      hazardGroup: "기계적",
      severity: 4,
      legalBasis: [{ law: "산업안전보건기준에 관한 규칙", article: "제149조", paragraph: null, item: null, title: "해지장치의 사용", url: "https://www.law.go.kr/x" }],
      sources: [{ kind: "own_research", id: "C-STRUCK_FALLING-CRANE-LIFTING", title: "개념에서 새로 작성", publisher: "SafeClaw", license: "자체 저작", url: null, jurisdiction: "KR" }],
      status: "overlap_passed",
      statusLabel: null,
      restricted: null,
      weight: null
    });
    expect(result.counts).toEqual({ library: 3, pending: 0, excludedRestricted: 0 });
  });

  it("(a) KRAS 원문 문장은 응답 어디에도 없다 — 흡수된 매핑 행·출처 메모 포함", async () => {
    const res = await handleLedgerApi(service, "user-1", request("procCd=T001"), { hazards: fakeHazardReader(processData()) });
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(KRAS_SENTENCE);
    expect(text).not.toContain("KRAS 매핑");
    expect(text).not.toContain("내부 메모");
  });

  it("(b) KRAS 코드(공정 코드·요인 번호)는 응답 어디에도 없다 — 요청한 공정 코드 되돌림 포함", async () => {
    const res = await handleLedgerApi(service, "user-1", request("procCd=T001&sclsfCd=S100"), { hazards: fakeHazardReader(processData()) });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(KRAS_CODE);
  });

  it("(c) draft·retired 행은 연결돼 있어도 빠진다", async () => {
    const result = await suggestHazards(fakeHazardReader(processData()), { procCd: "T001" });
    const ids = result.items.map((i) => i.id);
    expect(ids).not.toContain(DRAFT.concept_id);
    expect(ids).not.toContain(RETIRED.concept_id);
  });

  it("(d) 비상업 행은 기본으로 빠진다 — 서버가 「제외 안 함」을 명시할 때만 나오고, 요청은 제외를 더할 수만 있다", async () => {
    const reader = fakeHazardReader(processData());
    const byDefault = await suggestHazards(reader, { procCd: "T001" });
    expect(byDefault.items.map((i) => i.id)).not.toContain(OIRA.concept_id);
    expect(byDefault.counts.excludedRestricted).toBe(1);

    // 요청이 false 를 보내도 서버 기본값(미설정 = 제외)을 넘지 못한다
    const widened = await suggestHazards(reader, { procCd: "T001", excludeNoncommercial: false });
    expect(widened.items.map((i) => i.id)).not.toContain(OIRA.concept_id);

    // 서버가 명시적으로 허용할 때만 나오고 restricted 표시가 붙는다
    const allowed = await suggestHazards(reader, { procCd: "T001" }, { excludeNoncommercial: false });
    expect(allowed.items.find((i) => i.id === OIRA.concept_id)?.restricted).toBe("noncommercial");

    expect(parseHazardSuggestQuery({ procCd: "T001", excludeNoncommercial: "true" }).excludeNoncommercial).toBe(true);
    expect(parseHazardSuggestQuery({ procCd: "T001", excludeNoncommercial: "false" }).excludeNoncommercial).toBe(false);
    expect(parseHazardSuggestQuery({ procCd: "T001" }).excludeNoncommercial).toBeUndefined();

    const ids = async (q: string, env?: boolean) => {
      const res = await handleLedgerApi(service, "user-1", request(q), { hazards: reader, hazardDefaults: env === undefined ? undefined : { excludeNoncommercial: env } });
      return (res.body.items as Array<{ id: string }>).map((i) => i.id);
    };
    expect(await ids("procCd=T001")).not.toContain(OIRA.concept_id);
    expect(await ids("procCd=T001&excludeNoncommercial=false")).not.toContain(OIRA.concept_id);
    expect(await ids("procCd=T001", true)).not.toContain(OIRA.concept_id);
    expect(await ids("procCd=T001&excludeNoncommercial=false", true)).not.toContain(OIRA.concept_id);
    expect(await ids("procCd=T001", false)).toContain(OIRA.concept_id);
    expect(await ids("procCd=T001&excludeNoncommercial=true", false)).not.toContain(OIRA.concept_id);

    // env: 미설정·빈 값·오타는 제외, 정확히 "false" 일 때만 허용
    expect(hazardSuggestDefaultsFromEnv({}).excludeNoncommercial).toBe(true);
    expect(hazardSuggestDefaultsFromEnv({ SAFECLAW_HAZARD_EXCLUDE_NONCOMMERCIAL: "true" }).excludeNoncommercial).toBe(true);
    expect(hazardSuggestDefaultsFromEnv({ SAFECLAW_HAZARD_EXCLUDE_NONCOMMERCIAL: "flase" }).excludeNoncommercial).toBe(true);
    expect(hazardSuggestDefaultsFromEnv({ SAFECLAW_HAZARD_EXCLUDE_NONCOMMERCIAL: "false" }).excludeNoncommercial).toBe(false);
  });

  it("(e) 라이브러리가 흡수한 분류표 행은 다시 내지 않고, 흡수 안 된 확인대기 행만 「확인 중」으로 뒤에 붙인다", async () => {
    const data = processData();
    data.taxonomy = [
      MAPPED,
      // 흡수됨(개념이 draft 라 화면에 없어도 흡수는 흡수) — 「확인 중」으로 되살아나면 안 된다
      taxonomyRow({ id: "ABS-DRAFT", kras_proc_cd: "T001", hazard: "draft 개념에 흡수된 행", status: "확인대기" }),
      taxonomyRow({ id: "PEND-B", kras_proc_cd: "T001", hazard: "흡수 안 된 확인대기 위험", status: "확인대기", measures: ["대책 1"], legal_basis: ["안전보건규칙 제1조"], sources: ["KOSHA GUIDE X-1", "KRAS T001/101 참고"] }),
      taxonomyRow({ id: "PEND-A", kras_proc_cd: "T001", hazard: "흡수 안 된 확인대기 위험 2", status: "확인대기" }),
      taxonomyRow({ id: "NEW-OK", kras_proc_cd: "T001", hazard: "흡수 안 된 채택 행", status: "채택" }),
      taxonomyRow({ id: "PEND-MAP", kras_proc_cd: "T001", hazard: KRAS_SENTENCE, status: "확인대기", note: "KRAS 매핑 — 연결.; KRAS 매핑: T001/101" })
    ];
    data.links = [...(data.links ?? []), link(DRAFT.concept_id, "taxonomy", "ABS-DRAFT")];
    const result = await suggestHazards(fakeHazardReader(data), { procCd: "T001" }, ALLOW_NONCOMMERCIAL);
    expect(result.items.map((i) => [i.source, i.id, i.statusLabel])).toEqual([
      ["library", CRANE.concept_id, null],
      ["library", OIRA.concept_id, null],
      ["library", SLIP.concept_id, null],
      ["safeclaw_taxonomy", "PEND-A", "확인 중"],
      ["safeclaw_taxonomy", "PEND-B", "확인 중"]
    ]);
    expect(result.items.find((i) => i.id === "PEND-B")).toMatchObject({
      status: "확인대기",
      measures: ["대책 1"],
      legalBasis: [{ title: "안전보건규칙 제1조" }],
      sources: [{ kind: "text", title: "KOSHA GUIDE X-1" }],
      restricted: null
    });
    expect(result.counts).toEqual({ library: 3, pending: 2, excludedRestricted: 0 });
  });

  it("정렬 = 연결 weight → severity → 이 입력에 걸린 연결 수, 같은 개념은 한 번만", async () => {
    const a = libraryRow({ concept_id: "C-A", hazard: "a", severity: 1 });
    const b = libraryRow({ concept_id: "C-B", hazard: "b", severity: 4 });
    const c = libraryRow({ concept_id: "C-C", hazard: "c", severity: 4 });
    const d = libraryRow({ concept_id: "C-D", hazard: "d", severity: null });
    const result = await suggestHazards(
      fakeHazardReader({
        library: [a, b, c, d],
        links: [
          link("C-A", "kras_process", "T001", "", 0.9),
          link("C-B", "kras_process", "T001"),
          link("C-C", "kras_process", "T001"),
          link("C-C", "kras_std_factor", "7", "T001"),
          link("C-C", "kras_std_factor", "8", "T001"),
          link("C-D", "kras_construction_process", "T001"),
          link("C-B", "taxonomy", "X-1")
        ],
        taxonomy: [taxonomyRow({ id: "X-1", kras_proc_cd: "T001", hazard: "x" })]
      }),
      { procCd: "T001" }
    );
    expect(result.items.map((i) => [i.id, i.weight])).toEqual([
      ["C-A", 0.9],
      ["C-C", null],
      ["C-B", null],
      ["C-D", null]
    ]);
  });

  it("업종(소분류)·건설 이름·서비스 입력은 분류표 행을 거쳐 연결표로 개념에 잇는다", async () => {
    const g1 = libraryRow({ concept_id: "C-G1", hazard: "업종 공통 위험(라이브러리)" });
    const con = libraryRow({ concept_id: "C-CON", hazard: "동바리 붕괴(라이브러리)" });
    const heat = libraryRow({ concept_id: "C-HEAT", hazard: "폭염 온열질환(라이브러리)" });
    const reader = fakeHazardReader({
      library: [g1, con, heat],
      links: [link("C-G1", "taxonomy", "G1-1"), link("C-CON", "taxonomy", "C-1"), link("C-HEAT", "taxonomy", "P2-020")],
      taxonomy: [
        taxonomyRow({ id: "G1-1", gap_key: "G1", kras_sclsf_cd: "S100", hazard: "업종 공통 위험" }),
        taxonomyRow({ id: "C-1", target: { kind: "G2b", 공종: "2. 철근콘크리트 공사", 단위작업: "2.1 거푸집 작업", 세부작업: "2.1.3 동바리 설치" }, hazard: "동바리 붕괴" }),
        taxonomyRow({ id: "P2-020", batch: "phase2_service", sector: "공통-폭염", hazard: "폭염 온열질환" })
      ]
    });
    expect((await suggestHazards(reader, { sclsfCd: "S100" })).items.map((i) => i.id)).toEqual(["C-G1"]);
    expect((await suggestHazards(reader, { constructionType: "2", constructionUnit: "2.1" })).items.map((i) => i.id)).toEqual(["C-CON"]);
    expect((await suggestHazards(reader, { sector: "service" })).items.map((i) => i.id)).toEqual(["C-HEAT"]);
  });

  it("건설 세부작업 행이 공정 코드를 parent_unit 에만 갖고 있어도 그 공정 코드로 찾는다", async () => {
    const row = taxonomyRow({ id: "P3-F-G2b-3-01", target: { kind: "G2b", parent_unit: "P00252 철골 작업 > T01222 인양, 조립" }, hazard: "철골보 위 추락" });
    const reader = fakeHazardReader({
      library: [libraryRow({ concept_id: "C-STEEL", hazard: "철골 위 추락(라이브러리)" })],
      links: [link("C-STEEL", "taxonomy", "P3-F-G2b-3-01")],
      taxonomy: [row]
    });
    expect((await suggestHazards(reader, { procCd: "T01222" })).items.map((i) => i.id)).toEqual(["C-STEEL"]);
  });

  it("조건이 하나도 없으면 400", async () => {
    await expect(suggestHazards(fakeHazardReader({}), {})).rejects.toMatchObject({ status: 400, code: "BAD_INPUT" });
  });
});

const twoJobs = ["T01061", "T01062"];

function industry(codes: string[]) {
  return { id: "90101", jobs: codes.map(id => ({ id, label: id, procCodes: [id] })) };
}

function guestResponse(reader: HazardSuggestionReader, action: string) {
  return handleGuestFirstTime({
    method: "POST", action, body: { answers: { business: "90101", jobs: twoJobs, presence: {} } }, clientKey: action
  }, { enabled: true, allIndustries: true, hazards: { ...reader, firstTimeIndustry: async () => industry(twoJobs) } });
}

async function compareGuest(data: FakeHazardData, options?: Parameters<typeof referenceServer>[1]) {
  const batch = referenceServer(data, options);
  const legacy = { ...referenceServer(data, options).reader, firstTimeByProcess: undefined };
  for (const action of ["preview", "draft"]) {
    const expected = await guestResponse(legacy, action);
    const actual = await guestResponse(batch.reader, action);
    expect(expected.status).toBe(200);
    expect(actual.status).toBe(expected.status);
    expect(Buffer.from(JSON.stringify(actual.body))).toEqual(Buffer.from(JSON.stringify(expected.body)));
  }
  return batch;
}

describe("first-time batched reference queries", () => {
  it.each(["direct", "construction"])("matches master responses at the 1001st %s taxonomy row", async mode => {
    const taxonomy = Array.from({ length: 1001 }, (_, i) => taxonomyRow({
      id: "A" + String(i).padStart(4, "0"), hazard: "분류",
      batch: mode === "direct" ? "direct" : "phase2_construction",
      kras_proc_cd: mode === "direct" ? twoJobs[0] : null,
      target: { parent_unit: "건설 > " + (i === 1000 ? twoJobs[0] : "T99999") }
    }));
    // A second process still gets its own first direct row, even after the global construction cutoff.
    taxonomy.push(taxonomyRow({ id: "Z", kras_proc_cd: twoJobs[1], hazard: "직접 분류" }));
    const data = {
      taxonomy: taxonomy.reverse(),
      links: [link("C-LAST", "taxonomy", "A1000"), link("C-KEEP", "taxonomy", "Z")],
      library: [libraryRow({ concept_id: "C-LAST", hazard: "상한 밖" }), libraryRow({ concept_id: "C-KEEP", hazard: "다른 공정" })]
    };
    const db = await compareGuest(data);
    const items = await db.reader.firstTimeByProcess!(twoJobs, {});
    expect(items.get(twoJobs[0])).toEqual([]);
    expect(items.get(twoJobs[1])?.map(row => row.id)).toEqual(["C-KEEP"]);
  });

  it("keeps long encoded concept URLs under 6000 bytes and preserves shared and unrelated concepts", async () => {
    const ids = Array.from({ length: 200 }, (_, i) => "C-" + "MATERIAL-HANDLING-".repeat(2) + i);
    const data = {
      links: [...ids.map((id, i) => link(id, "kras_process", twoJobs[i % 2])),
        link(ids[0], "kras_std_factor", "factor", twoJobs[1], 0.7), link("C-OTHER", "kras_process", "T99999")],
      library: [...ids, "C-OTHER"].map(id => libraryRow({ concept_id: id, hazard: id }))
    };
    const db = await compareGuest(data);
    const library = db.requests.find(url => url.pathname.endsWith("/safeclaw_hazard_library"))!;
    expect(library.searchParams.has("concept_id")).toBe(false);
    const over = new URL(library);
    over.searchParams.set("concept_id", "in.(" + ids.join(",") + ")");
    expect(Buffer.byteLength(over.href)).toBeGreaterThan(6000);
    expect(Math.max(...db.requests.map(url => Buffer.byteLength(url.href)))).toBeLessThanOrEqual(6000);
  });

  it.each([350, 700])("bounds ref/ref2 and taxonomy URLs in member preview with %i processes", async size => {
    const codes = Array.from({ length: size }, (_, i) => "T" + String(i).padStart(5, "0"));
    const data = {
      taxonomy: [taxonomyRow({ id: "A", hazard: "분류", kras_proc_cd: codes[0] })],
      links: [link("C-SHARED", "kras_process", codes[0]), link("C-SHARED", "kras_std_factor", "x", codes.at(-1)),
        link("C-TAX", "taxonomy", "A"), link("C-OTHER", "kras_process", "T99999")],
      library: ["C-SHARED", "C-TAX", "C-OTHER"].map(id => libraryRow({ concept_id: id, hazard: id }))
    };
    const db = referenceServer(data);
    const preview = (reader: HazardSuggestionReader) => firstTimePreview({ suggest: createFirstTimeSuggest(reader),
      answers: { business: "20202", jobs: codes }, readIndustry: async () => ({ ...industry(codes), id: "20202" }) }); // 90101 은 검수한 문장만 낸다
    const expected = await preview({ ...referenceServer(data).reader, firstTimeByProcess: undefined });
    expect(expected.rows).toHaveLength(2); // 두 일에 걸친 같은 문장은 한 줄
    expect(JSON.stringify(await preview(db.reader))).toBe(JSON.stringify(expected));
    expect(db.requests).toHaveLength(3);
    expect(Math.max(...db.requests.map(url => Buffer.byteLength(url.href)))).toBeLessThanOrEqual(6000);
    expect(db.requests[0].searchParams.has("or")).toBe(size === 350);
    expect(db.requests[1].searchParams.has("or")).toBe(false);
  }, 30_000);

  it("quotes only reserved list values and preserves escaped quotes and backslashes", async () => {
    const id = 'C,"(x)\\z';
    const db = referenceServer({ links: [link(id, "kras_process", twoJobs[0])], library: [libraryRow({ concept_id: id, hazard: id })] });
    const result = await db.reader.firstTimeByProcess!(twoJobs, {});
    expect(result.get(twoJobs[0])?.map(row => row.id)).toEqual([id]);
    expect(db.requests[1].searchParams.get("or")).toBe("(ref.in.(T01061,T01062),ref2.in.(T01061,T01062))");
    expect(db.requests[2].searchParams.get("concept_id")).toBe('in.("C,\\"(x)\\\\z")');
  });

  function manyLinks(count: number) {
    return {
      links: Array.from({ length: count }, (_, i) => link(i === count - 1 ? "C-LAST" : "C-COMMON", "kras_std_factor", String(i), twoJobs[i % 2])),
      library: ["C-COMMON", "C-LAST"].map(id => libraryRow({ concept_id: id, hazard: id }))
    };
  }

  it("orders and reads every nonempty taxonomy, link and library page exactly once", async () => {
    const ids = Array.from({ length: 1001 }, (_, i) => String(i).padStart(4, "0"));
    const db = referenceServer({
      taxonomy: ids.map((id, i) => taxonomyRow({ id, hazard: id, kras_proc_cd: twoJobs[i % 2] })),
      links: ids.map(id => link(id, "taxonomy", id)),
      library: ids.map(id => libraryRow({ concept_id: id, hazard: id }))
    });
    const result = await db.reader.firstTimeByProcess!(twoJobs, {});
    for (const [index, code] of twoJobs.entries()) {
      expect(result.get(code)?.map(item => item.id)).toEqual(ids.filter((_, i) => i % 2 === index));
    }
    expect(db.requests.map(url => [url.pathname.split("/").at(-1), ...["order", "offset", "limit"].map(k => url.searchParams.get(k))]))
      .toEqual(["safeclaw_hazard_taxonomy", "safeclaw_hazard_library_links", "safeclaw_hazard_library"].flatMap(table =>
        ["0", "1000"].map(offset => [table, table.endsWith("_library") ? "concept_id.asc" : "id.asc", offset, "1000"])));
  });

  it.each([
    { count: 501, pageSize: 500, omitCount: false, offsets: [0, 500] },
    { count: 1000, pageSize: 1000, omitCount: false, offsets: [0] },
    { count: 1001, pageSize: 1000, omitCount: true, offsets: [0, 1000] }
  ])("reads $count links with page size $pageSize and omitCount=$omitCount", async ({ count, offsets, ...options }) => {
    const db = await compareGuest(manyLinks(count), options);
    const links = db.requests.filter(url => url.pathname.endsWith("_links"));
    expect(links.map(url => Number(url.searchParams.get("offset")))).toEqual([...offsets, ...offsets]);
    const result = await db.reader.firstTimeByProcess!(twoJobs, {});
    expect(result.get(twoJobs[(count - 1) % 2])?.map(r => r.id)).toContain("C-LAST");
  });

  it.each(["fail", "empty"] as const)("returns only the general error when continuation is %s", async continuation => {
    const db = referenceServer(manyLinks(501), { pageSize: 500, continuation });
    for (const action of ["preview", "draft"]) {
      expect(await guestResponse(db.reader, action)).toEqual({ status: 500, body: {
        ok: false, code: "INTERNAL", message: "위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요."
      } });
    }
    expect(db.requests.filter(url => url.searchParams.get("offset") === "500")).toHaveLength(2);
    expect(db.requests.some(url => url.pathname.endsWith("/safeclaw_hazard_library"))).toBe(false);
  });

  it.each([3, 1000])("treats an unknown total (*) like a missing count — %s links answer 200 like master", async count => {
    const db = await compareGuest(manyLinks(count), { unknownTotal: true });
    const result = await db.reader.firstTimeByProcess!(twoJobs, {});
    expect(result.get(twoJobs[(count - 1) % 2])?.map(r => r.id)).toContain("C-LAST");
  });

  it("calls the batch method with its reader as receiver", async () => {
    const reader = { ...fakeHazardReader({}), result: new Map<string, HazardSuggestion[]>(),
      async firstTimeByProcess() { return this.result; } };
    expect(await createFirstTimeSuggest(reader).batch!(twoJobs)).toBe(reader.result);
  });
});

describe("원장 API GET hazard-suggestions", () => {
  it("서버 쪽 조회기로 제안을 돌려준다", async () => {
    const res = await handleLedgerApi(service, "user-1", request("procCd=T001"), { hazards: fakeHazardReader(processData()) });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect((res.body.items as unknown[])[0]).toMatchObject({ source: "library", id: CRANE.concept_id });
  });

  it("조회기가 없으면 503, 조건이 없으면 400", async () => {
    expect((await handleLedgerApi(service, "user-1", request("procCd=T777"))).status).toBe(503);
    expect((await handleLedgerApi(service, "user-1", request(""), { hazards: fakeHazardReader({}) })).status).toBe(400);
  });
});

it("recovers library harms after a transient first response", async () => {
  let reads = 0;
  const db = createClient("https://offline.invalid", "fixture", { global: {
    fetch: async () => ++reads === 1 ? Response.json({}, { status: 503, headers: { "retry-after": "0" } }) : Response.json([CRANE])
  } });
  expect(await supabaseHazardSuggestionReader(db).libraryHarms!()).toEqual([CRANE]);
  expect(reads).toBe(2);
});

it("honors Retry-After and recovers on the third reference read", async () => {
  const reads: number[] = [];
  const db = createClient("https://offline.invalid", "fixture", { global: {
    fetch: async () => {
      reads.push(Date.now());
      return reads.length < 3
        ? Response.json({}, { status: 503, headers: { "retry-after": reads.length === 1 ? "1" : "0" } })
        : Response.json([CRANE]);
    }
  } });
  expect(await supabaseHazardSuggestionReader(db).libraryHarms!()).toEqual([CRANE]);
  expect(reads).toHaveLength(3);
  expect(reads[1] - reads[0]).toBeGreaterThanOrEqual(900);
}, 20000);

it("keeps the SDK retry budget for repeated reference transport errors", async () => {
  let reads = 0;
  const db = createClient("https://offline.invalid", "fixture", { global: {
    fetch: async () => { reads++; throw new Error("temporary offline"); }
  } });
  await expect(supabaseHazardSuggestionReader(db).libraryHarms!()).rejects.toThrow();
  expect(reads).toBe(4);
}, 20000);
