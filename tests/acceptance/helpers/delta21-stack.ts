import ExcelJS from "exceljs";
import { expect } from "vitest";
import { fixture } from "./delta11";
import { draftCycle } from "./delta13-upload";
import { hazardName, type Merge, scales, sheetName, type Table } from "./delta21-own-book";

const all = { process: "포장", task: "상자 운반", currentControls: "안전화", controlMeasure: "손잡이", owner: "김반장", due: "2027-01-10",
  location: "창고", legalRequirement: "법령 근거", interimMeasure: "통로 막기" };
type Fields = Partial<typeof all>;
const { location, legalRequirement, interimMeasure, ...short } = all, { task, ...onlyProcess } = short, { process, ...onlyTask } = short, { process: _, ...neither } = onlyProcess;
type Kind = { scale: string; fields: Fields; conditional?: boolean };
const three = "three_level_v1", check = "checklist_v1";
/** 열이 달라지는 자리를 고루 넣은 우리 평가표 23종. 앞은 척도 일곱 가지의 짧은 서식과 모든 열. */
export const kinds: Record<string, Kind> = {
  ...Object.fromEntries(Object.keys(scales).flatMap(scale => [[scale + " 짧은 서식", { scale, fields: short }], [scale + " 모든 열", { scale, fields: all }]])),
  "3단계 공정만": { scale: three, fields: onlyProcess }, "3단계 작업만": { scale: three, fields: onlyTask }, "3단계 공정·작업 없음": { scale: three, fields: neither },
  "3단계 장소": { scale: three, fields: { ...short, location } }, "3단계 법령": { scale: three, fields: { ...short, legalRequirement } }, "3단계 잠정조치": { scale: three, fields: { ...short, interimMeasure } },
  "3단계 허용 조건": { scale: three, fields: short, conditional: true }, "체크리스트 장소": { scale: check, fields: { ...short, location } }, "체크리스트 공정만": { scale: check, fields: onlyProcess },
};
void task; void process; void _;

export type Book = { bytes: Buffer; info: Table; table: Table; scale: string };
/** 위험 두 줄을 적고 받은 우리 엑셀을 머리글 위와 표로 나눈다. */
export async function issue({ scale, fields, conditional }: Kind, mark: string, hazards = ["발을 다친다", "허리를 다친다"]): Promise<Book> {
  const f = fixture(), cycleId = await draftCycle(f, "QA 원본");
  await f.post("cycle-scale", { cycleId, choice: { kind: "builtin", id: scale } }, 200);
  const residual = scale === check || scale === "direct_v1" ? {} : { residualRiskLevel: scale === three ? "하" : 2 };
  for (const hazard of hazards) {
    const { assessmentId } = await f.post("assessments", { cycleId, fields: { ...fields, hazard: mark + hazard }, scale: { ...scales[scale], ...residual } });
    const saved = await f.write("assessments/" + assessmentId, conditional ? { acceptable: "conditional", fields: { acceptanceCondition: "분기 점검" } } : { acceptable: "unacceptable" }, "PATCH");
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  }
  const bytes = await f.exportBytes(cycleId), book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = book.getWorksheet(sheetName)!;
  const boxes = (sheet.model.merges as string[]).map(range => range.split(":").map(at => sheet.getCell(at))).map(([a, b]) => [Number(a.col), Number(a.row), Number(b.col), Number(b.row)] as Merge);
  const rows = Array.from({ length: sheet.rowCount }, (_, r) => Array.from({ length: sheet.columnCount }, (_, c) => {
    const cell = sheet.getCell(r + 1, c + 1);
    return cell.isMerged && cell.master !== cell || cell.text === "" ? null : typeof cell.value === "number" ? cell.value : cell.text;
  }));
  const top = rows.findIndex(row => row.includes(hazardName)) + 1;
  const cut = (from: number, to: number): Table => ({ rows: rows.slice(from - 1, to), merges: boxes.filter(box => box[1] >= from && box[3] <= to).map(([a, b, c, d]) => [a, b - from + 1, c, d - from + 1]) });
  return { bytes, info: cut(1, top - 1), table: cut(top, sheet.rowCount), scale };
}
/** 엑셀의 평가표 시트 내용만 바꾼다. */
export async function put(bytes: Buffer, table: Table) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as unknown as ArrayBuffer);
  const sheet = book.getWorksheet(sheetName)!;
  for (const range of [...sheet.model.merges as string[]]) sheet.unMergeCells(range);
  sheet.eachRow({ includeEmpty: true }, row => row.eachCell({ includeEmpty: true }, cell => { cell.value = null; }));
  (sheet as unknown as { dataValidations: { model: object } }).dataValidations.model = {};
  sheet.autoFilter = undefined as never;
  table.rows.forEach((row, r) => row.forEach((value, c) => { sheet.getCell(r + 1, c + 1).value = value; }));
  for (const [a, b, c, d] of table.merges) sheet.mergeCells(b, a, d, c);
  return Buffer.from(await book.xlsx.writeBuffer());
}
export async function outside(table: Table, name = "공정평가표") {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet(name);
  table.rows.forEach((row, r) => { sheet.getRow(r + 1).values = row; });
  for (const [a, b, c, d] of table.merges) sheet.mergeCells(b, a, d, c);
  return Buffer.from(await book.xlsx.writeBuffer());
}
/** 화면처럼 제안된 연결 그대로 저장한다. rows 는 저장된 값 전부다. */
export async function send(bytes: Buffer, scale: string | null, sheet = sheetName) {
  const f = fixture(), cycleId = await draftCycle(f, "QA 올리기"), up = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
  f.files.put((up.upload as { url: string }).url, bytes);
  const source = await f.post("sources", { cycleId, fileName: "qa.xlsx", path: up.path });
  const { binding } = (source.proposals as { sheet: string; binding: { headerRows: number[]; columns: { col: string; target: string }[] } }[]).find(item => item.sheet === sheet)!;
  const result = await f.write("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })), sheetDecisions: source.sheetDecisions,
    sourceFileId: (source.sourceFile as { id: string }).id, scaleChoice: scale ? { kind: "builtin", id: scale } : { kind: "none" } });
  const filled = (value: object) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== "" && v !== undefined).sort(([a], [b]) => a < b ? -1 : 1));
  const rows = (await f.rows(cycleId)).map(row => ({ fields: filled(row.fields) as Record<string, string>, scale: filled(row.scale), acceptable: row.acceptable }));
  return { status: result.status, message: String(result.body.message ?? ""), rows, bindings: f.db.tables.bindings.length };
}
export type Sent = Awaited<ReturnType<typeof send>>;
/** 되풀이된 머리글은 위험 줄로 함께 저장된다(113항, 드랍 뒤). 자료 줄만 본다. */
export const data = (sent: Sent) => sent.rows.filter(row => row.fields.hazard !== hazardName);
