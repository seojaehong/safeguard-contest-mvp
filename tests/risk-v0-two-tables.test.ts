import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import type { proposeSheetBinding } from "@/lib/risk-v0/sheet-binding";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo } from "./helpers/risk-ledger-fakes";

// 한 시트에 평가표가 둘 이상 — 값이 다른 칸에 들어가거나 한쪽 표가 말없이 빠질 것 같으면 저장하기 전에 묻는다. 모두 합성값.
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
  const request = { sourceFileId: source.sourceFile.id, sheet: "평가표", headerRows: b.headerRows, dataStartRow: b.dataStartRow, dataEndRow: b.dataEndRow, columns: b.columns.map(({ col, target }) => ({ col, target })), sheetDecisions: [{ name: "평가표", status: "adopted" }], ...change(b) };
  const saved = await post("bindings", request);
  const stored = await ledger.store.listAssessments(scope, cycleId);
  if (saved.code !== "TWO_TABLES") return { saved, headerRows: b.headerRows, rows: stored };
  // 물은 파일은 모두 — 묻는 동안 저장된 것이 없고, 확인하면 고른 범위의 행이 그대로 저장된다
  expect(stored).toEqual([]);
  expect(await ledger.store.listBindings(scope, cycleId)).toEqual([]);
  expect((await post("bindings", { ...request, tablesConfirmed: "true" })).code).toBe("TWO_TABLES");
  const { proposal } = (await post("preview", { ...request })) as unknown as { proposal: { rows: { adopted: number[] } } };
  const confirmed = await post("bindings", { ...request, tablesConfirmed: true });
  expect(confirmed).toMatchObject({ ok: true, saved: proposal.rows.adopted.length });
  const kept = await ledger.store.listAssessments(scope, cycleId);
  expect(kept).toHaveLength(proposal.rows.adopted.length);
  return { saved, confirmed, headerRows: b.headerRows, rows: stored, kept };
}
const stopped = (at: number) => ({ ok: false, code: "TWO_TABLES", message: expect.stringContaining(`${at}행`) });

describe("한 시트에 평가표가 둘 이상이면 저장하기 전에 묻는다", () => {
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

  // 솔 마지막 검수(261229)의 재현 입력
  it("쪽마다 같은 세 줄 머리글이 되풀이됨", async () => {
    const head: Cell[][] = [["작업", "위험요인", "현재 위험성", null, null, "허용 여부"], [], [null, null, "가능성", "중대성", "위험성", null]];
    const at = (n: number) => [..."ABF"].map((c) => `${c}${n}:${c}${n + 2}`).concat(`C${n}:E${n + 1}`);
    const rows = [TITLE, ...head, A.slice(0, 6), ...head, B.slice(0, 6)];
    expect((await put(rows, () => ({ headerRows: [4], dataStartRow: 5, dataEndRow: 9, excludedRows: [6, 7, 8], columns: ["field:task", "field:hazard", "scale:likelihood", "scale:severity", "scale:riskLevel", "acceptable"].map((target, i) => ({ col: "ABCDEF"[i], target })) }), [...at(2), ...at(6)])).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it("개선 전·후 묶음의 순서가 바뀐 아래 표", async () => {
    const head = (groups: string[]): Cell[][] => [["작업", "위험요인", groups[0], null, groups[1], null], [null, null, "위험성", "허용 여부", "위험성", "허용 여부"]];
    const at = (n: number) => [`A${n}:A${n + 1}`, `B${n}:B${n + 1}`, `C${n}:D${n}`, `E${n}:F${n}`];
    const rows = [TITLE, ...head(["현재 위험성", "개선 후 위험성"]), ["운반", "넘어질 위험", 9, "불가", 3, "허용"], [], ...head(["개선 후 위험성", "현재 위험성"]), ["가공", "다칠 위험", 3, "허용", 9, "불가"]];
    expect((await put(rows, () => ({ excludedRows: [6, 7] }), [...at(2), ...at(6)])).saved).toMatchObject(stopped(6));
  });

  it("허용 여부에 입력값 설명이 붙은 아래 표", async () => {
    expect((await put([TITLE, HEAD, A, [], [...MOVED.slice(0, 5), "이전 판정", "허용 여부(허용/불가)"], MOVED_ROW])).saved).toMatchObject(stopped(5));
  });

  it("빈 행 없이 붙은 위쪽 표의 판정이 「X (불가)」", async () => {
    const rows = [TITLE, ["작업", "위험요인", "허용 여부"], ["운반", "넘어질 위험", "X (불가)"], ["작업", "위험요인", "허용 여부", "감소대책", "담당자"], ["절단", "다칠 위험", "불가", "보호구", "반장"]];
    expect((await put(rows, () => ({ headerRows: [4], dataStartRow: 5, dataEndRow: 5 }))).saved).toMatchObject(stopped(2));
  });

  it("적용일을 함께 적은 정성 기준표와 「안전대책(현행)」은 막지 않는다", async () => {
    const criteria = [["위험성 판단 기준 (3단계)", null, null, "적용 기준일", "2026-01-01"], ["작업", "위험요인", "위험성", "허용 여부", "조치 원칙"], ["모든 작업", "모든 위험요인", "낮음", "허용", "유지"]];
    expect((await put([...criteria, [], [...HEAD, "담당자"], [...B, "반장"]], () => ({ headerRows: [5], dataStartRow: 6, dataEndRow: 6 }))).saved).toMatchObject({ ok: true, saved: 1 });
    const now = (name: string) => [...HEAD.slice(0, 6), name];
    expect((await put([TITLE, now("현재 안전조치"), A, now("안전대책(현행)"), B], () => ({ excludedRows: [4] }))).saved).toMatchObject({ ok: true, saved: 2 });
  });

  // 아스트라 마지막 검수(261229)의 재현 입력
  it("위험요인을 분류와 문장으로 나눈 두 줄 머리글이 이어짐", async () => {
    const one = ["작업", "분류", "위험한 상황과 결과", "위험성", "허용 여부", "감소대책"];
    const two: Cell[][] = [["작업", "유해·위험요인", null, "위험성", "허용 여부", "감소대책"], [null, "분류", "위험한 상황과 결과", null, null, null]];
    const data = (hazard: string): Cell[] => ["운반", "기계", hazard, "상", "불가", "덮개"];
    const merges = ["A5:A6", "B5:C5", "D5:D6", "E5:E6", "F5:F6"];
    expect((await put([TITLE, one, data("발이 깔릴 위험"), [], ...two, data("손이 베일 위험")], () => ({ excludedRows: [5, 6] }), merges)).saved).toMatchObject({ ok: true, saved: 2 });
    const moved: Cell[][] = [["작업", "유해·위험요인", null, "위험성", "지난 회차 판정", "허용 여부"], two[1]];
    expect((await put([TITLE, one, data("발이 깔릴 위험"), [], ...moved, ["절단", "기계", "손이 베일 위험", "상", "허용", "불가"]], () => ({ excludedRows: [5, 6] }), merges)).saved).toMatchObject(stopped(5));
  });

  it.each<[string, Cell[][]]>([
    ["작성 요령", [["위험성평가표 작성 요령"], ["작업", "위험요인", "위험성", "허용 여부"], ["작업 내용을 적습니다", "예상되는 사고를 적습니다", "상·중·하 선택", "허용 또는 불가"], []]],
    ["빈 양식과 공정 제목", [TITLE, ["작업", "위험요인", "위험성", "허용 여부"], [], [null, "■ 절단 공정"]]],
    ["문자 등급 기준표", [["위험성 결정 기준 및 조치사항"], ["위험요인", "위험성", "허용 여부", "조치사항"], ["모든 위험", "상", "불가", "즉시 개선"], []]]
  ])("위쪽이 %s이면 막지 않는다", async (_name, above) => {
    expect((await put([...above, HEAD, A, B], () => ({ headerRows: [5], dataStartRow: 6, dataEndRow: 7 }))).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it("글 칸의 이름 차이와 모두 뺀 중간 표는 막지 않는다", async () => {
    const named = (name: string) => [name, ...HEAD.slice(1)];
    expect((await put([TITLE, named("공정명"), A, named("공정명(작업명)"), B], () => ({ excludedRows: [4] }))).saved).toMatchObject({ ok: true, saved: 2 });
    expect((await put([TITLE, HEAD, A, [], MOVED, MOVED_ROW, [], B], () => ({ excludedRows: [5, 6] }))).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it("「유해ㆍ위험요인」과 설비명으로 적은 아래 표", async () => {
    const rows = [TITLE, ["설비명", "위험요인", "허용 여부"], ["선반", "말려들 위험", "불가"], [], ["설비명", "유해ㆍ위험요인", "기존 판정", "허용 여부"], ["프레스", "끼일 위험", "허용", "불가"]];
    expect((await put(rows)).saved).toMatchObject(stopped(5));
  });

  // 네온 검수(261229)의 재현 입력
  const SPLIT: Cell[][] = [["작업", "위험한 상황과 결과", null, "가능성", "중대성", "위험성", "허용 여부"], [null, "분류", "내용", null, null, null, null], ["운반", "기계", "발이 깔릴 위험", 3, 3, 9, "불가"]];
  const splitMerges = (n: number) => [`B${n}:C${n}`, ...[..."ADEFG"].map((c) => `${c}${n}:${c}${n + 1}`)];
  it.each<[string, Cell[][]]>([
    ["제목 없는 추정 기준표", [["가능성", "내용", "중대성", "내용"], [3, "자주 발생함", 3, "사망·중상해"], [1, "거의 없음", 1, "경상"], []]],
    ["제목 있는 추정 기준표", [["■ 위험성 추정 기준 (3×3)"], ["가능성", "내용", "중대성", "내용"], [3, "자주 발생함", 3, "사망·중상해"], []]],
    ["제목 없는 판단 기준표", [["위험성", "내용", "허용 여부", "조치사항"], ["상", "중대한 위험", "불가", "즉시 개선"], ["하", "경미한 위험", "허용", "유지"], []]]
  ])("위험요인 열 이름이 「내용」이고 위쪽이 %s이면 막지 않는다", async (_name, above) => {
    expect((await put([...above, ...SPLIT], () => ({ headerRows: [5, 6], dataStartRow: 7, dataEndRow: 7 }), splitMerges(5))).saved).toMatchObject({ ok: true, saved: 1 });
  });

  it.each<[string, Cell[][], string[]]>([
    ["제목 줄에 결재란이 있음", [["작성 예시", null, null, null, "결재", "담당", "승인"], HEAD, A, []], []],
    ["첫 열을 「작성 예시」로 세로 병합함", [TITLE, ["구분", ...HEAD], ["작성 예시", ...A], [null, ...B]], ["A3:A4"]],
    ["머리글 줄에 「작성 예」가 있음", [TITLE, ["작성 예", ...HEAD], [1, ...A], []], []],
    ["제목과 표 사이에 안내 줄이 있음", [["작성 예시"], ["※ 아래처럼 빈 칸을 채워 주세요"], HEAD, A], []],
    ["기준표 제목 줄에 결재란이 있음", [["허용 판정 기준", null, null, null, "결재", "담당", "승인"], ["작업", "위험요인", "위험성", "허용 여부"], ["모든 작업", "모든 위험", "상", "불가"], []], []]
  ])("위쪽 예시·기준표: %s", async (_name, above, merges) => {
    expect((await put([...above, [], [...HEAD, "담당자"], [...B, "반장"]], () => ({ headerRows: [6], dataStartRow: 7, dataEndRow: 7 }), merges)).saved).toMatchObject({ ok: true, saved: 1 });
  });

  it("「발생 가능성·심각도·등급」으로 적은 표", async () => {
    const first = ["작업", "위험요인", "발생 가능성", "심각도", "등급"];
    const second = ["작업", "위험요인", "등급", "발생 가능성", "심각도"];
    expect((await put([TITLE, first, ["운반", "넘어질 위험", 3, 3, "상"], [], second, ["가공", "끼일 위험", "상", 3, 2]])).saved).toMatchObject(stopped(5));
    const { saved } = await put([TITLE, first, ["운반", "넘어질 위험", 3, 3, "상"], [], [...first, "감소대책", "담당자"], ["가공", "끼일 위험", 3, 2, "상", "덮개", "반장"]]);
    expect(saved).toMatchObject(stopped(2));
  });

  // 솔의 좁힌 판 검수(261229) 재현 입력
  it("개선 전·후 묶음 아랫줄에 위험요인이 있는 머리글이 되풀이됨", async () => {
    const head: Cell[][] = [["평가", null, "현재 위험성", null, "개선 후 위험성", null], ["작업", "위험요인", "가능성", "중대성", "가능성", "중대성"]];
    const at = (n: number) => [`A${n}:B${n}`, `C${n}:D${n}`, `E${n}:F${n}`];
    const rows = [TITLE, ...head, ["운반", "넘어질 위험", 3, 4, 1, 4], [], ...head, ["가공", "다칠 위험", 3, 3, 1, 3]];
    expect((await put(rows, () => ({ headerRows: [2, 3], dataStartRow: 4, dataEndRow: 8, excludedRows: [6, 7], columns: ["field:task", "field:hazard", "scale:likelihood", "scale:severity", "scale:residualLikelihood", "scale:residualSeverity"].map((target, i) => ({ col: "ABCDEF"[i], target })) }), [...at(2), ...at(6)])).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it.each<[string, Cell[]]>([
    ["평가표 판정 기준", ["위험성평가표 판정 기준"]],
    ["적용일과 개정번호를 함께 적은 판단 기준", ["위험성 판단 기준", "적용일 2026-01-01", "개정번호 3"]]
  ])("위쪽이 %s이면 막지 않는다", async (_name, title) => {
    const rows = [title, ["작업", "위험요인", "위험성", "허용 여부", "조치사항"], ["고소작업", "추락", "상", "불가", "즉시 개선"], [], [...HEAD, "담당자"], [...B, "반장"]];
    expect((await put(rows, () => ({ headerRows: [5], dataStartRow: 6, dataEndRow: 6 }))).saved).toMatchObject({ ok: true, saved: 1 });
  });

  it("「허용 안 됨」으로 적은 위쪽 표가 빠질 때", async () => {
    const rows = [TITLE, ["작업", "위험요인", "허용 여부", "감소대책"], ["운반", "넘어질 위험", "허용 안 됨", "통로 정리"], [], [...HEAD, "담당자"], [...B, "반장"]];
    expect((await put(rows, () => ({ headerRows: [5], dataStartRow: 6, dataEndRow: 6 }))).saved).toMatchObject(stopped(2));
  });

  it("「허용 여부(현재)」와 「(전회)」의 순서가 바뀐 아래 표", async () => {
    const head = (last: string[]) => ["작업", "위험요인", "위험성", ...last];
    const rows = [TITLE, head(["허용 여부(현재)", "허용 여부(전회)"]), ["운반", "넘어질 위험", 9, "불가", "허용"], [], head(["허용 여부(전회)", "허용 여부(현재)"]), ["가공", "다칠 위험", 9, "허용", "불가"]];
    const columns = ["field:task", "field:hazard", "scale:riskLevel", "acceptable", "unbound"].map((target, i) => ({ col: "ABCDE"[i], target }));
    expect((await put(rows, () => ({ headerRows: [2], dataStartRow: 3, dataEndRow: 6, excludedRows: [5], columns }))).saved).toMatchObject(stopped(5));
  });

  // 아스트라의 좁힌 판 검수(261229) 재현 입력
  const WIDE = ["field:task", "field:hazardCategory", "field:hazard", "scale:likelihood", "scale:severity", "scale:riskLevel", "field:controlMeasure", "scale:residualLikelihood", "scale:residualSeverity", "scale:residualRiskLevel", "acceptable"].map((target, i) => ({ col: "ABCDEFGHIJK"[i], target }));
  const UP: Cell[] = ["작업", "유해·위험요인 파악", null, "현재 위험성", null, null, "감소대책", "개선 후 위험성", null, null, "허용 여부"];
  const DOWN: Cell[] = [null, "분류", "위험요인", "가능성", "중대성", "위험성", null, "가능성", "중대성", "위험성", null];
  const wide = (hazard: string): Cell[] => ["운반", "기계", hazard, 3, 4, 12, "덮개", 1, 4, 4, "불가"];

  it("분류와 개선 전·후가 함께 있는 두 줄 머리글이 되풀이됨", async () => {
    const at = (n: number) => [`A${n}:A${n + 1}`, `B${n}:C${n}`, `D${n}:F${n}`, `G${n}:G${n + 1}`, `H${n}:J${n}`, `K${n}:K${n + 1}`];
    expect((await put([TITLE, UP, DOWN, wide("넘어질 위험"), [], UP, DOWN, wide("다칠 위험")], () => ({ headerRows: [2, 3], dataStartRow: 4, dataEndRow: 8, excludedRows: [6, 7], columns: WIDE }), [...at(2), ...at(6)])).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it("그 머리글이 세 줄이어도 막지 않는다", async () => {
    const at = (n: number) => [`A${n}:A${n + 2}`, `B${n}:C${n + 1}`, `D${n}:F${n + 1}`, `G${n}:G${n + 2}`, `H${n}:J${n + 1}`, `K${n}:K${n + 2}`];
    const rows = [TITLE, UP, [], DOWN, wide("넘어질 위험"), UP, [], DOWN, wide("다칠 위험")];
    expect((await put(rows, () => ({ headerRows: [2, 3, 4], dataStartRow: 5, dataEndRow: 9, excludedRows: [6, 7, 8], columns: WIDE }), [...at(2), ...at(6)])).saved).toMatchObject({ ok: true, saved: 2 });
  });

  it("「공종」으로 시작하는 간이 평가표", async () => {
    const rows = [TITLE, ["공종", "위험요인", "허용 여부", "비고"], ["철근", "찔릴 위험", "불가", null], [], ["공종", "위험요인", "전회 판정", "허용 여부"], ["비계", "떨어질 위험", "허용", "불가"]];
    expect((await put(rows)).saved).toMatchObject(stopped(5));
  });

  // 카본 검수(261229) 재현 입력
  const EXAMPLE_HEAD = ["작업", "위험요인", "위험성", "허용 여부", "감소대책"];
  const EXAMPLE_ROW: Cell[] = ["절단", "회전체에 손이 끼일 위험", "상", "불가", "방호덮개 설치"];
  it.each<[string, Cell[][], string[]]>([
    ["예시 제목 줄에 결재자 이름이 있음", [["위험성평가표", null, null, null, null, "결재", "담당", "승인"], ["■ 작성 예시", null, null, null, null, null, "홍길동", "김부장"], EXAMPLE_HEAD, EXAMPLE_ROW], ["A1:E1", "A2:E2", "F1:F2"]],
    ["번호 칸에 「(예)」를 적음", [TITLE, [], ["번호", ...EXAMPLE_HEAD], ["(예)", ...EXAMPLE_ROW]], []],
    ["작성 방법 제목", [["■ 작성 방법"], [], EXAMPLE_HEAD, EXAMPLE_ROW], ["A1:F1"]],
    ["괄호 붙은 기준표 제목", [["■ 위험성 판정 기준(3×3)"], EXAMPLE_HEAD, ["모든 작업", "모든 위험", "1~3", "허용", "유지"], ["모든 작업", "모든 위험", 9, "불가", "개선"]], ["A1:H1"]]
  ])("위쪽 예시·기준표(카본): %s", async (_name, above, merges) => {
    expect((await put([...above, [], [...HEAD, "담당자"], [...B, "반장"]], () => ({ headerRows: [6], dataStartRow: 7, dataEndRow: 7 }), merges)).saved).toMatchObject({ ok: true, saved: 1 });
  });

  const CAUSE_UP: Cell[] = ["작업", "유해·위험요인", null, null, "위험성", "허용 여부", "감소대책"];
  const CAUSE_DOWN: Cell[] = [null, "분류", "원인", "위험한 상황과 결과", null, null, null];
  const cause = (hazard: string): Cell[] => ["운반", "기계", "통로 자재", hazard, 9, "불가", "정리"];
  const causeAt = (n: number) => [`B${n}:D${n}`, ...[..."AEFG"].map((c) => `${c}${n}:${c}${n + 1}`)];
  it("1행에서 시작하는 분류·원인·결과 머리글이 되풀이됨", async () => {
    const rows = [CAUSE_UP, CAUSE_DOWN, cause("넘어질 위험"), [], CAUSE_UP, CAUSE_DOWN, cause("다칠 위험")];
    expect((await put(rows, () => ({ excludedRows: [5, 6] }), [...causeAt(1), ...causeAt(5)])).saved).toMatchObject({ ok: true, saved: 2 });
    expect((await put(rows, undefined, [...causeAt(1), ...causeAt(5)])).saved).toMatchObject({ ok: true });
  });

  it("세로 병합이 없는 세 줄 머리글이 되풀이됨", async () => {
    const head: Cell[][] = [["작업", "유해·위험요인", null, "현재 위험성", null, null, "허용 여부"], ["", "구분", "내용", "평가 기준", null, null, ""], ["작업명", "분류", "위험한 상황과 결과", "가능성", "중대성", "위험성", "허용 여부"]];
    const at = (n: number) => [`B${n}:C${n}`, `D${n}:F${n}`, `D${n + 1}:F${n + 1}`];
    const data = (hazard: string): Cell[] => ["운반", "기계", hazard, 3, 3, 9, "불가"];
    const rows = [TITLE, ...head, data("손이 끼일 위험"), [], ...head, data("다칠 위험")];
    expect((await put(rows, undefined, [...at(2), ...at(7)])).saved).toMatchObject({ ok: true });
  });

  it("「유해·위험요인 파악」 아래에 위험요인이 있는 두 줄 머리글의 둘째 표", async () => {
    const up: Cell[] = ["유해·위험요인 파악", null, "위험성", "지난 회차 판정", "허용 여부"];
    const merges = ["A5:B5", "C5:C6", "D5:D6", "E5:E6"];
    const rows = [TITLE, EXAMPLE_HEAD, ["운반", "넘어질 위험", 9, "불가", "정리"], [], up, ["작업", "위험요인", null, null, null], ["가공", "다칠 위험", 9, "허용", "불가"]];
    expect((await put(rows, undefined, merges)).saved).toMatchObject({ ok: false, code: "TWO_TABLES" });
  });

  it("「No·장소·안전대책」으로 적은 표", async () => {
    const first = ["No", "장소", "유해·위험요인", "발생 가능성", "심각성", "등급", "허용 여부", "안전대책", "담당자"];
    const second = [...first.slice(0, 6), "지난 회차 판정", "허용 여부", "안전대책"];
    expect((await put([TITLE, first, [1, "운반실", "넘어질 위험", 3, 3, 9, "불가", "정리", "반장"], [], second, [2, "가공실", "다칠 위험", 3, 3, 9, "허용", "불가", "덮개"]])).saved).toMatchObject(stopped(5));
  });

  // 멀쩡한 파일인데 물을 수 있는 모양(솔 검수 261229). 확인하면 저장된다
  const FLAT = ["작업", "분류", "위험요인", "위험성", "허용 여부", "감소대책"];
  const flat = (hazard: string): Cell[] => ["운반", "기계", hazard, 9, "불가", "정리"];
  it("한 줄 머리글 다음 쪽이 「위험한 상황과 결과 / 분류·내용」 두 줄 머리글", async () => {
    const two: Cell[][] = [["작업", "위험한 상황과 결과", null, "위험성", "허용 여부", "감소대책"], [null, "분류", "내용", null, null, null]];
    const merges = ["A5:A6", "B5:C5", "D5:D6", "E5:E6", "F5:F6"];
    expect((await put([TITLE, FLAT, flat("넘어질 위험"), [], ...two, flat("다칠 위험")], () => ({ excludedRows: [5, 6] }), merges)).confirmed).toMatchObject({ ok: true, saved: 2 });
  });
  it("병합한 공정 제목에 「재평가」가 있고 같은 머리글이 되풀이됨", async () => {
    const rows = [TITLE, [], HEAD, A, [], ["■ 2공정 용접 재평가"], HEAD, B];
    expect((await put(rows, () => ({ headerRows: [3], dataStartRow: 4, dataEndRow: 8, excludedRows: [7] }), ["A6:G6"])).confirmed).toMatchObject({ ok: true, saved: 2 });
  });

  it("위쪽 표가 빠지고 아래 표도 어긋나면 한 번에 묻는다", async () => {
    const narrow = ["작업", "위험요인", "위험성", "허용 여부"];
    const { saved, confirmed } = await put([TITLE, narrow, ["운반", "넘어질 위험", 9, "불가"], [], HEAD, A, [], MOVED, MOVED_ROW], () => ({ headerRows: [5], dataStartRow: 6, dataEndRow: 9 }));
    expect(saved).toMatchObject(stopped(2));
    expect(saved).toMatchObject(stopped(8));
    expect(confirmed).toMatchObject({ ok: true });
  });

  it("고른 자료 범위 밖의 표와 구획 제목 행은 막지 않는다", async () => {
    expect((await put([TITLE, HEAD, A, [], MOVED, MOVED_ROW, [], [], B], () => ({ dataStartRow: 9, dataEndRow: 9 }))).saved).toMatchObject({ ok: true, saved: 1 });
    expect((await put([TITLE, HEAD, A, [], MOVED, [null, "■ 2공정"]], () => ({ excludedRows: [5] }), ["B6:G6"])).saved).toMatchObject({ ok: true, saved: 1 });
  });
});
