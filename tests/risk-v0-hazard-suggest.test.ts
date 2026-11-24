import { describe, expect, it } from "vitest";

import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import type { LedgerService } from "@/lib/risk-v0/ledger-service";
import { suggestHazards, type KrasConstructionFactorRow, type KrasStdFactorRow } from "@/lib/risk-v0/hazard-suggest";
import { fakeHazardReader, taxonomyRow } from "./helpers/hazard-taxonomy-fakes";

// 위험요인 제안 — KRAS 표준요인을 먼저 그대로, KRAS 에 없거나 모자란 자리(G1·G3·건설 이름·서비스)는
// 우리 가공 분류표(019 safeclaw_hazard_taxonomy) 행을 함께 돌려준다. 확인대기 행은 「확인 중」.

const STD_T1: KrasStdFactorRow[] = [
  { factor_no: 101, proc_cd: "T001", hazard: "회전체 끼임", add_action: "덮개 설치", risk_class_nm: "기계적 요인" },
  { factor_no: 102, proc_cd: "T001", hazard: "바닥 미끄러짐", add_action: null, risk_class_nm: "작업환경" }
];
const CON_C9: KrasConstructionFactorRow[] = [{ proc_cd: "C9", ord: 1, hazard: "개구부 추락", action: "덮개·난간" }];

describe("위험요인 제안(suggestHazards)", () => {
  it("KRAS 표준요인 0건 공정(G3) → 우리 행이 나온다", async () => {
    const reader = fakeHazardReader({
      std: STD_T1,
      taxonomy: [
        taxonomyRow({ id: "P3-G3-01", gap_key: "G3", kras_proc_cd: "T777", hazard: "고온 표면 화상", measures: ["단열 덮개"], legal_basis: ["안전보건규칙 제1조"] }),
        taxonomyRow({ id: "P3-G3-02", gap_key: "G3", kras_proc_cd: "T888", hazard: "다른 공정 행" })
      ]
    });
    const result = await suggestHazards(reader, { procCd: "T777" });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ source: "safeclaw_taxonomy", id: "P3-G3-01", hazard: "고온 표면 화상", status: "채택", statusLabel: null, measures: ["단열 덮개"], legalBasis: ["안전보건규칙 제1조"] });
    expect(result.counts).toMatchObject({ kras: 0, taxonomy: 1, pending: 0 });
  });

  it("KRAS 있는 공정 → 기존 KRAS 결과 그대로(회귀), 다른 공정 우리 행은 섞이지 않는다", async () => {
    const krasOnly = await suggestHazards(fakeHazardReader({ std: STD_T1 }), { procCd: "T001" });
    const withTaxonomy = await suggestHazards(
      fakeHazardReader({
        std: STD_T1,
        taxonomy: [
          taxonomyRow({ id: "X-1", kras_proc_cd: "T002", hazard: "남의 공정" }),
          taxonomyRow({ id: "X-2", kras_proc_cd: "T001", hazard: "회전체 끼임(가공)", note: "KRAS 매핑 — 새 위험 행이 아니라 KRAS T001 No.101 을 연결하는 행.; KRAS 매핑: T001/101" })
        ]
      }),
      { procCd: "T001" }
    );
    expect(krasOnly.items.map((i) => [i.source, i.id, i.hazard])).toEqual([
      ["kras", "kras:std:101", "회전체 끼임"],
      ["kras", "kras:std:102", "바닥 미끄러짐"]
    ]);
    expect(withTaxonomy.items).toEqual(krasOnly.items);
    expect(krasOnly.items[0]).toMatchObject({ status: "표준", statusLabel: null, measures: ["덮개 설치"], riskClass: "기계적 요인" });
    expect(krasOnly.items[1].measures).toEqual([]);
  });

  it("확인대기 행은 status 를 싣고 「확인 중」으로 구분된다", async () => {
    const result = await suggestHazards(
      fakeHazardReader({
        taxonomy: [
          taxonomyRow({ id: "B", kras_proc_cd: "T777", hazard: "확인 안 된 위험", status: "확인대기" }),
          taxonomyRow({ id: "A", kras_proc_cd: "T777", hazard: "채택된 위험", status: "채택" })
        ]
      }),
      { procCd: "T777" }
    );
    expect(result.items.map((i) => [i.id, i.status, i.statusLabel])).toEqual([
      ["A", "채택", null],
      ["B", "확인대기", "확인 중"]
    ]);
    expect(result.counts.pending).toBe(1);
  });

  // note 모양은 적재본(phase2_construction/final_load.json)을 따른다 — 원래 note + 적재기가 붙인 「; KRAS 매핑: 공정/요인번호」.
  it("「KRAS 매핑」 행은 이어 둔 KRAS 요인이 같은 응답에 있으면 두 번 보이지 않고 그 KRAS 행 쪽에 합친다", async () => {
    const mapped = taxonomyRow({ id: "M-1", kras_proc_cd: "T001", hazard: "회전체 끼임 — 가공", note: "KRAS 매핑 — 새 위험 행이 아니라 KRAS T001 No.101 을 이 공정에 연결하는 행.; KRAS 매핑: T001/101" });
    const extra = taxonomyRow({ id: "E-1", kras_proc_cd: "T001", hazard: "KRAS 에 없는 추가 위험", status: "확인대기" });
    // 빈 자리를 채우며 KRAS 이웃을 적어 둔 행(원래 note 가 「KRAS 매핑」으로 시작하지 않음)은 새 위험이라 그대로 낸다.
    const related = taxonomyRow({ id: "R-1", kras_proc_cd: "T001", hazard: "마감재 파손 추락", note: "이 행은 마감재 파손만 다룸. 덮개 미고정은 KRAS 와 뜻이 같아 뺌.; KRAS 매핑: T001:101" });
    const withKras = await suggestHazards(fakeHazardReader({ std: STD_T1, taxonomy: [mapped, extra, related] }), { procCd: "T001" });
    expect(withKras.items.map((i) => i.id)).toEqual(["kras:std:101", "kras:std:102", "R-1", "E-1"]);
    expect(withKras.mergedIntoKras).toEqual([{ id: "M-1", krasIds: ["kras:std:101"], krasRefs: ["T001/101"] }]);
    expect(withKras.items.filter((i) => i.hazard.includes("회전체"))).toHaveLength(1);
    expect(withKras.items.find((i) => i.id === "R-1")?.krasRefs).toEqual(["T001/101"]);
  });

  it("KRAS 0건 공정(G3)에 형제 공정 요인을 이어 둔 매핑 행은 그대로 나오고, 「새 행 아님」 행은 늘 빠진다", async () => {
    const g3 = taxonomyRow({ id: "P3-F-G3-4-18", gap_key: "F-G3-4|목재 공정 기본 위험|T07224", target: { kind: "G3", proc_cd: "T07224" }, kras_proc_cd: "T07224", hazard: "정비의 운전정지·잠금 미실시 끼임", note: "KRAS 매핑 — T07224 는 KRAS 표준요인 0건이라 같은 세분류의 같은 이름 공정 T05033 행을 통째로 연결한다.; KRAS 매핑: T05033/12506, T05033/12507" });
    const notNew = taxonomyRow({ id: "P3-F-G2b-2-04", kras_proc_cd: "T07224", hazard: "비계 설치 중 고압선 감전", note: "KRAS 매핑 — 새 행 아님. 상호참조만 둠.; KRAS 매핑: T01321:18589" });
    const result = await suggestHazards(fakeHazardReader({ taxonomy: [g3, notNew] }), { procCd: "T07224" });
    expect(result.items.map((i) => [i.id, i.gapKind, i.krasRefs])).toEqual([["P3-F-G3-4-18", "G3", ["T05033/12506", "T05033/12507"]]]);
    expect(result.mergedIntoKras).toEqual([{ id: "P3-F-G2b-2-04", krasIds: [], krasRefs: ["T01321/18589"] }]);
  });

  it("G3 kras_map 이 객체인 행(「{'id': 'T04986#538', …}」)도 요인 번호를 읽어 같은 응답 KRAS 행에 합친다", async () => {
    const row = taxonomyRow({
      id: "P3-F-G3-2-19",
      kras_proc_cd: "T04986",
      hazard: "편직 공정의 공통 위험",
      note: "KRAS 매핑. 이 공정은 KRAS 표준요인 0건이라 형제 공정 T04986 의 표준요인을 그대로 연결.; KRAS 매핑: {'id': 'T04986#538', 'proc_cd': 'T04986', 'std_factor_no': 538, 'risk_class': '1.1'}"
    });
    const result = await suggestHazards(
      fakeHazardReader({ std: [{ factor_no: 538, proc_cd: "T04986", hazard: "편직기 끼임", add_action: null, risk_class_nm: null }], taxonomy: [row] }),
      { procCd: "T04986" }
    );
    expect(result.items.map((i) => i.id)).toEqual(["kras:std:538"]);
    expect(result.mergedIntoKras).toEqual([{ id: "P3-F-G3-2-19", krasIds: ["kras:std:538"], krasRefs: ["T04986/538"] }]);
  });

  it("kras_map 의 다른 두 모양(「{'proc_cd': …, 'std_no': N}」·요인번호만)도 읽는다", async () => {
    const dictRow = taxonomyRow({ id: "D-1", kras_proc_cd: "T07207", hazard: "a", note: "KRAS 매핑 — 새 위험 행이 아니라 연결.; KRAS 매핑: {'proc_cd': 'T04993', 'std_no': 8938, 'risk_class': '1.1 협착위험 부분(감김,끼임)', 'law': '기준규칙 제93조'}" });
    const bareRow = taxonomyRow({ id: "N-1", kras_proc_cd: "T07207", hazard: "b", note: "KRAS 매핑 — T07207 는 0건이라 같은 이름 공정 행을 통째로 연결한다.; KRAS 매핑: 1277, 1171" });
    const result = await suggestHazards(fakeHazardReader({ taxonomy: [dictRow, bareRow] }), { procCd: "T07207" });
    expect(result.items.map((i) => [i.id, i.krasRefs])).toEqual([
      ["D-1", ["T04993/8938"]],
      ["N-1", ["1277", "1171"]]
    ]);
  });

  it("건설 세부작업 행이 공정 코드를 parent_unit 에만 갖고 있어도 그 공정 코드로 찾는다", async () => {
    const row = taxonomyRow({ id: "P3-F-G2b-3-01", target: { kind: "G2b", 공종: "3. 철골공사", 단위작업: "3.1 철골 작업", 세부작업: "3.1.2 철골 부재 인양, 조립", sclsf: "D00004", parent_unit: "P00252 철골 작업 > T01222 인양, 조립" }, hazard: "철골보 위 부재 운반 중 추락" });
    const reader = fakeHazardReader({ taxonomy: [row, taxonomyRow({ id: "other", target: { kind: "G2b", parent_unit: "P00253 조적 > T01224 자재반입" }, hazard: "다른 공정" })] });
    expect((await suggestHazards(reader, { procCd: "T01222" })).items.map((i) => i.id)).toEqual(["P3-F-G2b-3-01"]);
  });

  it("공정 없는 업종(G1) — 소분류 코드만으로 우리 행이 나오고, 공정을 주면 다른 공정 행은 빠진다", async () => {
    const data = {
      taxonomy: [
        taxonomyRow({ id: "G1-1", gap_key: "G1", kras_sclsf_cd: "S100", hazard: "업종 공통 위험" }),
        taxonomyRow({ id: "G3-9", gap_key: "G3", kras_sclsf_cd: "S100", kras_proc_cd: "T900", hazard: "T900 공정 위험" })
      ]
    };
    const only = await suggestHazards(fakeHazardReader(data), { sclsfCd: "S100" });
    expect(only.items.map((i) => i.id)).toEqual(["G1-1", "G3-9"]);
    const withProc = await suggestHazards(fakeHazardReader(data), { sclsfCd: "S100", procCd: "T123" });
    expect(withProc.items.map((i) => i.id)).toEqual(["G1-1"]);
  });

  it("건설 공종·단위작업·세부작업 이름으로 우리 행을 찾고, KRAS 건설 요인이 있으면 앞에 둔다", async () => {
    const reader = fakeHazardReader({
      construction: CON_C9,
      taxonomy: [
        taxonomyRow({ id: "C-1", target: { kind: "G2b", 공종: "2. 철근콘크리트 공사", 단위작업: "2.1 거푸집 작업", 세부작업: "2.1.3 동바리 설치" }, hazard: "동바리 붕괴" }),
        taxonomyRow({ id: "C-2", target: { kind: "G2b", 공종: "2. 철근콘크리트 공사", 단위작업: "2.1 거푸집 작업", 세부작업: "2.1.4 해체" }, hazard: "낙하" }),
        taxonomyRow({ id: "C-3", target: { kind: "G2", 공종: "4. 마감공사", 단위작업: "4.3 석재 및 타일 작업" }, hazard: "다른 공종" }),
        taxonomyRow({ id: "C-4", target: { kind: "G2", 공종: "12. 철근콘크리트 공사", 단위작업: "12.1 거푸집 작업" }, hazard: "번호가 다른 같은 이름" })
      ]
    });
    // 번호째 이름·번호 뗀 이름·번호만 — 어느 쪽으로 물어도 같은 칸
    const byUnit = await suggestHazards(reader, { constructionType: "2. 철근콘크리트 공사", constructionUnit: "2.1 거푸집 작업" });
    expect(byUnit.items.map((i) => i.id)).toEqual(["C-1", "C-2"]);
    expect((await suggestHazards(reader, { constructionType: "2", constructionUnit: "2.1" })).items.map((i) => i.id)).toEqual(["C-1", "C-2"]);
    expect((await suggestHazards(reader, { constructionUnit: "거푸집 작업" })).items.map((i) => i.id)).toEqual(["C-1", "C-2", "C-4"]);
    const byTask = await suggestHazards(reader, { procCd: "C9", constructionType: "2. 철근콘크리트 공사", constructionUnit: "2.1 거푸집 작업", constructionTask: "2.1.3 동바리 설치" });
    expect(byTask.items.map((i) => [i.source, i.id])).toEqual([
      ["kras", "kras:con:C9:1"],
      ["safeclaw_taxonomy", "C-1"]
    ]);
    expect(byTask.items[0]).toMatchObject({ hazard: "개구부 추락", measures: ["덮개·난간"] });
  });

  // 서비스 행 모양은 적재본(phase2_service/candidates_v2.json)을 따른다 — sector 가 갈래 표기이고 소분류 코드는 대부분 비어 있다.
  it("서비스 업종 — 공통 행은 늘, 소분류·갈래를 주면 그것으로 좁힌다", async () => {
    const reader = fakeHazardReader({
      taxonomy: [
        taxonomyRow({ id: "P2-001", batch: "phase2_service", sector: "보건-병원", kras_sclsf_cd: "90714", hazard: "환자 이동 보조 중 요통" }),
        taxonomyRow({ id: "P2-010", batch: "phase2_service", sector: "소매-편의점·소형 슈퍼", hazard: "고객 폭언" }),
        taxonomyRow({ id: "P2-020", batch: "phase2_service", sector: "공통-폭염", hazard: "폭염 온열질환" }),
        taxonomyRow({ id: "P3-1", batch: "phase2_construction", hazard: "건설 행" })
      ]
    });
    expect((await suggestHazards(reader, { sector: "service" })).items.map((i) => i.id)).toEqual(["P2-001", "P2-010", "P2-020"]);
    expect((await suggestHazards(reader, { sector: "service", sclsfCd: "90714" })).items.map((i) => i.id)).toEqual(["P2-001", "P2-020"]);
    expect((await suggestHazards(reader, { sector: "service", serviceArea: "편의점" })).items.map((i) => i.id)).toEqual(["P2-010", "P2-020"]);
  });

  it("조건이 하나도 없으면 400", async () => {
    await expect(suggestHazards(fakeHazardReader({}), {})).rejects.toMatchObject({ status: 400, code: "BAD_INPUT" });
  });
});

describe("원장 API GET hazard-suggestions", () => {
  const service = {} as LedgerService;
  const request = (query: string) => ({ method: "GET", segments: ["hazard-suggestions"], query: new URLSearchParams(query), body: {} });

  it("서버 쪽 조회기로 제안을 돌려준다", async () => {
    const hazards = fakeHazardReader({ taxonomy: [taxonomyRow({ id: "P3-G3-01", kras_proc_cd: "T777", hazard: "고온 표면 화상", status: "확인대기" })] });
    const res = await handleLedgerApi(service, "user-1", request("procCd=T777"), { hazards });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, items: [{ source: "safeclaw_taxonomy", id: "P3-G3-01", statusLabel: "확인 중" }] });
  });

  it("조회기가 없으면 503, 조건이 없으면 400", async () => {
    expect((await handleLedgerApi(service, "user-1", request("procCd=T777"))).status).toBe(503);
    expect((await handleLedgerApi(service, "user-1", request(""), { hazards: fakeHazardReader({}) })).status).toBe(400);
  });
});
