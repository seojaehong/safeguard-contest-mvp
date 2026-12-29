import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import type { proposeSheetBinding } from "@/lib/risk-v0/sheet-binding";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo } from "./helpers/risk-ledger-fakes";

// 한 시트에 평가표가 둘 이상 — 값이 다른 칸에 들어가거나 한쪽 표가 말없이 빠지면 저장을 멈춘다. 모두 합성값.
type Cell = string | number | null;
const HEAD = ["작업", "위험요인", "가능성", "중대성", "위험성", "허용 여부", "감소대책"];
const row = (task: string, hazard: string, acceptable = "불가"): Cell[] => [task, hazard, 3, 3, 9, acceptable, "통로를 비운다"];
const A = row("운반", "통로 자재에 걸려 넘어질 위험");
const B = row("절단", "튄 조각에 눈을 다칠 위험");
const MOVED = ["작업", "위험요인", "가능성", "중대성", "위험성", "지난 회차 판정", "허용 여부"];
const MOVED_ROW: Cell[] = ["가공", "드릴에 손가락을 다칠 위험", 3, 3, 9, "허용", "불가"];
const TITLE = ["위험성평가표"];

/** 자료는 2행부터 둔다(1행은 제목) */
function sheet(rows: Cell[][]): ExtractXlsxRowsResult {
  const width = Math.max(...rows.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, i) => String.fromCharCode(65 + i));
  const headers = cols.map((c, i) => String(rows[0][i] ?? c));
  return { ok: true, sheet: "평가표", headers, warnings: [], rows: rows.slice(1).map((r, i) => ({ rowNumber: i + 2, cells: Object.fromEntries(cols.map((c, j) => [headers[j], { cell: `${c}${i + 2}`, raw: r[j] ?? null }])) })).filter((r) => Object.values(r.cells).some((c) => c.raw !== null)) };
}

async function put(rows: Cell[][], change: (b: ReturnType<typeof proposeSheetBinding>) => object = () => ({})) {
  const [user, org, site] = [randomUUID(), randomUUID(), randomUUID()];
  const scope = { organizationId: org, siteId: site };
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: org, name: "합성 조직", owner_id: user }], [{ id: site, organization_id: org, name: "합성 사업장" }]);
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []), scopeReader: ledger.reader, newId: randomUUID });
  const post = async (path: string, body: object) => (await handleLedgerApi(service, user, { method: "POST", segments: [path], query: new URLSearchParams(), body: { ...scope, ...body } })).body;
  const cycleId = ((await post("cycles", { assessmentType: "regular", cycleLabel: "1차" })).cycle as { id: string }).id;
  const extract = sheet(rows);
  const up = (await post("uploads", { cycleId, fileName: "합성.xlsx" })) as { path: string; upload: { url: string } };
  mem.put(up.upload.url, encodeWorkbook({ sheets: [sheetInfo("평가표", `A1:${String.fromCharCode(64 + extract.headers.length)}${rows.length}`)], extracts: { 평가표: extract } }));
  const source = (await post("sources", { cycleId, path: up.path, fileName: "합성.xlsx" })) as { sourceFile: { id: string }; proposals: { binding: ReturnType<typeof proposeSheetBinding> }[] };
  const b = source.proposals[0].binding;
  const saved = await post("bindings", { sourceFileId: source.sourceFile.id, sheet: "평가표", headerRows: b.headerRows, dataStartRow: b.dataStartRow, dataEndRow: b.dataEndRow, columns: b.columns.map(({ col, target }) => ({ col, target })), sheetDecisions: [{ name: "평가표", status: "adopted" }], ...change(b) });
  return { saved, headerRows: b.headerRows, rows: await ledger.store.listAssessments(scope, cycleId) };
}
const stopped = (at: number) => ({ ok: false, code: "TWO_TABLES", message: expect.stringContaining(`${at}행`) });

describe("한 시트에 평가표가 둘 이상이면 저장을 멈춘다", () => {
  it.each<[string, Cell[][], number]>([
    ["빈 행 뒤 열 순서가 다른 표", [[], MOVED, MOVED_ROW], 5],
    ["빈 행 없이 이어진 열 순서가 다른 표", [MOVED, MOVED_ROW], 4],
    ["순번 열이 앞에 더 있는 표", [[], ["순번", ...HEAD], [1, ...B]], 5],
    ["허용 여부 열이 표 밖으로 밀린 표", [[], ["작업", "위험요인", "가능성", "중대성", "위험성", "감소대책", "비고", "허용 여부"], ["가공", "손가락을 다칠 위험", 3, 3, 9, "방호덮개", null, "불가"]], 5],
    ["머리글이 두 줄인 표", [[], ["순번", "작업", "위험요인", "위험성", null, null, "허용 여부"], [null, null, null, "가능성", "중대성", "등급"], [1, "가공", "손가락을 다칠 위험", 3, 3, 9, "불가"]], 5]
  ])("아래에 %s", async (_name, below, at) => {
    const { saved, rows } = await put([TITLE, HEAD, A, ...below]);
    expect(saved).toMatchObject(stopped(at));
    expect(rows).toEqual([]);
  });

  it("아래쪽 표가 머리글로 골라져 위쪽 표가 빠질 때", async () => {
    const { saved, headerRows } = await put([TITLE, HEAD, A, [], [...HEAD, "담당자"], [...B, "반장"]]);
    expect(headerRows).toEqual([5]);
    expect(saved).toMatchObject(stopped(2));
  });

  it("1행에서 시작한 위쪽 표가 빠질 때", async () => {
    const { saved, headerRows } = await put([HEAD, A, [], [...HEAD, "담당자"], [...B, "반장"]]);
    expect(headerRows).toEqual([4]);
    expect(saved).toMatchObject(stopped(1));
  });
});

describe("표가 하나이거나 값이 어긋나지 않으면 전처럼 저장한다", () => {
  it.each<[string, Cell[][], number]>([
    ["열 순서가 같은 머리글이 되풀이됨", [HEAD, B], 3],
    ["되풀이된 머리글의 끝 열이 없음", [HEAD.slice(0, 6), B], 3],
    ["빈 행 뒤 판정 기준표", [[], ["위험성", "등급", "허용 여부", "조치"], ["1~3", "낮음", "허용", "유지"]], 3],
    ["자료 문장에 머리글 낱말이 있음", [["설비 점검 작업", "추락 가능성", 3, 3, 9, "불가", "안전대책 수립"], B], 3],
    ["머리글만 있고 자료가 없는 표", [[], MOVED], 2],
    ["본표 밖 오른쪽 아래에 떨어진 표", [[], [...Array(8).fill(null), ...HEAD], [...Array(8).fill(null), ...B]], 1]
  ])("%s", async (_name, below, saved) => {
    expect((await put([TITLE, HEAD, A, ...below])).saved).toMatchObject({ ok: true, saved });
  });

  it("위쪽 표가 작성 예시", async () => {
    const { saved, headerRows } = await put([["작성 예시"], HEAD, A, [], [...HEAD, "담당자"], [...B, "반장"]]);
    expect(headerRows).toEqual([5]);
    expect(saved).toMatchObject({ ok: true, saved: 1 });
  });

  it("아래쪽 표가 참고용 작성 예", async () => {
    expect((await put([TITLE, HEAD, A, [], ["참고용 작성 예"], MOVED, MOVED_ROW])).saved).toMatchObject({ ok: true });
  });

  it("본표 자료에 「예시」가 있어도 아래 표는 막는다", async () => {
    expect((await put([TITLE, HEAD, row("운반(예시)", "부딪힐 위험"), MOVED, MOVED_ROW])).saved).toMatchObject(stopped(4));
  });

  it("두 줄 머리글 중 아랫줄만 고름", async () => {
    const two = [TITLE, ["작업", "위험요인", "위험성", null, null, "허용 여부", "감소대책"], ["작업", "위험요인", "가능성", "중대성", "등급", "허용 여부", "감소대책"], A];
    expect((await put(two)).saved).toMatchObject({ ok: true, saved: 1 });
  });

  it("아래 표의 행을 사람이 모두 뺌", async () => {
    expect((await put([TITLE, HEAD, A, [], MOVED, MOVED_ROW], () => ({ excludedRows: [5, 6] }))).saved).toMatchObject({ ok: true, saved: 1 });
    expect((await put([TITLE, HEAD, A, [], MOVED, MOVED_ROW], () => ({ dataEndRow: 3 }))).saved).toMatchObject({ ok: true, saved: 1 });
  });
});
