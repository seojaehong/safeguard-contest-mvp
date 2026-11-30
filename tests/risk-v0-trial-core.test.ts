// 조각 3 — 점검 코어 일반화. 견본 고정값(시트 하나·머리행 [1]·끝 행)을 걷어 내고, 시트 여러 개인 내 서식도
// 로그인 경로와 같은 시트 제안·시트 결정(proposal.ts)으로 고른 뒤 같은 코어(runTrialCore)로 점검한다.
// 픽스처 값은 전부 합성이다(실명·주민번호·연락처 없음).
import { describe, expect, it } from "vitest";
import type { ExtractXlsxRowsResult, ExtractedXlsxCell, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { proposeFromExtract } from "@/lib/risk-v0/proposal";
import { runSampleCheck, SAMPLE_SHEET, sampleExtract } from "@/lib/risk-v0/sample-trial";
import { bindingForHeaderRows, numberToCol } from "@/lib/risk-v0/sheet-binding";
import { sheetInfo } from "./helpers/risk-ledger-fakes";

const TODAY = "2026-11-25";

/** 머리행 1행 + 자료 행(2행부터) 추출 결과. 빈 값은 칸을 싣지 않는다(엔진과 같게) */
function extractOf(sheet: string, headers: readonly string[], rows: readonly (readonly XlsxRaw[])[], startRow = 2): ExtractXlsxRowsResult {
  const toRow = (values: readonly XlsxRaw[], rowNumber: number) => {
    const cells: Record<string, ExtractedXlsxCell> = {};
    values.forEach((raw, i) => {
      if (raw !== null && raw !== "") cells[headers[i] || `열${i + 1}`] = { cell: `${numberToCol(i + 1)}${rowNumber}`, raw };
    });
    return { rowNumber, cells };
  };
  return { ok: true, sheet, headers: [...headers], warnings: [], rows: rows.map((values, r) => toRow(values, startRow + r)) };
}

// 표지 — 제목·사업장·작성일만 있는 시트(평가 행 0)
const COVER_NAME = "표지";
const COVER_INFO = sheetInfo(COVER_NAME, "A1:D5", { merges: ["A1:D1"] });
const coverExtract = () => extractOf(COVER_NAME, ["위험성평가 결과서", "", "", ""], [["", "", "", ""], ["사업장", "합성 사업장", "", ""], ["작성일", "2026-11-01", "", ""], ["작성", "안전관리자", "", ""]]);

const SAMPLE_INFO = sheetInfo(SAMPLE_SHEET.name, SAMPLE_SHEET.dims);

const sheetsOf = (...pairs: [ReturnType<typeof sheetInfo>, ExtractXlsxRowsResult][]) => pairs.map(([info, extract]) => ({ info, extract }));

describe("점검 코어 일반화 — trial-core.ts", () => {
  it("머리행·끝 행을 고정하지 않아도 견본 제안이 예전 고정값(머리행 [1]·끝 13행)과 같다", () => {
    const extract = sampleExtract();
    const auto = proposeFromExtract({ ...SAMPLE_SHEET, merges: [] }, extract);
    const fixed = proposeFromExtract({ ...SAMPLE_SHEET, merges: [] }, extract, { binding: bindingForHeaderRows(SAMPLE_SHEET, extract, [1]) });
    expect(auto.binding).toEqual({ ...fixed.binding, dataEndRow: 13 });
    expect(auto.rows).toEqual(fixed.rows);
  });

  it("앞에 표지 시트(평가 행 0)를 붙여도 위험성평가표를 채택하고 결과가 견본과 같다", async () => {
    const { runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    const out = runTrialSheets(sheetsOf([COVER_INFO, coverExtract()], [SAMPLE_INFO, sampleExtract()]), TODAY);
    expect(out.decisions.find((d) => d.name === COVER_NAME)?.status).toBe("excluded");
    expect(out.decisions.find((d) => d.name === SAMPLE_SHEET.name)?.status).toBe("adopted");
    expect(out.adopted?.sheet).toBe(SAMPLE_SHEET.name);
    const sample = runSampleCheck(TODAY);
    const result = out.adopted!.result;
    expect(result.binding).toEqual(sample.binding);
    expect(result.scaleId).toBe(sample.scaleId);
    expect(result.rowCount).toBe(sample.rowCount);
    expect(result.findings).toEqual(sample.findings);
    expect(result.basisCount).toBe(sample.basisCount);
  });

  it("채택 시트는 놓인 순서가 아니라 시트 결정으로 고른다(표지가 뒤·가운데에 있어도)", async () => {
    const { runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    const sample = runSampleCheck(TODAY);
    const BACK_NAME = "결재";
    const backInfo = sheetInfo(BACK_NAME, "A1:D5");
    const backExtract = () => extractOf(BACK_NAME, ["결재", "", "", ""], [["작성", "검토", "승인", ""], ["합성 갑", "합성 을", "합성 병", ""]]);
    const layouts = [
      sheetsOf([SAMPLE_INFO, sampleExtract()], [COVER_INFO, coverExtract()]),
      sheetsOf([COVER_INFO, coverExtract()], [SAMPLE_INFO, sampleExtract()], [backInfo, backExtract()])
    ];
    for (const sheets of layouts) {
      const out = runTrialSheets(sheets, TODAY);
      const at = sheets.findIndex((s) => s.info.name === SAMPLE_SHEET.name);
      expect(out.decisions.find((d) => d.name === SAMPLE_SHEET.name)?.status).toBe("adopted");
      expect(out.adopted?.sheet).toBe(SAMPLE_SHEET.name);
      expect(out.adopted!.proposal).toBe(out.proposals[at]);
      expect(out.adopted!.result.findings).toEqual(sample.findings);
      expect(out.adopted!.result.rowCount).toBe(sample.rowCount);
    }
  });

  it("평가 행이 있는 시트가 둘이면 점수가 높은 시트를 채택한다(앞 시트가 아니라)", async () => {
    const { runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    const headers = ["No", "작업", "유해·위험요인", "가능성", "중대성", "감소대책", "담당·기한"];
    const rows: XlsxRaw[][] = [[1, "합성 작업 가", "합성 위험요인 가", "높음", "보통", "합성 대책 가", "작업반장"]];
    const out = runTrialSheets(sheetsOf([sheetInfo("간이 평가", "A1:G2"), extractOf("간이 평가", headers, rows)], [SAMPLE_INFO, sampleExtract()]), TODAY);
    const [simple, full] = out.proposals;
    expect(simple.rows.adopted.length).toBeGreaterThan(0);
    expect(full.binding.score).toBeGreaterThan(simple.binding.score);
    expect(out.adopted?.sheet).toBe(SAMPLE_SHEET.name);
    expect(out.adopted!.proposal).toBe(full);
  });

  it("평가 행이 없는 파일은 예외 없이 adopted 없음을 돌려준다", async () => {
    const { runTrialCore, runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    // ① 표지만 있는 파일 — 채택할 시트가 없다
    const coverOnly = runTrialSheets(sheetsOf([COVER_INFO, coverExtract()]), TODAY);
    expect(coverOnly.adopted).toBeNull();
    expect(coverOnly.decisions.map((d) => d.status)).not.toContain("adopted");
    // ② 머리글만 있는 평가표 — 시트는 채택 후보지만 평가 행이 0 이다
    const headerOnlyInfo = sheetInfo("빈 평가표", "A1:L1");
    const headerOnly = extractOf("빈 평가표", sampleExtract().headers, []);
    const empty = runTrialSheets(sheetsOf([COVER_INFO, coverExtract()], [headerOnlyInfo, headerOnly]), TODAY);
    expect(empty.decisions.find((d) => d.name === "빈 평가표")?.status).toBe("adopted");
    expect(empty.adopted).toBeNull();
    // ③ 코어를 직접 불러도(위험요인 열 없는 표지 제안) 예외 없이 빈 결과
    const coverProposal = proposeFromExtract(COVER_INFO, coverExtract());
    const direct = runTrialCore(coverExtract(), COVER_INFO, coverProposal, TODAY);
    expect(direct.rowCount).toBe(0);
    expect(direct.rowFindings).toEqual([]);
    expect(direct.missing).toBe(0);
  });

  it("척도를 못 찾는 서식(scaleId null)과 찾는 서식 둘 다 처리한다", async () => {
    const { runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    // 가능성·중대성을 낱말로 적은 서식 — 숫자가 없어 내장 척도를 고르지 못한다
    const headers = ["No", "작업", "유해·위험요인", "가능성", "중대성", "감소대책", "담당·기한"];
    const rows: XlsxRaw[][] = [
      [1, "합성 작업 가", "합성 위험요인 가", "높음", "보통", "합성 대책 가", "작업반장\n2026. 12. 15."],
      [2, "합성 작업 나", "합성 위험요인 나", "낮음", "높음", "합성 대책 나", "관리감독자\n2026. 12. 31."]
    ];
    const noScale = runTrialSheets(sheetsOf([sheetInfo("평가", "A1:G3"), extractOf("평가", headers, rows)]), TODAY);
    expect(noScale.adopted).not.toBeNull();
    expect(noScale.adopted!.result.scaleId).toBeNull();
    expect(noScale.adopted!.result.rowCount).toBe(2);
    const withScale = runTrialSheets(sheetsOf([SAMPLE_INFO, sampleExtract()]), TODAY);
    expect(withScale.adopted!.result.scaleId).toBe("kras_5x4");
  });

  it("회차 단위 결과는 따로 묶이고 missing 에 들지 않는다", async () => {
    const { runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    const result = runTrialSheets(sheetsOf([SAMPLE_INFO, sampleExtract()]), TODAY).adopted!.result;
    expect(result.cycleFindings.length).toBeGreaterThan(0);
    expect(result.rowFindings.length).toBeGreaterThan(0);
    expect(result.cycleFindings.every((f) => f.target.kind !== "row")).toBe(true);
    expect(result.rowFindings.every((f) => f.target.kind === "row")).toBe(true);
    expect(result.rowFindings.length + result.cycleFindings.length).toBe(result.findings.length);
    expect(result.missing).toBe(result.rowFindings.length);
  });

  it("내용 점검(RQ-Q)은 contentFindings 로만 묶이고 findings·missing 에 들지 않는다(참고 데이터 없는 Q04~Q07 만)", async () => {
    const { runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    const headers = ["No", "유해·위험요인", "감소대책", "가능성", "중대성", "위험성"];
    const rows = [1, 2, 3, 4, 5].map((n) => [n, "작업자 부주의", "안전교육 실시", 2, 2, 4]);
    const result = runTrialSheets(sheetsOf([sheetInfo("평가표", "A1:F6"), extractOf("평가표", headers, rows)]), TODAY).adopted!.result;
    const counts = result.contentFindings.reduce<Record<string, number>>((acc, f) => ((acc[f.ruleId] = (acc[f.ruleId] ?? 0) + 1), acc), {});
    expect(counts).toEqual({ "RQ-Q04": 1, "RQ-Q06": 5, "RQ-Q07": 5 });
    expect(result.findings.some((f) => f.ruleId.startsWith("RQ-Q"))).toBe(false);
    expect(result.missing).toBe(result.rowFindings.length);
  });

  it("견본(천장크레인 사례 A)은 내용 점검 0건", async () => {
    const { runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    expect(runTrialSheets(sheetsOf([SAMPLE_INFO, sampleExtract()]), TODAY).adopted!.result.contentFindings).toEqual([]);
  });
});

// 교차시험 261128 C3 — 하인리히형 서식(허용 여부 열 + 허용 행 대책 「현 수준 유지 (허용 가능)」). 값은 합성
describe("허용 여부 열 — 체험 경로가 묶인 값을 쓴다", () => {
  const headers = ["No", "유해·위험요인", "빈도", "강도", "위험도", "허용 여부", "감소대책", "개선 후 위험도", "담당자", "개선 예정일"];
  const rows: XlsxRaw[][] = [
    [1, "합성 프레스 금형 사이 손 끼임 위험", 3, 5, 15, "불가", "합성 인터록 설치", 5, "합성 보전반장", "2026-12-31"],
    [2, "합성 통로 바닥 기름 미끄러짐 위험", 1, 2, 2, "허용", "현 수준 유지 (허용 가능)", "", "", ""],
    [3, "합성 지게차 후진 부딪힘 위험", 2, 3, 6, "", "합성 후방 경보 설치", 3, "합성 물류반장", "2026-12-31"]
  ];
  const run = async () => {
    const { runTrialSheets } = await import("@/lib/risk-v0/trial-core");
    return runTrialSheets(sheetsOf([sheetInfo("평가표", "A1:J4"), extractOf("평가표", headers, rows)]), TODAY).adopted!.result;
  };

  it("「허용 여부」 열을 묶고, 허용·불가가 적힌 행은 RQ-R09 를 내지 않는다(빈 칸만 낸다)", async () => {
    const result = await run();
    expect(result.binding.columns.find((c) => c.header === "허용 여부")?.target).toBe("acceptable");
    expect(result.rowFindings.filter((f) => f.ruleId === "RQ-R09").map((f) => (f.target as { anchorRow: number }).anchorRow)).toEqual([4]);
  });

  it("허용 행의 「현 수준 유지 (허용 가능)」는 조치 없음 결정 — 담당·기한·개선 후 빈칸을 누락으로 보지 않는다", async () => {
    const result = await run();
    expect(result.rowFindings.filter((f) => (f.target as { anchorRow: number }).anchorRow === 3)).toEqual([]);
  });
});
