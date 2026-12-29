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
function sheet(rows: Cell[][], merges: string[] = []): ExtractXlsxRowsResult {
  const width = Math.max(...rows.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, i) => String.fromCharCode(65 + i));
  const headers = cols.map((c, i) => String(rows[0][i] ?? c));
  // 병합이 이어진 칸은 엔진처럼 첫 칸 값과 mergedFrom 을 준다
  const from = new Map<string, string>();
  for (const merge of merges) {
    const [a, b] = merge.split(":");
    for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) for (let n = Number(a.slice(1)); n <= Number(b.slice(1)); n++) if (String.fromCharCode(c) + n !== a) from.set(String.fromCharCode(c) + n, a);
  }
  const rawAt = (address: string) => rows[Number(address.slice(1)) - 1]?.[address.charCodeAt(0) - 65] ?? null;
  return { ok: true, sheet: "평가표", headers, warnings: [], rows: rows.slice(1).map((r, i) => ({ rowNumber: i + 2, cells: Object.fromEntries(cols.map((c, j) => [headers[j], from.has(`${c}${i + 2}`) ? { cell: `${c}${i + 2}`, raw: rawAt(from.get(`${c}${i + 2}`)!), mergedFrom: from.get(`${c}${i + 2}`) } : { cell: `${c}${i + 2}`, raw: r[j] ?? null }])) })).filter((r) => Object.values(r.cells).some((c) => c.raw !== null)) };
}

async function put(rows: Cell[][], change: (b: ReturnType<typeof proposeSheetBinding>) => object = () => ({}), merges: string[] = []) {
  const [user, org, site] = [randomUUID(), randomUUID(), randomUUID()];
  const scope = { organizationId: org, siteId: site };
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: org, name: "합성 조직", owner_id: user }], [{ id: site, organization_id: org, name: "합성 사업장" }]);
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []), scopeReader: ledger.reader, newId: randomUUID });
  const post = async (path: string, body: object) => (await handleLedgerApi(service, user, { method: "POST", segments: [path], query: new URLSearchParams(), body: { ...scope, ...body } })).body;
  const cycleId = ((await post("cycles", { assessmentType: "regular", cycleLabel: "1차" })).cycle as { id: string }).id;
  const extract = sheet(rows, merges);
  const up = (await post("uploads", { cycleId, fileName: "합성.xlsx" })) as { path: string; upload: { url: string } };
  mem.put(up.upload.url, encodeWorkbook({ sheets: [sheetInfo("평가표", `A1:${String.fromCharCode(64 + extract.headers.length)}${rows.length}`, { merges })], extracts: { 평가표: extract } }));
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

// 솔 검수(261229)의 재현 입력
describe("두 줄 머리글과 병합", () => {
  const HEAD2 = ["작업", "위험요인", "현재 위험성", null, null, "허용 여부", "감소대책"];
  const SUB2 = [null, null, "가능성", "중대성", "위험성", null, null];
  const top = (n: number) => [`A${n}:A${n + 1}`, `B${n}:B${n + 1}`, `C${n}:E${n}`, `F${n}:F${n + 1}`, `G${n}:G${n + 1}`];

  it("위험요인은 윗줄, 허용 여부는 아랫줄에 있는 아래 표", async () => {
    const below = [["작업", "위험요인", "평가 결과", null, null, null, null], [null, null, "가능성", "중대성", "위험성", "지난 회차 판정", "허용 여부"], MOVED_ROW];
    expect((await put([TITLE, HEAD, A, [], ...below], undefined, ["A5:A6", "B5:B6", "C5:G5"])).saved).toMatchObject(stopped(5));
  });

  it("위쪽 두 줄 머리글 표가 빠질 때", async () => {
    const { saved, headerRows } = await put([TITLE, HEAD2, SUB2, A, [], [...HEAD, "담당자"], [...B, "반장"]], () => ({ headerRows: [6], dataStartRow: 7, dataEndRow: 7 }), top(2));
    expect(headerRows.length).toBeGreaterThan(0);
    expect(saved).toMatchObject(stopped(2));
  });

  it("「허용성」과 「위험성 확인 결과」로 적은 아래 표", async () => {
    expect((await put([TITLE, HEAD, A, [], ["작업", "위험요인", "담당자", "위험성 확인 결과", "비고", "지난 회차 판정", "허용성"], MOVED_ROW])).saved).toMatchObject(stopped(5));
  });

  it("위험요인을 병합한 아래 표의 첫 행만 뺌", async () => {
    const saved = (await put([TITLE, HEAD, A, MOVED, [], MOVED_ROW, ["가공", null, 3, 3, 9, "허용", "불가"]], () => ({ excludedRows: [6] }), ["B6:B7"])).saved;
    expect(saved).toMatchObject(stopped(4));
  });

  it("「샘플 채취」 공정의 아래 표", async () => {
    expect((await put([TITLE, HEAD, A, [], ["품질 검사 샘플 채취 공정 위험성평가표"], MOVED, MOVED_ROW])).saved).toMatchObject(stopped(6));
  });

  it("본표 위의 허용 기준표는 막지 않는다", async () => {
    const criteria = [["허용 판정 기준"], ["작업", "위험요인", "위험성", "허용 여부", "조치 원칙"], ["모든 작업", "모든 위험", "1~3", "허용", "유지"], ["모든 작업", "모든 위험", "4~9", "불가", "개선"]];
    const { saved, headerRows } = await put([...criteria, [], [...HEAD, "담당자"], [...B, "반장"]], () => ({ headerRows: [6], dataStartRow: 7, dataEndRow: 7 }), ["A1:H1"]);
    expect(headerRows.length).toBeGreaterThan(0);
    expect(saved).toMatchObject({ ok: true, saved: 1 });
  });

  it("세 줄 머리글의 작성 안내 줄은 막지 않는다", async () => {
    const guide = ["", "작업 중 어떤 사고가 날 수 있나", "점수를 적습니다", null, null, "허용할 수 있는지 고릅니다", ""];
    expect((await put([TITLE, HEAD2, guide, HEAD, A, B], () => ({ headerRows: [4], dataStartRow: 5, dataEndRow: 6 }), ["C2:E2"])).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it("두 줄 머리글이 되풀이되고 아랫줄만 고름", async () => {
    const rows = [TITLE, HEAD2, SUB2, A, [], HEAD2, SUB2, B];
    expect((await put(rows, () => ({ headerRows: [3], dataStartRow: 4, dataEndRow: 8, excludedRows: [6, 7] , columns: HEAD.map((_, i) => ({ col: "ABCDEFG"[i], target: ["field:task", "field:hazard", "scale:likelihood", "scale:severity", "scale:riskLevel", "acceptable", "field:controlMeasure"][i] })) }), [...top(2), ...top(6)])).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it("첫 쪽은 한 줄, 다음 쪽은 같은 순서의 두 줄 머리글", async () => {
    expect((await put([TITLE, HEAD, A, [], HEAD2, SUB2, B], undefined, top(5))).saved).toMatchObject({ ok: true });
  });

  // 아스트라 검수(261229)의 재현 입력
  it("병합한 「판정」 아래에서 순서가 바뀐 아래 표", async () => {
    const head = (last: string[]): Cell[][] => [["작업", "위험요인", "가능성", "중대성", "위험성", "판정", null], [null, null, null, null, null, ...last]];
    const at = (n: number) => [..."ABCDE"].map((c) => `${c}${n}:${c}${n + 1}`).concat(`F${n}:G${n}`);
    const rows = [TITLE, ...head(["허용 여부", "지난 회차 판정"]), ["운반", "넘어질 위험", 3, 3, 9, "불가", "허용"], [], ...head(["지난 회차 판정", "허용 여부"]), MOVED_ROW];
    expect((await put(rows, () => ({ excludedRows: [6, 7] }), [...at(2), ...at(6)])).saved).toMatchObject(stopped(6));
  });

  it.each<[string, Cell[], Cell[], Cell[]]>([
    ["괄호 속 회차만 다른 표", ["작업", "위험요인", "위험성", "허용 여부", "허용 여부(전회)"], ["작업", "위험요인", "위험성", "허용 여부(전회)", "허용 여부"], ["가공", "손가락을 다칠 위험", 9, "허용", "불가"]],
    ["번호와 허용 여부만 있는 간소화된 표", ["번호", "위험요인", "허용 여부", "조치사항"], ["번호", "위험요인", "지난 회차 판정", "허용 여부"], [2, "감전 위험", "허용", "불가"]],
    ["위험요인 이름에 괄호가 붙은 표", HEAD, ["작업", "유해·위험요인(상세)", ...MOVED.slice(2)], MOVED_ROW],
    ["대책에 「작성 예정」이 적힌 표", HEAD, [...MOVED, "감소대책"], [...MOVED_ROW, "작업계획서 작성 예정"]]
  ])("아래에 %s", async (_name, first, second, data) => {
    const sample: Cell[] = first.map((name) => (name === "위험요인" ? "넘어질 위험" : /여부/u.test(name as string) ? "불가" : /성$/u.test(name as string) ? 3 : "합성"));
    expect((await put([TITLE, first, sample, [], second, data])).saved).toMatchObject(stopped(5));
  });

  it.each<[string, Cell[], Cell[], object]>([
    ["대책 이름만 다름", HEAD, [...HEAD.slice(0, 6), "대책 내용"], {}],
    ["떨어진 결재란 이름만 다름", [...HEAD, null, "담당", "검토", "승인"], [...HEAD, null, "작성", "검토", "승인"], {}],
    ["사람이 세부작업으로 연결한 열의 이름만 다름", ["공정", "세부작업", ...HEAD.slice(1)], ["공정", "세부작업명", ...HEAD.slice(1)], { detail: true }]
  ])("되풀이된 머리글: %s", async (_name, first, second, option) => {
    const data = (hazard: string): Cell[] => first.map((name) => (name === "위험요인" ? hazard : name === "허용 여부" ? "불가" : /성$/u.test(String(name)) ? 3 : name === null ? null : "합성"));
    const change = (b: ReturnType<typeof proposeSheetBinding>) => ({ excludedRows: [4], ...("detail" in option ? { columns: b.columns.map(({ col, target }) => ({ col, target: col === "B" ? "field:taskDetail" : target })) } : {}) });
    expect((await put([TITLE, first, data("넘어질 위험"), second, data("다칠 위험")], change)).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it("위험요인 아래에 「구분·내용」이 있는 세 줄 머리글은 막지 않는다", async () => {
    const rows = [TITLE, ["작업", "유해·위험요인", null, "현재 위험성", null, null, "허용 여부"], ["", "구분", "내용", "평가 기준", null, null, ""], ["작업명", "분류", "위험한 상황과 결과", "가능성", "중대성", "위험성", "허용 여부"], ["운반", "기계", "손이 끼일 위험", 3, 3, 9, "불가"]];
    expect((await put(rows, () => ({ headerRows: [4], dataStartRow: 5, dataEndRow: 5 }), ["B2:C2", "D2:F2", "D3:F3"])).saved).toMatchObject({ ok: true, saved: 1 });
  });

  it("고른 자료 범위 밖의 표와 구획 제목 행은 막지 않는다", async () => {
    expect((await put([TITLE, HEAD, A, [], MOVED, MOVED_ROW, [], [], B], () => ({ dataStartRow: 9, dataEndRow: 9 }))).saved).toMatchObject({ ok: true, saved: 1 });
    expect((await put([TITLE, HEAD, A, [], MOVED, [null, "■ 2공정"]], () => ({ excludedRows: [5] }), ["B6:G6"])).saved).toMatchObject({ ok: true, saved: 1 });
  });
});
