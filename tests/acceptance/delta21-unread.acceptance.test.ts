import ExcelJS from "exceljs";
import { expect, it } from "vitest";
import { browserTests, button, fixture, workbook } from "./helpers/delta11";
import { chooseUpload, draftCycle, openGeneral, reviewUpload } from "./helpers/delta13-upload";

const browser = browserTests();
const condition = "QA 전원을 끈 때만", bound = "field:acceptanceCondition";
/** 우리가 만든 엑셀. 조건 문장은 「허용 조건」 머리글 아래에 있다. */
async function ours() {
  const f = fixture();
  const id = await draftCycle(f, "QA 받기");
  const added = await f.post("assessments", { cycleId: id, scale: { riskLevel: "중" }, fields: { process: "QA 배선", task: "QA 결선", hazard: "QA 배선 중 감전",
    controlMeasure: "QA 차단기 설치", owner: "QA 김담당", due: "2027-01-07", acceptanceCondition: condition } });
  expect((await f.write("assessments/" + added.assessmentId, { acceptable: "conditional" }, "PATCH")).status).toBe(200);
  return f.exportBytes(id);
}
async function custom(headers: string[]) {
  const sample: Record<string, string> = { 공정: "QA 배선", 위험요인: "QA 배선 중 감전", "허용 여부": "조건부 허용", 감소대책: "QA 차단기 설치", "사내 비고": "QA" };
  const file = new ExcelJS.Workbook(), sheet = file.addWorksheet("QA 평가표");
  sheet.addRow(headers);
  sheet.addRow(headers.map(name => sample[name] ?? condition));
  return Buffer.from(await file.xlsx.writeBuffer());
}

it.each([
  { label: "사내 서식의 허용 조건", header: "허용 조건", make: () => custom(["공정", "위험요인", "허용 여부", "허용 조건", "감소대책"]) },
  { label: "자리가 다른 조건부 허용 조건", header: "조건부 허용 조건", make: () => custom(["공정", "위험요인", "허용 여부", "감소대책", "사내 비고", "조건부 허용 조건"]) },
  { label: "우리 기본 엑셀", header: "허용 조건", make: ours },
])("delta 21 §37 · 허용 조건 열을 짚어 알리고, 화면에서 고르면 연결된다 · $label", async ({ header, make }) => {
  const f = await browser();
  const id = await draftCycle(f, "QA 올리기");
  await openGeneral(f, id);
  await chooseUpload(f.p, await make());
  await reviewUpload(f.p);
  const body = async () => (await f.p.locator("body").textContent())!.replace(/\s+/gu, " ");
  await expect.poll(body).toContain(`「${header}」 열은 맞는 평가표 칸을 찾지 못해 묶지 않았습니다`);
  expect(await body()).not.toContain(`「${header}」 열은 평가표 칸 후보가 다른 열과 겹쳐`);
  const line = f.p.getByRole("row").filter({ has: f.p.getByRole("cell", { name: header, exact: true }) });
  const target = line.getByRole("combobox");
  expect(await target.inputValue()).toBe("unbound");
  await target.selectOption({ label: "허용 조건" });
  expect(await target.inputValue()).toBe(bound);
  // 열을 고치면 판독 범위를 다시 확인해야 저장할 수 있을 때가 있다.
  const save = button(f.p, "연결 확인 · 평가표 저장");
  if (await save.isDisabled()) await button(f.p, "판독 범위 다시 확인").click();
  await expect.poll(() => save.isEnabled()).toBe(true);
  await save.click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
  const cycle = f.db.tables.assessments.at(-1)!.cycle_id;
  expect((await f.rows(cycle)).map(row => [row.fields.hazard, row.acceptable, row.fields.acceptanceCondition])).toEqual([["QA 배선 중 감전", "conditional", condition]]);
});

it("delta 21 §37 · 받은 우리 엑셀에는 「허용 조건」 머리글 아래 조건 문장이 있다", async () => {
  const sheet = (await workbook(await ours())).getWorksheet("3 위험성평가표")!;
  const cells: { text: string; col: number }[] = [];
  sheet.eachRow(row => row.eachCell((cell, col) => { if (cell.master.address === cell.address) cells.push({ text: cell.text, col }); }));
  const heads = cells.filter(cell => /허용\s*조건$/u.test(cell.text));
  expect(heads.map(cell => cell.text)).toEqual(["허용 조건"]);
  expect(cells.filter(cell => cell.text === condition).map(cell => cell.col)).toEqual([heads[0].col]);
});
