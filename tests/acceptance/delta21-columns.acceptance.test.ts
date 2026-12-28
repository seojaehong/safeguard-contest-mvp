import { Workbook } from "exceljs";
import { expect, it } from "vitest";
import { browserTests, start } from "./helpers/delta11";
import { chooseUpload, reviewUpload, standardExcel } from "./helpers/delta13-upload";

// delta_21 5항(화면 맨 아래에 걸린 저장 단추)은 delta20-upload 의 「화면 맨 아래에 걸린 단추」 두 건이 본다.
const browser = browserTests();
const mark = "앞 자료 · ";

async function company() {
  const book = new Workbook();
  const sheet = book.addWorksheet("협력사 위험성평가");
  sheet.addRow(["공정", "작업", "위험요인", "감소대책", "담당", "기한", "비고"]);
  sheet.addRow(["QA 가공", "QA 이송", "QA 손 끼임", "QA 방호판", "QA 담당", "2027-01-10"]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

it.each([
  { width: 390, form: "다른 회사 서식" }, { width: 390, form: "기본 서식" }, { width: 600, form: "다른 회사 서식" }, { width: 1280, form: "다른 회사 서식" },
])("delta 21 §6 · $width px $form 열 확인 표의 앞 자료 표지", async ({ width, form }) => {
  const f = await browser();
  await f.p.setViewportSize({ width, height: 844 });
  await start(f.p);
  await chooseUpload(f.p, form === "기본 서식" ? await standardExcel() : await company());
  await reviewUpload(f.p);
  const table = f.p.locator("table").filter({ has: f.p.locator("th", { hasText: "서식 머리글" }) }).first();
  const cells = await table.evaluate(element => {
    const heads = [...element.querySelectorAll("thead th")].map(head => head.textContent!.trim());
    const sample = heads.findIndex(head => head.startsWith("앞 자료"));
    return [...element.querySelectorAll("tbody tr")].map(row => {
      const cell = row.children[sample], style = getComputedStyle(cell, "::before");
      const shown = style.content === "none" || style.content === "normal" || style.display === "none" ? "" : JSON.parse(style.content) as string;
      return { header: row.children[1].textContent!.trim(), value: cell.textContent!.trim(), shown };
    });
  });
  expect(cells.some(cell => cell.value)).toBe(true);
  if (form === "다른 회사 서식") expect(cells.find(cell => cell.header === "비고"), JSON.stringify(cells)).toMatchObject({ value: "" });
  // 넓은 화면에는 「앞 자료」 머리글이 보인다.
  if (width > 600) expect(await table.getByText("앞 자료", { exact: true }).isVisible()).toBe(true);
  else for (const cell of cells) expect(cell.shown, cell.header).toBe(cell.value ? mark : "");
});

it.each([360, 390, 600])("delta 21 §10 · %i px 띄어쓰기 없는 긴 글자가 있어도 가로로 넘치지 않는다", async width => {
  const book = new Workbook();
  const sheet = book.addWorksheet("협력사 위험성평가");
  const url = "HTTPS://WWW.EX.INVALID/" + "WMWMQ7".repeat(30);
  const korean = "가공조립포장출하운반적재하역정비청소점검".repeat(6);
  sheet.addRow(["공정", "작업", "위험요인", "감소대책", "담당", "기한", "SERIAL" + "WMQ0123456".repeat(8), "비고"]);
  sheet.addRow(["QA 가공", korean, "QA 손 끼임", url, "QA 담당", "2027-01-10", "SN" + "MWGQ987654".repeat(16), url]);
  const f = await browser();
  await f.p.setViewportSize({ width, height: 844 });
  await start(f.p);
  await chooseUpload(f.p, Buffer.from(await book.xlsx.writeBuffer()));
  await reviewUpload(f.p);
  const table = f.p.locator("table").filter({ has: f.p.locator("th", { hasText: "서식 머리글" }) }).first();
  const size = await table.evaluate(element => ({
    page: document.documentElement.scrollWidth, holder: element.parentElement!.scrollWidth - element.parentElement!.clientWidth,
    text: element.textContent!, right: Math.max(...[...element.querySelectorAll("tbody td, tbody select")].map(cell => cell.getBoundingClientRect().right)),
    spill: [...element.querySelectorAll("tbody td")].filter(cell => cell.scrollWidth > cell.clientWidth + 1).map(cell => cell.textContent!.slice(0, 30)),
  }));
  expect(size.text).toContain("SERIAL");
  expect(size.text).toContain("WMWMQ7WMWMQ7");
  expect(size.page).toBeLessThanOrEqual(width);
  expect(size.holder).toBeLessThanOrEqual(0);
  expect(size.right).toBeLessThanOrEqual(width);
  expect(size.spill).toEqual([]);
});
