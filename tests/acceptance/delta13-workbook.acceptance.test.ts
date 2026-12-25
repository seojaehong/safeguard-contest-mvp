import { expect, it } from "vitest";
import type { Cell, Worksheet } from "exceljs";
import { cover, defaults, fixture, workbook } from "./helpers/delta11";
import { draftCycle, restoreAssessment } from "./helpers/delta13-upload";

const condition = "가림판을 닫은 상태에서만 작업한다.";
const assessmentName = "3 위험성평가표";
type Ledger = ReturnType<typeof fixture>;

async function row(f: Ledger, cycleId: string, hazard: string, scale: Record<string, string>, withCondition = false) {
  const added = await f.post("assessments", { cycleId, scale,
    fields: { process: "QA 가공", task: "QA 부품 운반", hazard, controlMeasure: "QA 가림판",
      owner: defaults.owner, due: defaults.due, ...(withCondition ? { acceptanceCondition: condition } : {}) } });
  const updated = await f.write("assessments/" + added.assessmentId,
    { acceptable: withCondition ? "conditional" : "acceptable" }, "PATCH");
  expect(updated.status, JSON.stringify(updated.body)).toBe(200);
}

function findCell(sheet: Worksheet, match: (cell: Cell) => boolean): Cell {
  for (let n = 1; n <= sheet.rowCount; n++) {
    const row = sheet.getRow(n);
    for (let c = 1; c <= row.cellCount; c++) if (match(row.getCell(c))) return row.getCell(c);
  }
  throw Error("엑셀에서 검사할 셀을 찾지 못했습니다: " + sheet.name);
}

function main(book: Awaited<ReturnType<typeof workbook>>) {
  const sheet = book.getWorksheet(assessmentName);
  if (!sheet) throw Error("위험성평가표 시트가 없습니다.");
  return sheet;
}

it("§4 · 받은 엑셀에 조건 문장이 있고, 다시 올려 허용 조건 열을 직접 고르면 원장에 복원된다(delta_21 37항)", async () => {
  const f = fixture();
  const from = await draftCycle(f, "QA 조건 내보내기");
  const to = await draftCycle(f, "QA 조건 다시 올리기");
  await row(f, from, "QA 손 끼임", { riskLevel: "중" }, true);
  const bytes = await f.exportBytes(from);
  const sheet = main(await workbook(bytes));
  const label = findCell(sheet, cell => cell.text === "허용 조건");
  const hazard = findCell(sheet, cell => cell.text === "QA 손 끼임");
  expect(sheet.getCell(hazard.row, label.col).value).toBe(condition);
  const auto = await restoreAssessment(f, await draftCycle(f, "QA 고르지 않음"), bytes);
  expect.soft(auto.binding.columns.find(column => column.header === "허용 조건")?.target).toBe("unbound");
  expect(auto.rows.map(item => [item.acceptable, item.fields.acceptanceCondition ?? ""])).toEqual([["conditional", ""]]);
  const imported = await restoreAssessment(f, to, bytes, true);
  expect(imported.rows).toMatchObject([{ acceptable: "conditional", fields: { hazard: "QA 손 끼임", acceptanceCondition: condition } }]);
});

it("§4 정상 · 조건이 없는 허용 행은 다시 올려도 조건이 생기지 않는다", async () => {
  const f = fixture();
  const from = await draftCycle(f, "QA 일반 허용 내보내기");
  const to = await draftCycle(f, "QA 일반 허용 다시 올리기");
  await row(f, from, "QA 충돌", { riskLevel: "하" });
  const { rows } = await restoreAssessment(f, to, await f.exportBytes(from));
  expect(rows.map(item => [item.fields.hazard, item.acceptable, item.fields.acceptanceCondition ?? ""]))
    .toEqual([["QA 충돌", "acceptable", ""]]);
});

const scores = [
  ["결함 · QA 숫자", ["3", "2", "6"], [3, 2, 6]],
  ["정상 · QA 문자", ["상", "03", "1~3"], ["상", "03", "1~3"]],
] as const;
const axisLabels = ["가능성(빈도)", "중대성(강도)", "위험성 수준"];

it.each(scores)("§5 %s · 숫자·문자의 XLSX 셀 타입과 다시 올린 원값을 대조한다", async (hazard, [likelihood, severity, riskLevel], expected) => {
  const f = fixture();
  const from = await draftCycle(f, "QA 점수 원본");
  const to = await draftCycle(f, "QA 점수 복원");
  await row(f, from, hazard, { likelihood, severity, riskLevel });
  const bytes = await f.exportBytes(from);
  const sheet = main(await workbook(bytes));
  const risk = findCell(sheet, cell => cell.text === hazard);
  const values = axisLabels.map(label => sheet.getCell(risk.row, findCell(sheet, cell => label === cell.text).col).value);
  expect.soft(values).toEqual(expected);
  const { rows } = await restoreAssessment(f, to, bytes);
  expect(rows.map(({ fields, scale }) => [fields.hazard, scale.likelihood, scale.severity, scale.riskLevel]))
    .toEqual([[hazard, ...expected]]);
});

it("§5 결함 · 위험 합계를 위험성평가표 머리말에만 넣고 다시 올려도 위험은 세 줄이다", async () => {
  const f = fixture();
  const from = await draftCycle(f, "QA 합계 내보내기");
  const to = await draftCycle(f, "QA 합계 다시 올리기");
  const grades = ["상", "중", "하"];
  await f.post("cycle-scale", { cycleId: from, choice: { kind: "builtin", id: "three_level_v1" } }, 200);
  for (const grade of grades) await row(f, from, "QA 위험 " + grade, { riskLevel: grade });
  const bytes = await f.exportBytes(from);
  const book = await workbook(bytes);
  const summary = "전체 3건 · 상 1 · 중 1 · 하 1";
  expect(cover(book, "위험 수").text).toBe(summary);
  const sheet = main(book);
  const heading = findCell(sheet, cell => cell.text === "위험한 상황과 결과");
  const above: string[] = [], below: string[] = [];
  sheet.eachRow(row => row.eachCell(cell => (row.number < Number(heading.row) ? above : below).push(cell.text)));
  const displaysSummary = (value: string) => value === summary || value === "위험 수: " + summary;
  expect.soft(above.some(displaysSummary), "표 머리말").toBe(true);
  expect.soft(below.some(displaysSummary), "자료와 표 아래").toBe(false);
  const { rows } = await restoreAssessment(f, to, bytes);
  expect(rows.map(item => item.fields.hazard)).toEqual(grades.map(grade => "QA 위험 " + grade));
});

it("§5 결함 · 결재 네 칸에 빈 서명 줄과 날짜 줄을 두고 표지 값을 다시 읽는다", async () => {
  const f = fixture();
  const from = await draftCycle(f, "QA 결재 내보내기");
  const to = await draftCycle(f, "QA 결재 다시 올리기");
  await f.record(from, { conductedFrom: "2026-12-17", personInCharge: "QA 평가 담당자" });
  await row(f, from, "QA 결재 시험 위험", { riskLevel: "중" });
  const bytes = await f.exportBytes(from);
  const book = await workbook(bytes);
  const front = book.worksheets[0];
  const roles = ["작성 담당자", "검토자", "근로자대표", "승인자"];
  const cells = roles.map(role => findCell(front, cell => cell.text === role));
  expect(cells.map(cell => cell.col)).toEqual([1, 2, 3, 4]);
  expect(new Set(cells.map(cell => cell.row)).size).toBe(1);
  for (const cell of cells) {
    const signature = front.getCell(Number(cell.row) + 1, cell.col);
    const date = front.getCell(Number(cell.row) + 2, cell.col);
    expect.soft(signature.text, cell.text + " 서명").toBe("");
    expect.soft(Boolean(signature.border?.bottom?.style), cell.text + " 서명 칸").toBe(true);
    expect.soft(date.text, cell.text + " 날짜").toMatch(/^(?:|날짜\s*[:：]?)$/u);
    expect.soft(Boolean(date.border?.bottom?.style), cell.text + " 날짜 칸").toBe(true);
  }
  expect(cover(book, "평가 담당자").text).toBe("QA 평가 담당자");
  expect(cover(book, "실시 기간").text).toContain("2026-12-17");
  await restoreAssessment(f, to, bytes);
  expect(f.db.tables.cycles.find(cycle => cycle.id === to)).toMatchObject({
    conducted_from: "2026-12-17", person_in_charge: "QA 평가 담당자",
  });
});
