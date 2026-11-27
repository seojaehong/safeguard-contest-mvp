// 조각 2 — 조합 공용화(동작 불변). 로그인 경로 registerSource 의 시트 제안·시트 결정을 순수 모듈(proposal.ts)과
// 엔진 결과 매핑(extract-mapping.ts)으로 옮긴다. 익명 경로(Worker)도 같은 함수를 쓰므로 두 경로의 결과가 같아야 한다.
// 기준값은 리팩터 전 registerSource 출력으로 고정했다(fixtures/risk-v0/register-source-proposals.snapshot.json).
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo } from "./helpers/risk-ledger-fakes";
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
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG_A, name: "합성 조직 A", owner_id: USER_A }], [{ id: SITE_A, organization_id: ORG_A, name: "합성 사업장 A" }]);
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID });
  const api = (method: string, path: string, body: unknown = {}) => handleLedgerApi(service, USER_A, { method, segments: path.split("/"), query: new URLSearchParams(), body });
  const cycle = await api("POST", "cycles", { ...A, cycleLabel: "2026 정기", assessmentType: "regular" });
  const cycleId = (cycle.body.cycle as { id: string }).id;
  const up = await api("POST", "uploads", { ...A, cycleId, fileName: "합성 서식.xlsx" });
  const { path, upload } = up.body as { path: string; upload: { url: string } };
  mem.put(upload.url, encodeWorkbook({ sheets: SHEETS(), extracts: EXTRACTS() }));
  const reg = await api("POST", "sources", { ...A, cycleId, path, fileName: "합성 서식.xlsx" });
  expect(reg.status).toBe(201);
  const body = reg.body as { proposals: unknown; sheetDecisions: unknown };
  return JSON.parse(JSON.stringify({ proposals: body.proposals, sheetDecisions: body.sheetDecisions })) as { proposals: unknown[]; sheetDecisions: unknown[] };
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
});
