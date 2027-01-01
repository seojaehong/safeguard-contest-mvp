// @vitest-environment node
// delta_21 112항. 실제 xlsx 파일을 만들고, 고치고, 다시 올려 본다.
import { mkdirSync, writeFileSync } from "node:fs";
import type { Worksheet } from "exceljs";
import { expect, it } from "vitest";
import { columns, defaults, fixture, restaurant, workbook, type Row } from "./helpers/delta11";
import { draftCycle, restoreAssessment, sourcedAssessment } from "./helpers/delta13-upload";

const main = "3 위험성평가표", residual = "개선 후 위험성";
type Ledger = ReturnType<typeof fixture>;

/** 평가표 시트의 머리글 줄과 위험 문장마다의 줄 번호. */
async function table(bytes: Buffer) {
  const book = await workbook(bytes), { header, rows } = columns(book), sheet = book.getWorksheet(main)!;
  const at = header.get("위험한 상황과 결과")!, line = new Map<string, number>();
  let headerRow = 0;
  sheet.eachRow(row => {
    if (row.getCell(at).text === "위험한 상황과 결과") headerRow = row.number;
    else if (headerRow && /^\d+$/u.test(row.getCell(1).text)) line.set(row.getCell(at).text, row.number);
  });
  return { book, sheet, header, rows, line, headerRow };
}
/** 사람이 엑셀에서 「개선 후 위험성」 칸만 고쳐 저장한 파일. */
async function written(bytes: Buffer, values: Record<string, string | number | null>) {
  const { book, sheet, header, line } = await table(bytes);
  for (const [hazard, value] of Object.entries(values)) sheet.getCell(line.get(hazard)!, header.get(residual)!).value = value;
  return Buffer.from(await book.xlsx.writeBuffer());
}
const after = (rows: Record<string, string>[]) => Object.fromEntries(rows.map(row => [row["위험한 상황과 결과"], row[residual]]));
const saved = (rows: Row[]) => Object.fromEntries(rows.map(row => [row.fields.hazard, String(row.scale.residualRiskLevel ?? "")]));
/** 다시 올려도 그대로여야 하는 값. */
const kept = (rows: Row[]) => rows.map(({ fields, scale, acceptable }) => [fields.hazard, String(scale.likelihood ?? ""), String(scale.severity ?? ""), String(scale.riskLevel ?? ""),
  acceptable, fields.owner, fields.due, fields.controlMeasure]);

async function scored(f: Ledger, scale: string, items: [hazard: string, scale: Record<string, unknown>, acceptable: string][]) {
  const id = await draftCycle(f, "QA " + scale);
  await f.post("cycle-scale", { cycleId: id, choice: { kind: "builtin", id: scale } }, 200);
  for (const [hazard, values, acceptable] of items) {
    const { assessmentId } = await f.post("assessments", { cycleId: id, scale: values,
      fields: { process: "QA 가공", task: "QA 부품 운반", hazard, controlMeasure: "QA 가림판", owner: defaults.owner, due: defaults.due } });
    const changed = await f.write("assessments/" + assessmentId, { acceptable }, "PATCH");
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
  }
  return id;
}
function evidence(name: string, bytes: Buffer) {
  if (process.env.QA_RESIDUAL_EVIDENCE !== "1") return;
  mkdirSync("evaluation/qa35_logs", { recursive: true });
  writeFileSync("evaluation/qa35_logs/" + name, bytes);
}
const width = (sheet: Worksheet) => Array.from({ length: sheet.columnCount }, (_, i) => sheet.getColumn(i + 1).width ?? 9).reduce((sum, n) => sum + n, 0);

it("delta 21 §112 · 처음 만든 3단계 평가표에는 완료일 바로 오른쪽에 빈 「개선 후 위험성」 칸이 있고 가로 한 쪽에 맞춘다", async () => {
  const f = fixture(), id = await f.make({ ...restaurant, jobs: ["T07285", "T07287"] }), bytes = await f.exportBytes(id);
  evidence("three.xlsx", bytes);
  const { sheet, header, rows, headerRow } = await table(bytes);
  expect(rows).toHaveLength((await f.rows(id)).length);
  expect(header.get(residual)).toBe(header.get("완료일")! + 1);
  expect(sheet.getCell(headerRow - 1, header.get(residual)!).text).toBe("개선 계획");
  expect([...new Set(rows.map(row => row[residual]))], "추천값을 채우지 않는다").toEqual([""]);
  expect(rows.every(row => row["위험성"]), "현재 위험성은 적혀 있다").toBe(true);
  expect(width(sheet)).toBeLessThanOrEqual(170);
  expect(sheet.pageSetup).toMatchObject({ orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 });
});

it("delta 21 §112 · 적은 값은 그 줄에만 나오고, 엑셀에 적어 다시 올리면 개선 후 위험성만 바뀌며, 비워 올리면 비어 있다", async () => {
  const f = fixture(), id = await f.make({ ...restaurant, jobs: ["T07285", "T07287"] }), before = await f.rows(id);
  const [first, second] = before, all = (values: Record<string, string>) => ({ ...Object.fromEntries(before.map(row => [row.fields.hazard, ""])), ...values });
  // 허용 여부·담당·예정일이 줄마다 다르게 하여 뒤바뀜도 잡는다.
  const patch = async (row: Row, body: Record<string, unknown>) => { const result = await f.write("assessments/" + row.id, body, "PATCH"); expect(result.status, JSON.stringify(result.body)).toBe(200); };
  await patch(first, { scale: { residualRiskLevel: "하" } });
  await patch(second, { acceptable: "acceptable", fields: { owner: "QA 다른 담당", due: "2027-02-03" } });
  const source = await f.rows(id), bytes = await f.exportBytes(id);
  expect(new Set(source.map(row => row.acceptable)).size).toBeGreaterThan(1);
  expect(after((await table(bytes)).rows)).toEqual(all({ [first.fields.hazard]: "하" }));

  const filled = await restoreAssessment(f, await draftCycle(f, "QA 적어 올리기"), await written(bytes, { [second.fields.hazard]: "중" }));
  expect(filled.binding.columns.find(column => column.header.endsWith(residual))?.target).toBe("scale:residualRiskLevel");
  expect(saved(filled.rows)).toEqual(all({ [first.fields.hazard]: "하", [second.fields.hazard]: "중" }));
  expect(kept(filled.rows)).toEqual(kept(source));

  const cleared = await restoreAssessment(f, await draftCycle(f, "QA 비워 올리기"), await written(bytes, { [first.fields.hazard]: null }));
  expect(saved(cleared.rows)).toEqual(all({}));
  expect(kept(cleared.rows)).toEqual(kept(source));
});

it.each(["kosha_3x3_v1", "safeclaw_5x5"])("delta 21 §112 · 빈도·강도법(%s)에서도 칸이 있고, 다시 올려도 현재 가능성·중대성은 그대로다", async scale => {
  const f = fixture(), hazards = ["QA 손 끼임", "QA 미끄러짐"];
  const id = await scored(f, scale, [[hazards[0], { likelihood: 3, severity: 2 }, "unacceptable"], [hazards[1], { likelihood: 1, severity: 3 }, "acceptable"]]);
  const source = await f.rows(id), bytes = await f.exportBytes(id), { header, rows, sheet, headerRow } = await table(bytes);
  evidence(scale + ".xlsx", bytes);
  expect(source.map(row => [row.scale.likelihood, row.scale.severity])).toEqual([[3, 2], [1, 3]]);
  expect(header.get(residual)).toBe(header.get("완료일")! + 1);
  expect(sheet.getCell(headerRow - 1, header.get(residual)!).text).toBe("개선 계획");
  expect(after(rows)).toEqual({ [hazards[0]]: "", [hazards[1]]: "" });

  const blank = await restoreAssessment(f, await draftCycle(f, "QA 빈칸"), bytes);
  expect(saved(blank.rows)).toEqual({ [hazards[0]]: "", [hazards[1]]: "" });
  expect(kept(blank.rows)).toEqual(kept(source));
  const filled = await restoreAssessment(f, await draftCycle(f, "QA 점수 적기"), await written(bytes, { [hazards[0]]: 2 }));
  expect(saved(filled.rows)).toEqual({ [hazards[0]]: "2", [hazards[1]]: "" });
  expect(kept(filled.rows)).toEqual(kept(source));
});

// 실제 Excel 에서 너비 8 이면 「개선 후 / 위험성」으로 나뉜다. 9 이상이면 「개선 후 위 / 험성」으로 끊겼다.
it.each([
  { name: "줄이지 않는 표", scale: "three_level_v1", values: { riskLevel: "중" }, extra: {} },
  { name: "줄이는 표", scale: "kras_5x4", values: { likelihood: 3, severity: 3 }, extra: { task: "QA 운반", location: "QA 창고", legalRequirement: "QA 근거", interimMeasure: "QA 통로 막기" } },
])("delta 21 §112 · $name 에서도 새 칸 너비는 8이고 합은 170을 넘지 않는다", async ({ name, scale, values, extra }) => {
  const f = fixture(), id = await draftCycle(f, "QA 너비");
  await f.post("cycle-scale", { cycleId: id, choice: { kind: "builtin", id: scale } }, 200);
  await f.post("assessments", { cycleId: id, scale: values, fields: { process: "QA 가공", hazard: "QA 손 끼임", controlMeasure: "QA 가림판", owner: defaults.owner, due: defaults.due, ...extra } });
  const { sheet, header } = await table(await f.exportBytes(id));
  expect(sheet.getColumn(header.get(residual)!).width).toBe(8);
  expect(sheet.getColumn(header.get("개선대책")!).width === 29, "개선대책 열을 줄였는가").toBe(name === "줄이지 않는 표");
  expect(width(sheet)).toBeLessThanOrEqual(170);
});

// 안내서 서식(36~38쪽)에 이 칸이 없는 방법. 원장은 점검 결과도 riskLevel 자리에 둔다. 화면과 같은 길로 저장해 본다.
it.each([
  { name: "체크리스트 · 부적합", scale: "checklist_v1", lines: [{ riskLevel: "부적합" }] },
  { name: "체크리스트 · 적정", scale: "checklist_v1", lines: [{ riskLevel: "적정" }] },
  { name: "체크리스트 · 빈 줄만", scale: "checklist_v1", lines: [{}] },
  { name: "체크리스트 · 적은 줄과 빈 줄", scale: "checklist_v1", lines: [{ riskLevel: "보완" }, {}] },
  { name: "핵심요인 기술법", scale: "direct_v1", lines: [{}, {}] },
])("delta 21 §112 · $name 엑셀에는 이 칸이 없고, 같은 방법을 골라 다시 올려 받아도 생기지 않는다", async ({ scale, lines }) => {
  const f = fixture(), id = await scored(f, scale, lines.map((line, n) => ["QA 덮개 없음 " + n, line, "unacceptable"]));
  const source = await f.rows(id), bytes = await f.exportBytes(id);
  expect(source.map(row => String(row.scale.riskLevel ?? ""))).toEqual(lines.map(line => "riskLevel" in line ? line.riskLevel : ""));
  const shown = async (file: Buffer) => {
    const { header, rows } = await table(file);
    expect(rows).toHaveLength(lines.length);
    expect(header.has("완료일")).toBe(true);
    return [...header.keys()].filter(name => name.includes("개선 후"));
  };
  expect(await shown(bytes)).toEqual([]);
  // 화면은 열 확인에서 고른 평가 방법을 함께 보낸다.
  const again = await draftCycle(f, "QA 다시 올리기"), up = await sourcedAssessment(f, again, bytes);
  await f.post("bindings", { ...up.binding, columns: up.binding.columns.map(({ col, target }) => ({ col, target })), scaleChoice: { kind: "builtin", id: scale },
    sourceFileId: (up.source.sourceFile as { id: string }).id, sheetDecisions: up.source.sheetDecisions, useCoverType: true });
  expect(kept(await f.rows(again))).toEqual(kept(source));
  expect(await shown(await f.exportBytes(again)), "다시 올린 표").toEqual([]);
});
