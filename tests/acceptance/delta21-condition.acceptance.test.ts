// @vitest-environment node
import ExcelJS from "exceljs";
import { expect, it } from "vitest";
import { fixture, workbook } from "./helpers/delta11";
import { draftCycle, restoreAssessment } from "./helpers/delta13-upload";

type Cell = string | number | null;
type Columns = { col: string; header: string; target: string }[];
async function book(rows: Cell[][], merges: string[], name: string) {
  const file = new ExcelJS.Workbook(), sheet = file.addWorksheet(name);
  rows.forEach(row => sheet.addRow(row));
  merges.forEach(range => sheet.mergeCells(range));
  return Buffer.from(await file.xlsx.writeBuffer());
}
/** 올리고 제안된 연결 그대로 저장한다. pick 은 열 확인 화면에서 직접 고른 「허용 조건」 열이다. */
async function upload(rows: Cell[][], merges: string[] = [], { name = "QA 평가표", pick = "" } = {}) {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 사내 서식");
  const up = await f.post("uploads", { cycleId, fileName: "qa.xlsx" }, 200);
  f.files.put((up.upload as { url: string }).url, await book(rows, merges, name));
  const source = await f.post("sources", { cycleId, fileName: "qa.xlsx", path: up.path });
  const { binding } = (source.proposals as { sheet: string; binding: { columns: Columns } }[]).find(item => item.sheet === name)!;
  const saved = await f.write("bindings", { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target: col === pick ? bound : target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions, scaleChoice: { kind: "none" } });
  expect(saved.status, JSON.stringify(saved.body).slice(0, 400)).toBe(201);
  const target = (col: string) => binding.columns.find(item => item.col === col)?.target ?? "unbound";
  return { target, rows: await f.rows(cycleId) as unknown as { acceptable: string; fields: Record<string, string | undefined> }[] };
}
const free = "unbound", bound = "field:acceptanceCondition";

it("delta 21 §37 · 빈 열로 떨어진 오른쪽 기준표의 허용 조건은 연결하지 않는다", async () => {
  const { target, rows } = await upload([
    ["공정", "위험요인", "허용 여부", "감소대책", null, "등급", "허용 여부", "허용 조건"],
    ["QA 배선", "QA 배선 중 감전", "조건부 허용", "QA 차단기 설치", null, "하", "허용", "QA 정기 점검"],
    ["QA 이송", "QA 이송 중 손 끼임", "허용", "QA 덮개 설치", null, "상", "불허", "QA 작업 중지"],
  ]);
  expect([target("C"), target("G"), target("H")]).toEqual(["acceptable", free, free]);
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(row.fields.acceptanceCondition ?? "").toBe("");
});

const inTable: Cell[][] = [
  ["공정", "위험요인", "허용 여부", "허용 조건", "감소대책", null, "등급", "허용 여부", "허용 조건"],
  ["QA 배선", "QA 배선 중 감전", "조건부 허용", "QA 전원을 끈 때만", "QA 차단기 설치", null, "하", "허용", "QA 정기 점검"],
];
it("delta 21 §37 · 다른 서식의 허용 조건은 본 표 안에 있어도 저절로 연결하지 않고, 허용 여부는 연결한다", async () => {
  const { target, rows } = await upload(inTable);
  expect([target("C"), target("D"), target("I")]).toEqual(["acceptable", free, free]);
  expect(rows).toHaveLength(1);
  expect(rows[0].acceptable).toBe("conditional");
  expect(rows[0].fields.acceptanceCondition ?? "").toBe("");
});

it("delta 21 §37 · 다른 서식에서도 사용자가 고른 허용 조건 열은 그대로 저장된다", async () => {
  const { rows } = await upload(inTable, [], { pick: "D" });
  expect(rows).toMatchObject([{ acceptable: "conditional", fields: { acceptanceCondition: "QA 전원을 끈 때만" } }]);
});

it.each([
  { label: "시트 이름만 같음", name: "3 위험성평가표", hazard: "위험요인" },
  { label: "머리글만 같음", name: "QA 평가표", hazard: "위험한 상황과 결과" },
  { label: "둘 다 같음", name: "3 위험성평가표", hazard: "위험한 상황과 결과" },
])("delta 21 §37 · 시트 이름과 위험 머리글이 우리 것과 같아도 그냥 「허용 조건」은 연결하지 않는다 · $label", async ({ name, hazard }) => {
  const { target } = await upload(inTable.map((row, n) => n ? row : row.map(cell => cell === "위험요인" ? hazard : cell)), [], { name });
  expect([target("B"), target("D"), target("I")]).toEqual(["field:hazard", free, free]);
});

it.each([
  { label: "윗줄에도 머리글을 되풀이", tall: false }, { label: "본 머리글을 세로로 병합", tall: true },
].flatMap(item => [false, true].flatMap(current => [false, true].map(level => ({ ...item, current, level })))))(
  "delta 21 §37 · 「개선 후」 아래 허용 조건도, 현재 허용 조건도 저절로 연결하지 않는다 · $label (현재 조건 열=$current, 개선 후 위험성 열=$level)", async ({ tall, current, level }) => {
    const main = ["공정", tall ? "위험한 상황과 결과" : "위험요인", "허용 여부", ...(current ? ["허용 조건"] : []), "감소대책"];
    const after = [...(level ? ["위험성"] : []), "허용 여부", "허용 조건"];
    const letter = (n: number) => String.fromCharCode(65 + n), last = main.length + after.length - 1;
    const { target, rows } = await upload([
      [...main, "개선 후", ...after.slice(1).map(() => null)],
      [...main.map(text => tall ? null : text), ...after],
      ["QA 배선", "QA 배선 중 감전", "조건부 허용", ...(current ? ["QA 전원을 끈 때만"] : []), "QA 차단기 설치", ...(level ? ["하"] : []), "허용", "QA 조치 후 절연 확인"],
    ], [letter(main.length) + "1:" + letter(last) + "1", ...(tall ? main.map((_, n) => letter(n) + "1:" + letter(n) + "2") : [])], { name: "3 위험성평가표" });
    expect.soft(target(letter(last)), "개선 후 허용 조건 열").toBe(free);
    if (current) expect.soft(target("D"), "현재 허용 조건 열").toBe(free);
    // 머리글을 되풀이한 서식은 둘째 머리글 행까지 자료로 읽힐 수 있다(운영도 같다). 여기서는 위험 줄과 허용 조건만 본다.
    const shock = rows.filter(row => row.fields.hazard === "QA 배선 중 감전");
    expect(shock).toHaveLength(1);
    expect.soft(shock[0].acceptable).toBe("conditional");
    for (const row of rows) expect.soft(row.fields.acceptanceCondition ?? "", "원장의 현재 허용 조건").toBe("");
  });

it.each(["조건부 허용 조건", "조건부허용조건", " 조건부  허용 조건 "])("delta 21 §37 · 머리글이 「%s」이어도 저절로 연결하지 않고, 고르면 들어간다", async header => {
  const table = inTable.map((row, n) => n ? row : row.map((cell, i) => i === 3 ? header : cell));
  const { target, rows } = await upload(table);
  expect([target("D"), target("I")]).toEqual([free, free]);
  expect(rows.map(row => [row.acceptable, row.fields.acceptanceCondition ?? ""])).toEqual([["conditional", ""]]);
  const picked = await upload(table, [], { pick: "D" });
  expect(picked.rows).toMatchObject([{ acceptable: "conditional", fields: { acceptanceCondition: "QA 전원을 끈 때만" } }]);
});

it("delta 21 §37 · 허용 조건이 없는 우리 엑셀 옆에 기준표를 붙여 다시 올려도 현재 조건에 실리지 않는다", async () => {
  const f = fixture();
  const from = await draftCycle(f, "QA 받기"), to = await draftCycle(f, "QA 다시 올리기");
  const added = await f.post("assessments", { cycleId: from, scale: { riskLevel: "중" },
    fields: { process: "QA 가공", task: "QA 운반", hazard: "QA 감전", controlMeasure: "QA 덮개", owner: "QA 김담당", due: "2027-01-07" } });
  expect((await f.write("assessments/" + added.assessmentId, { acceptable: "acceptable" }, "PATCH")).status).toBe(200);
  const file = await workbook(await f.exportBytes(from)), sheet = file.getWorksheet("3 위험성평가표")!;
  let head = 0, body = 0;
  sheet.eachRow((row, n) => row.eachCell(cell => {
    if (cell.text.includes("위험한 상황과 결과")) head ||= n;
    if (cell.text === "QA 감전") body = n;
  }));
  expect(Math.min(head, body)).toBeGreaterThan(0);
  const right = sheet.columnCount + 2;
  ["등급", "허용 여부", "허용 조건"].forEach((text, i) => { sheet.getCell(head, right + i).value = text; });
  ["하", "허용", "QA 정기 점검"].forEach((text, i) => { sheet.getCell(body, right + i).value = text; });
  const { binding, rows } = await restoreAssessment(f, to, Buffer.from(await file.xlsx.writeBuffer()));
  const beside = binding.columns.filter(column => column.header.endsWith("허용 조건"));
  expect(beside.map(column => column.target)).toEqual([free]);
  expect(rows).toHaveLength(1);
  expect(rows[0].fields.acceptanceCondition ?? "").toBe("");
});

it("delta 21 §37 · 우리 기본 서식도 저절로는 허용 조건을 연결하지 않고, 고르면 줄마다 그대로 들어간다", async () => {
  const f = fixture();
  const from = await draftCycle(f, "QA 받기"), to = await draftCycle(f, "QA 다시 올리기");
  const wanted = [["QA 손 끼임", "conditional", "QA 가림판을 닫은 때만"], ["QA 넘어짐", "acceptable", ""], ["QA 감전", "conditional", "QA 전원을 끈 때만"]];
  for (const [hazard, acceptable, acceptanceCondition] of wanted) {
    const added = await f.post("assessments", { cycleId: from, scale: { riskLevel: "중" },
      fields: { process: "QA 가공", task: "QA 운반", hazard, controlMeasure: "QA 덮개", owner: "QA 김담당", due: "2027-01-07", acceptanceCondition } });
    expect((await f.write("assessments/" + added.assessmentId, { acceptable }, "PATCH")).status).toBe(200);
  }
  const bytes = await f.exportBytes(from);
  const sheet = (await workbook(bytes)).getWorksheet("3 위험성평가표")!;
  const texts: string[] = [];
  sheet.eachRow(row => row.eachCell(cell => { if (cell.master.address === cell.address) texts.push(cell.text); }));
  expect(texts.filter(text => /허용\s*조건$/u.test(text))).toEqual(["허용 조건"]);
  for (const [,, text] of wanted) if (text) expect(texts).toContain(text);
  const read = (rows: { acceptable: string; fields: Record<string, string> }[]) => rows.map(row => [row.fields.hazard, row.acceptable, row.fields.acceptanceCondition ?? ""]);
  const auto = await restoreAssessment(f, to, bytes);
  expect(auto.binding.columns.filter(column => column.target === bound)).toEqual([]);
  expect(auto.binding.columns.find(column => column.header === "허용 조건")?.target).toBe(free);
  expect(auto.binding.columns.find(column => column.target === "acceptable")?.header).toMatch(/허용 가능 여부/u);
  expect(read(auto.rows)).toEqual(wanted.map(([hazard, acceptable]) => [hazard, acceptable, ""]));
  const picked = await restoreAssessment(f, await draftCycle(f, "QA 직접 고르기"), bytes, true);
  expect(read(picked.rows)).toEqual(wanted);
});
