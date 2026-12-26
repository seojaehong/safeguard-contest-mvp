import ExcelJS from "exceljs";
import { expect } from "vitest";
import { toExtractResult } from "@/lib/risk-v0/extract-mapping";
import type { MemoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { InspectXlsxData } from "@/lib/risk-v0/office-contract";
import * as now from "@/lib/risk-v0/sheet-binding";
import { fixture } from "./delta11";
import { walkXlsxEngine } from "./delta11-xlsx-engine";
import { draftCycle } from "./delta13-upload";
import * as main from "./main-sheet-binding";

export const sheetName = "3 위험성평가표", hazardName = "위험한 상황과 결과";
type Cell = string | number | null;
/** merges 는 [첫 열, 첫 줄, 끝 열, 끝 줄]. 줄과 열은 표 안에서 1부터 센다. */
export type Merge = [number, number, number, number];
export type Table = { rows: Cell[][]; merges: Merge[] };
const kept = new Map<string, Uint8Array>();
const files = { get: (url: string) => kept.get(url)!, put: (url: string, bytes: Uint8Array) => { kept.set(url, bytes); } } as unknown as MemoryRiskFileStore;
const engine = walkXlsxEngine();

export const scales: Record<string, Record<string, string | number>> = {
  three_level_v1: { riskLevel: "중" }, checklist_v1: { riskLevel: "부적합" }, kosha_3x3_v1: { likelihood: 2, severity: 3 },
  safeclaw_5x5: { likelihood: 4, severity: 5 }, kras_5x4: { likelihood: 4, severity: 4 }, chem_4x4: { likelihood: 2, severity: 3 }, direct_v1: {},
};
/** 원장에 넣는 위험. 뒤의 세 줄은 열 이름을 닮았다. 위험 칸에 열 이름을 글자 그대로 적은 줄은 delta21-own-format 에서 본다. */
export const risks = [
  { process: "포장", task: "상자 운반", hazard: "상자가 떨어져 발을 다친다", currentControls: "안전화 착용", controlMeasure: "손잡이 부착", owner: "김반장" },
  { process: "공정", task: "작업", hazard: "위험요인", currentControls: "현재 안전조치", controlMeasure: "감소대책", owner: "담당", location: "장소", legalRequirement: "법령 사항", interimMeasure: "잠정조치" },
  { process: "제품 포장 공정", task: "포장 설비 청소", hazard: "위험 상황: 컨베이어에 손이 끼임", currentControls: "현재 조치로 주전원을 잠근 뒤 청소", controlMeasure: "추가 조치로 비상정지 장치 설치", owner: "박반장", location: "포장 작업장", legalRequirement: "산업안전보건법령 안전기준" },
  { process: "공정명", task: "작업내용", hazard: "유해·위험요인", currentControls: "현재 안전보건조치", controlMeasure: "개선대책", owner: "담당자" },
];
export const hazards = risks.map(risk => risk.hazard);

/** 원장에서 받은 우리 엑셀. 척도마다 한 번만 만든다. */
const exported = new Map<string, Promise<Buffer>>();
/** 척도 이름 뒤에 「 짧은 서식」을 붙이면 장소, 법령, 잠정조치를 비워 그 열이 없는 엑셀을 받는다. 처음 만들기로 받는 서식에 가깝다. */
export const lean = " 짧은 서식";
export const ours = (book: string) => {
  const scaleId = book.replace(lean, "");
  if (!exported.has(book)) exported.set(book, (async () => {
    const f = fixture(), cycleId = await draftCycle(f, "QA 원본");
    for (const { location, legalRequirement, interimMeasure, ...fields } of risks as (Record<string, string>)[])
      await f.post("assessments", { cycleId, fields: { ...fields, ...(book.endsWith(lean) ? {} : { ...(location && { location }), ...(legalRequirement && { legalRequirement }), ...(interimMeasure && { interimMeasure }) }), due: "2027-01-10" }, scale: {} });
    await f.post("cycle-scale", { cycleId, choice: { kind: "builtin", id: scaleId } }, 200);
    for (const row of await f.rows(cycleId)) {
      const saved = await f.write("assessments/" + row.id, { scale: scales[scaleId], acceptable: "unacceptable" }, "PATCH");
      expect(saved.status, scaleId + JSON.stringify(saved.body).slice(0, 200)).toBe(200);
    }
    return f.exportBytes(cycleId);
  })());
  return exported.get(book)!;
};
async function open(bytes: Buffer) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as ArrayBuffer);
  return { book, sheet: book.getWorksheet(sheetName)! };
}
/** 받은 엑셀을 머리글 위, 머리글과 자료로 나눈다. */
export async function parts(scaleId: string) {
  const { sheet } = await open(await ours(scaleId));
  const width = sheet.columnCount, height = sheet.rowCount;
  const boxes = (sheet.model.merges as string[]).map(range => range.split(":").map(at => sheet.getCell(at)))
    .map(([a, b]) => [Number(a.col), Number(a.row), Number(b.col), Number(b.row)] as Merge);
  const value = (row: number, col: number): Cell => {
    const cell = sheet.getCell(row, col);
    return cell.isMerged && cell.master !== cell ? null : cell.text === "" ? null : typeof cell.value === "number" ? cell.value : cell.text;
  };
  const all = Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => value(r + 1, c + 1)));
  const top = all.findIndex(row => row.includes(hazardName)) + 1;
  const at = all[top - 1].indexOf(hazardName) + 1;
  expect(boxes, "우리 머리글은 두 줄이다").toContainEqual([at, top, at, top + 1]);
  let last = top + 1;
  while (last < height && all[last].some(cell => cell !== null)) last++;
  const cut = (from: number, to: number): Table => ({ rows: all.slice(from - 1, to),
    merges: boxes.filter(box => box[1] >= from && box[3] <= to).map(([a, b, c, d]) => [a, b - from + 1, c, d - from + 1]) });
  return { info: cut(1, top - 1), table: cut(top, last) };
}
export const leaf = (table: Table) => table.rows[0].map((cell, i) => table.rows[1][i] ?? cell);
export function drop(table: Table, header: string): Table {
  const at = leaf(table).indexOf(header) + 1;
  expect(at, header).toBeGreaterThan(0);
  const rows = table.rows.map(row => [...row]);
  // 묶음의 첫 열을 지우면 묶음 이름은 다음 열로 옮겨 간다. 엑셀에서 열을 지울 때와 같다.
  for (const [a, b, c] of table.merges) if (a === at && c > a) rows[b - 1][a] = rows[b - 1][a - 1];
  return { rows: rows.map(row => row.filter((_, i) => i !== at - 1)),
    merges: table.merges.filter(([a, , c]) => !(a === at && c === at)).map(([a, b, c, d]): Merge => [a > at ? a - 1 : a, b, c >= at ? c - 1 : c, d]).filter(([a, b, c, d]) => a !== c || b !== d) };
}
/** 메모 열을 더한다. span 은 세로로 병합할 줄. */
export function add(table: Table, where: "앞" | "뒤", header: string, span: [number, number]): Table {
  const width = table.rows[0].length, at = where === "앞" ? 1 : width + 1;
  const cell = (r: number): Cell => r === span[0] - 1 ? header : r > span[1] - 1 ? "메모" : null;
  return { rows: table.rows.map((row, r) => where === "앞" ? [cell(r), ...row] : [...row, ...Array<Cell>(width - row.length).fill(null), cell(r)]),
    merges: [...table.merges.map(([a, b, c, d]): Merge => where === "앞" ? [a + 1, b, c + 1, d] : [a, b, c, d]), ...(span[0] < span[1] ? [[at, span[0], at, span[1]] as Merge] : [])] };
}
/** 옛 기본 서식처럼 한 줄 머리글로 만든다. */
export const flat = (table: Table): Table => ({ rows: [leaf(table), ...table.rows.slice(2)], merges: [] });
export const groups = ["현재 위험성", "개선 계획"];
/** 묶음 이름 아래의 열 이름들. */
export const under = (table: Table, group: string) => {
  const at = table.rows[0].indexOf(group) + 1, [from, , to] = table.merges.find(([a, b, c]) => a === at && b === 1 && c > a)!;
  return leaf(table).slice(from - 1, to) as string[];
};
export const blank: Table = { rows: [[]], merges: [] };
export function stack(all: Table[]) {
  const out: Table & { starts: number[] } = { rows: [], merges: [], starts: [] };
  for (const part of all) {
    const base = out.rows.length;
    out.starts.push(base + 1);
    out.rows.push(...part.rows);
    out.merges.push(...part.merges.map(([a, b, c, d]): Merge => [a, base + b, c, base + d]));
  }
  return out;
}
/** 받은 엑셀에서 평가표 시트의 내용만 바꿔 다시 저장한다. */
export async function rewrite(scaleId: string, table: Table, name = sheetName) {
  const { book, sheet } = await open(await ours(scaleId));
  for (const range of [...sheet.model.merges as string[]]) sheet.unMergeCells(range);
  sheet.eachRow({ includeEmpty: true }, row => row.eachCell({ includeEmpty: true }, cell => { cell.value = null; }));
  (sheet as unknown as { dataValidations: { model: object } }).dataValidations.model = {};
  sheet.autoFilter = undefined as never;
  table.rows.forEach((row, r) => row.forEach((value, c) => { sheet.getCell(r + 1, c + 1).value = value; }));
  for (const [a, b, c, d] of table.merges) sheet.mergeCells(b, a, d, c);
  sheet.name = name;
  return Buffer.from(await book.xlsx.writeBuffer());
}
export async function read(bytes: Buffer, name = sheetName) {
  const inputUrl = "http://127.0.0.1/mem/" + crypto.randomUUID();
  files.put(inputUrl, bytes);
  const run = engine.worker(files, []);
  const info = (await run<InspectXlsxData>({ op: "xlsx.inspect", inputUrl })).data.sheets.find(item => item.name === name)!;
  const result = await run({ op: "xlsx.extract", inputUrl, args: { sheet: name, headerRow: 1, maxRows: 10000 } });
  return { info, data: toExtractResult(result as Parameters<typeof toExtractResult>[0]).data };
}

type Code = Pick<typeof main, "proposeSheetBinding" | "classifyRows" | "lastRowOf">;
export type Sheet = Awaited<ReturnType<typeof read>>;
/** 한 판독기가 고른 머리행, 자료 행, 열 연결. */
export function pick(code: Code, { info, data }: Sheet) {
  const binding = code.proposeSheetBinding(info, data);
  const { adopted } = code.classifyRows(data, binding, code.lastRowOf(info, data), info.merges ?? []);
  const text = (target: string) => {
    const col = binding.columns.find(column => column.target === target)?.col;
    return adopted.map(n => Object.values(data.rows.find(row => row.rowNumber === n)!.cells).find(cell => cell.cell === col + String(n))?.raw);
  };
  return { headerRows: binding.headerRows, dataStartRow: binding.dataStartRow, adopted, columns: binding.columns, hazards: text("field:hazard"), measures: text("field:controlMeasure") };
}
export const byNow = (sheet: Sheet) => pick(now as unknown as Code, sheet);
export const byMain = (sheet: Sheet) => pick(main, sheet);

/** 병합을 채운 열 이름. 여러 줄이면 위에서부터 이어 붙인다. */
function names(whole: Table, rows: number[]) {
  const width = Math.max(...whole.rows.map(row => row.length)), at = (row: number, col: number) => {
    const box = whole.merges.find(([a, b, c, d]) => a <= col && c >= col && b <= row && d >= row);
    return box ? whole.rows[box[1] - 1]?.[box[0] - 1] : whole.rows[row - 1]?.[col - 1];
  };
  return Array.from({ length: width }, (_, i) => [...new Set(rows.map(row => String(at(row, i + 1) ?? "")).filter(Boolean))].join(" / "));
}
/** 서로 다른 칸에 연결되는 수. 운영의 열 이름 사전으로 세고, 명세로 연결하지 않기로 한 열(37항, 55항)은 뺀다. */
export const linked = (whole: Table, rows: number[]) => new Set(names(whole, rows).filter(name => name && !/허용\s*조건$|(^|현재 위험성 \/ )(등급\(참고\)|원문\s*위치)$/u.test(name))
  .map(name => main.suggestTarget(name)).filter(target => target !== "unbound" && target !== "clear")).size;
/** 이 줄에 우리 묶음 이름이 둘 다 있다(62항). */
export const named = (whole: Table, row: number) => groups.every(name => whole.rows[row - 1].includes(name));
/**
 * 61, 62항의 기대값. 앞 30행에 위험요인 열 이름이 아래로 병합된 머리글이 없으면 운영 그대로(undefined).
 * 있으면 우리 묶음 이름이 둘 다 있는 여러 줄 머리글이 먼저다. 그런 것이 없거나 여럿이면 연결되는 칸이 가장 많은 것, 같으면 여러 줄 머리글, 그것도 같으면 위쪽이다. 표를 만든 자료만 보고 정한다.
 */
export function specHeader(whole: Table) {
  const covered = (row: number) => whole.merges.some(([, b, , d]) => b < row && d >= row);
  const blocks = whole.rows.slice(0, 30).map((cells, i) => {
    const row = i + 1;
    const box = whole.merges.find(([a, b, c, d]) => b === row && d > b && a === c && main.suggestTarget(String(cells[a - 1] ?? "")) === "field:hazard");
    return Array.from({ length: box ? Math.min(3, box[3] - row + 1) : 1 }, (_, n) => row + n);
  }).filter(([row]) => !covered(row));
  if (blocks.every(rows => rows.length === 1)) return undefined;
  const score = (rows: number[]) => (rows.length > 1 && named(whole, rows[0]) ? 1000 : 0) + linked(whole, rows) * 2 + Number(rows.length > 1);
  return blocks.reduce((best, rows) => score(rows) > score(best) ? rows : best);
}
/** 명세로 정한 차이(37항 허용 조건, 55항 등급(참고)·원문 위치)를 뺀 열 연결. */
export const plain = (columns: { col: string; header: string; target: string }[]) =>
  columns.filter(({ header }) => !/(허용\s*조건|등급\(참고\)|원문\s*위치)$/u.test(header)).map(({ col, target }) => col + " " + target);

/** 작성 예시나 참고표. */
export const guides: Record<string, Table> = {
  "한 줄 참고표": { rows: [["작성 예", hazardName, "감소대책", "담당"], ["예시", "예시 위험", "예시 대책", "예시 담당"]], merges: [] },
  "두 줄 참고표": { rows: [["작성 예", hazardName, "감소대책", "개선 계획", null], [null, null, null, "담당", "예정일"], ["예시", "예시 위험", "예시 대책", "예시 담당", "2027-01-01"]], merges: [[1, 1, 1, 2], [2, 1, 2, 2], [3, 1, 3, 2], [4, 1, 5, 1]] },
  // 솔 18차 1번. 머리글이 둘뿐이고 둘 다 세로로 병합했다.
  "머리글이 둘인 참고표": { rows: [[hazardName, "감소대책"], [null, null], ["예시 위험", "예시 대책"]], merges: [[1, 1, 1, 2], [2, 1, 2, 2]] },
  // 아스트라 18차 1번. 위험과 대책이 아닌 칸만 세로로 병합했다.
  "다른 칸만 병합한 참고표": { rows: [["작성 예", hazardName, "감소대책", "담당", "허용 여부"], [null], [null, "예시 위험", "예시 대책", "예시 담당", "불가"]], merges: [[1, 1, 1, 2]] },
  "세 줄 참고표": { rows: [["작성 예", hazardName, "감소대책", "개선 계획", null], [null, null, null, "담당", "예정일"], [null, null, null, null, null], ["예시", "예시 위험", "예시 대책", "예시 담당", "2027-01-01"]], merges: [[1, 1, 1, 3], [2, 1, 2, 3], [3, 1, 3, 3], [4, 1, 5, 1], [4, 2, 4, 3], [5, 2, 5, 3]] },
  // 솔 19차 1번. 입력값과 판단 근거를 나눠 적어 이어지는 열이 본표보다 많다.
  "열이 많은 참고표": { rows: [["참고용 작성 예"], ["번호", "공정", "작업", hazardName, "현재 안전조치", "발생 가능성", null, null, "중대성", null, "감소대책", "담당", "예정일"], [null, null, null, null, null, "입력값", "참고값", "판단 근거", "입력값", "판단 근거"],
    [1, "예시", "예시", "예시 위험", "예시 조치", 3, 3, "예시 근거", 3, "예시 근거", "예시 대책", "예시 담당", "2027-01-01"]],
    merges: [[1, 1, 13, 1], ...[1, 2, 3, 4, 5, 11, 12, 13].map((col): Merge => [col, 2, col, 3]), [6, 2, 8, 2], [9, 2, 10, 2]] },
  "위험요인이라고 쓴 참고표": { rows: [["작성 예", "위험요인", "감소대책", "담당"], [null], ["예시", "예시 위험", "예시 대책", "예시 담당"]], merges: [[1, 1, 1, 2], [2, 1, 2, 2], [3, 1, 3, 2], [4, 1, 4, 2]] },
};
export type Place = "맨 위" | "머리글 바로 위" | "머리글에 붙여 위" | "아래" | "위와 아래";
export const places: Place[] = ["맨 위", "머리글 바로 위", "머리글에 붙여 위", "아래", "위와 아래"];
export const arrange = (info: Table, table: Table, guide: Table, place: Place) => ({
  "맨 위": { all: [guide, blank, info, table], at: 3 }, "머리글 바로 위": { all: [info, guide, blank, table], at: 3 }, "머리글에 붙여 위": { all: [info, guide, table], at: 2 },
  "아래": { all: [info, table, blank, guide], at: 1 }, "위와 아래": { all: [guide, blank, info, table, blank, guide], at: 3 } })[place];
export async function saved(bytes: Buffer, sheet = sheetName, scaleChoice?: unknown) {
  const f = fixture(), cycleId = await draftCycle(f, "QA 끼운 표");
  const up = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
  f.files.put((up.upload as { url: string }).url, bytes);
  const source = await f.post("sources", { cycleId, fileName: "qa.xlsx", path: up.path });
  const { binding } = (source.proposals as { sheet: string; binding: { headerRows: number[]; columns: { col: string; target: string }[] } }[]).find(item => item.sheet === sheet)!;
  await f.post("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions, ...(scaleChoice ? { scaleChoice } : {}) });
  return { binding, rows: (await f.rows(cycleId)).map(row => [row.fields.process ?? "", row.fields.task ?? "", row.fields.hazard, row.fields.controlMeasure, row.fields.owner ?? ""]) };
}
export const wanted = risks.map(risk => [risk.process, risk.task, risk.hazard, risk.controlMeasure, risk.owner]);

/** 위험 열 이름을 사내 용어로 바꾼 본표. */
export const renamed = (table: Table): Table => ({ ...table, rows: [table.rows[0].map(cell => cell === hazardName ? "위험요인" : cell), ...table.rows.slice(1)] });
export function changed(table: Table): Record<string, Table> {
  return { "그대로": table, "번호 지움": drop(table, "번호"), "완료일 지움": drop(table, "완료일"), "현재 안전조치 지움": drop(table, "현재 안전조치"), "공정 지움": drop(table, "공정"),
    "앞에 메모": add(table, "앞", "사내 메모", [1, 2]), "뒤에 메모": add(table, "뒤", "사내 메모", [1, 2]), "위험요인으로 바꿈": renamed(table), "한 줄 머리글": flat(table) };
}
export const measures = risks.map(risk => risk.controlMeasure);
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
