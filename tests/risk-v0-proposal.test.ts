// 조각 2 — 조합 공용화(동작 불변). 로그인 경로 registerSource 의 시트 제안·시트 결정을 순수 모듈(proposal.ts)과
// 엔진 결과 매핑(extract-mapping.ts)으로 옮긴다. 익명 경로(Worker)도 같은 함수를 쓰므로 두 경로의 결과가 같아야 한다.
// 기준값은 리팩터 전 registerSource 출력으로 고정했다(fixtures/risk-v0/register-source-proposals.snapshot.json).
import { readdir, readFile } from "node:fs/promises";
import { join, basename } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { ExtractXlsxRowsResult, InspectXlsxData } from "@/lib/risk-v0/office-contract";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import type { SheetProposal } from "@/lib/risk-v0/proposal";
import { bindingForHeaderRows } from "@/lib/risk-v0/sheet-binding";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo, type FakeWorkbook } from "./helpers/risk-ledger-fakes";
import { TWO_TIER_SHEET, twoTierExtract } from "./fixtures/risk-v0/two-tier-extract";

// 합성 사용자·조직 — 실제가 아니다.
const USER_A = "00000000-0000-4000-8000-0000000000aa";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG_A, siteId: SITE_A };
const BASELINE = "./fixtures/risk-v0/register-source-proposals.snapshot.json";

const EMPTY_SHEET: ExtractXlsxRowsResult = { ok: true, sheet: "Sheet1", headers: ["A"], rows: [], warnings: [] };
const SHEETS = () => [sheetInfo(TWO_TIER_SHEET.name, TWO_TIER_SHEET.dims, { merges: TWO_TIER_SHEET.merges, printArea: TWO_TIER_SHEET.printArea }), sheetInfo("Sheet1", "B2:G6")];
const EXTRACTS = (): Record<string, ExtractXlsxRowsResult> => ({ [TWO_TIER_SHEET.name]: twoTierExtract(), Sheet1: EMPTY_SHEET });

async function registered() {
  const { body } = await registerSource();
  return JSON.parse(JSON.stringify({ proposals: body.proposals, sheetDecisions: body.sheetDecisions })) as { proposals: unknown[]; sheetDecisions: unknown[] };
}

/** 합성 서식을 로그인 경로로 접수한다. extractWarnings 가 있으면 가짜 작업자가 시트마다 그 경고를 돌려준다 */
async function registerSource(extractWarnings?: FakeWorkbook["extractWarnings"]) {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG_A, name: "합성 조직 A", owner_id: USER_A }], [{ id: SITE_A, organization_id: ORG_A, name: "합성 사업장 A" }]);
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID });
  const api = (method: string, path: string, body: unknown = {}) => handleLedgerApi(service, USER_A, { method, segments: path.split("/"), query: new URLSearchParams(), body });
  const cycle = await api("POST", "cycles", { ...A, cycleLabel: "2026 정기", assessmentType: "regular" });
  const cycleId = (cycle.body.cycle as { id: string }).id;
  const up = await api("POST", "uploads", { ...A, cycleId, fileName: "합성 서식.xlsx" });
  const { path, upload } = up.body as { path: string; upload: { url: string } };
  mem.put(upload.url, encodeWorkbook({ sheets: SHEETS(), extracts: EXTRACTS(), ...(extractWarnings ? { extractWarnings } : {}) }));
  const reg = await api("POST", "sources", { ...A, cycleId, path, fileName: "합성 서식.xlsx" });
  expect(reg.status).toBe(201);
  const body = reg.body as { sourceFile: { id: string }; proposals: SheetProposal[]; sheetDecisions: unknown };
  return { api, body };
}

const asText = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

describe("조합 공용화 — proposal.ts·extract-mapping.ts", () => {
  it("registerSource 의 proposals·sheetDecisions 는 리팩터 전 기준값과 같다", async () => {
    await expect(asText(await registered())).toMatchFileSnapshot(BASELINE);
  });

  it("proposeFromExtract 결과가 기존 registerSource 픽스처의 proposals·sheetDecisions 와 같다", async () => {
    const { proposeFromExtract, decideSheets } = await import("@/lib/risk-v0/proposal");
    const { toExtractResult } = await import("@/lib/risk-v0/extract-mapping");
    const sheets = SHEETS();
    const proposals = sheets.map((info) => {
      const extract = EXTRACTS()[info.name];
      // 작업자(엔진) 결과 모양 → 계약 모양. 로그인 경로 extract() 와 같은 매핑
      const { data, warnings } = toExtractResult({ data: { sheet: info.name, headers: extract.headers, rows: extract.rows }, warnings: [] });
      return proposeFromExtract(info, data, { warnings });
    });
    const sheetDecisions = decideSheets(sheets.map((s) => s.name), proposals);
    const direct = JSON.parse(JSON.stringify({ proposals, sheetDecisions }));
    expect(direct).toEqual(await registered());
    await expect(asText(direct)).toMatchFileSnapshot(BASELINE);
  });

  it("엔진 결과 매핑은 경고 문구만 꺼내고 시트·머리글·행을 그대로 싣는다", async () => {
    const { toExtractResult } = await import("@/lib/risk-v0/extract-mapping");
    const rows = twoTierExtract().rows;
    const mapped = toExtractResult({ data: { sheet: "합성 작업", headers: ["가", "나"], rows }, warnings: [{ message: "병합 머리행" }, { message: "빈 열" }] });
    expect(mapped.data).toEqual({ ok: true, sheet: "합성 작업", headers: ["가", "나"], rows, warnings: ["병합 머리행", "빈 열"] });
    expect(mapped.warnings).toEqual(["병합 머리행", "빈 열"]);
  });

  it("registerSource 는 작업자 추출 경고를 시트마다 그 시트의 proposal.warnings 로 넘긴다", async () => {
    const { body } = await registerSource({
      [TWO_TIER_SHEET.name]: [{ code: "MERGED_HEADER", message: "합성 경고 가" }, { code: "EMPTY_COLUMN", message: "합성 경고 나" }],
      Sheet1: [{ code: "EMPTY_SHEET", message: "합성 경고 다" }]
    });
    expect(body.proposals.map((p) => [p.sheet, p.warnings])).toEqual([
      [TWO_TIER_SHEET.name, ["합성 경고 가", "합성 경고 나"]],
      ["Sheet1", ["합성 경고 다"]]
    ]);
  });

  it("reads the title from first-row extract headers and keeps unknown cutoffs unknown", async () => {
    const { proposeFromExtract } = await import("@/lib/risk-v0/proposal");
    const data = twoTierExtract();
    data.headers[0] = "(최초) 위험성평가서 (5×5 낮은 등급이 위험)";
    const proposal = proposeFromExtract(SHEETS()[0], data);
    expect(proposal.sourceAssessmentType).toBe("initial");
    expect(proposal.sourceCriteria).toEqual([{ row: 1, text: data.headers[0] }]);
  });

  it("uses the reviewed columns, range and excluded rows for both preview and import", async () => {
    const { api, body } = await registerSource();
    const { binding } = body.proposals[0];
    const request = { ...A, sourceFileId: body.sourceFile.id, ...binding, dataEndRow: 9, excludedRows: [7], sheetDecisions: body.sheetDecisions };
    const preview = await api("POST", "preview", request);
    expect(preview.body.proposal).toMatchObject({ binding: { dataEndRow: 9 }, rows: { adopted: [6, 9], excluded: expect.arrayContaining([{ row: 7, reason: "직접 제외한 행" }]) } });
    const saved = await api("POST", "bindings", request);
    expect(saved.body).toMatchObject({ saved: 2 });
  });

  it("previewSheet 는 사람이 고른 머리행으로 다시 제안하고 추출 경고를 싣는다", async () => {
    const { api, body } = await registerSource({ [TWO_TIER_SHEET.name]: [{ code: "MERGED_HEADER", message: "합성 경고 가" }] });
    const auto = body.proposals.find((p) => p.sheet === TWO_TIER_SHEET.name)!;
    const headerRows = [4];
    expect(auto.binding.headerRows).not.toEqual(headerRows); // 자동 제안(머리행 4·5행)과 다른 선택이어야 시험이 의미가 있다
    const res = await api("POST", "preview", { ...A, sourceFileId: body.sourceFile.id, sheet: TWO_TIER_SHEET.name, headerRows });
    expect(res.status).toBe(200);
    const proposal = (res.body as { proposal: SheetProposal }).proposal;
    const info = SHEETS().find((s) => s.name === TWO_TIER_SHEET.name)!;
    const expected = JSON.parse(JSON.stringify(bindingForHeaderRows(info, twoTierExtract(), headerRows)));
    expect(JSON.parse(JSON.stringify(proposal.binding))).toEqual(expected);
    expect(proposal.binding.headerRows).toEqual(headerRows);
    expect(proposal.binding).not.toEqual(auto.binding);
    expect(proposal.warnings).toEqual(["합성 경고 가"]);
  });
});


// Optional local acceptance fixtures. Only the reading summary is logged.
it.skipIf(!process.env.RISK_TEST_SAMPLES || !process.env.RISK_TEST_OFFICE_MODULE)("reads the three cross-test workbooks using the installed office engine", async () => {
  const directory = process.env.RISK_TEST_SAMPLES!;
  const engine = await import(/* @vite-ignore */ pathToFileURL(process.env.RISK_TEST_OFFICE_MODULE!).href);
  const { proposeFromExtract, decideSheets } = await import("@/lib/risk-v0/proposal");
  const { toExtractResult } = await import("@/lib/risk-v0/extract-mapping");
  const files = (await readdir(directory, { recursive: true })).filter((name) => name.endsWith(".xlsx"));
  expect(files).toHaveLength(3);
  for (const path of files) {
    const bytes = await readFile(join(directory, path));
    const inspected = await engine.inspectXlsx(bytes, { limits: engine.DEFAULT_LIMITS });
    expect(inspected.ok).toBe(true);
    const sheets = (inspected.data as InspectXlsxData).sheets;
    const proposals = await Promise.all(sheets.map(async (sheet) => {
      const result = await engine.extractXlsxRows(bytes, { limits: engine.DEFAULT_LIMITS, sheet: sheet.name, headerRow: 1, maxRows: 10000 });
      expect(result.ok).toBe(true);
      return proposeFromExtract(sheet, toExtractResult(result).data);
    }));
    const decisions = decideSheets(sheets.map((sheet) => sheet.name), proposals);
    const adopted = proposals.find((sheet) => decisions.some((decision) => decision.name === sheet.sheet && decision.status === "adopted"))!;
    const hazard = adopted.binding.columns.find((col) => col.target === "field:hazard")?.col;
    const air = basename(path).startsWith("AIR");
    console.log(JSON.stringify({ file: basename(path), sheet: adopted.sheet, hazard, rows: adopted.rows.adopted,
      criteria: adopted.sourceCriteria, type: adopted.sourceAssessmentType, decisions }));
    expect(hazard).toBe(air ? "C" : "D");
    expect(adopted.rows.adopted).toEqual(Array.from({ length: 14 }, (_, i) => (air ? 8 : 7) + i));
    expect(adopted.sourceAssessmentType).toBe(path.includes("주방") ? "initial" : "regular");
    if (air) expect(adopted.sourceCriteria[0].text).toContain("낮은 등급이 위험");
    else expect(adopted.sourceCriteria.map((item) => item.row)).toEqual([22, 24, 25, 26, 27]);
  }
}, 30000);
