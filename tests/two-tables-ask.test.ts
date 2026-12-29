import { Workbook, type Worksheet } from "exceljs";
import { expect, it } from "vitest";
import { browserTests, button, start, title } from "./acceptance/helpers/delta11";
import { chooseUpload, reviewUpload } from "./acceptance/helpers/delta13-upload";

// 한 시트에 표가 둘 있는 파일 — 저장하기 전에 묻고, 확인하면 저장한다. 모두 합성값.
const setup = browserTests();
const save = "연결 확인 · 평가표 저장";
const keep = "확인했어요, 그대로 저장";
const split = "파일 나눠 올리기";
const HEAD = ["작업", "위험요인", "가능성", "중대성", "위험성", "허용 여부", "감소대책"];

async function file(second: boolean, names = ["위험성평가표"]) {
  const book = new Workbook();
  for (const name of names) fill(book.addWorksheet(name), second);
  return Buffer.from(await book.xlsx.writeBuffer());
}

function fill(sheet: Worksheet, second: boolean) {
  sheet.addRow(["위험성평가표"]);
  sheet.addRow(HEAD);
  sheet.addRow(["운반", "통로 자재에 걸려 넘어질 위험", 3, 3, 9, "불가", "통로를 비운다"]);
  if (second) {
    sheet.addRow([]);
    sheet.addRow(["작업", "위험요인", "가능성", "중대성", "위험성", "지난 회차 판정", "허용 여부"]);
    sheet.addRow(["가공", "드릴에 손가락을 다칠 위험", 3, 3, 9, "허용", "불가"]);
  }
}

type F = Awaited<ReturnType<typeof setup>>;
async function ask(f: F, width = 1280) {
  await f.p.setViewportSize({ width, height: 844 });
  await start(f.p);
  await chooseUpload(f.p, await file(true));
  await reviewUpload(f.p);
  const sent: Record<string, unknown>[] = [];
  f.p.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/ledger/bindings")) sent.push(request.postDataJSON()); });
  await button(f.p, save).click();
  await button(f.p, keep).waitFor();
  return sent;
}

it.each([390, 1280])("%ipx 표가 둘이면 묻고, 확인하면 그대로 저장한다", async width => {
  const f = await setup();
  const sent = await ask(f, width);
  expect(f.db.tables.bindings).toEqual([]);
  const box = f.p.getByRole("group", { name: "표가 둘 이상 있어 보여요" });
  expect(await box.innerText()).toContain("5행");
  const at = (await box.boundingBox())!;
  expect(at.y).toBeGreaterThanOrEqual(0);
  expect(at.y + at.height).toBeLessThanOrEqual(844);
  expect(await f.p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await button(f.p, keep).click();
  await title(f.p, "점검 결과").waitFor();
  expect(sent).toHaveLength(2);
  expect(sent[0]).not.toHaveProperty("tablesConfirmed");
  expect(sent[1].tablesConfirmed).toBe(true);
  expect(f.db.tables.bindings).toHaveLength(1);
  expect(await box.count()).toBe(0);
}, 40_000);

it("범위를 고치면 물음이 사라지고, 줄인 범위는 확인 없이 저장된다", async () => {
  const f = await setup();
  const sent = await ask(f);
  await f.p.getByLabel("자료 끝 행").fill("3");
  await expect.poll(() => button(f.p, keep).count()).toBe(0);
  await button(f.p, "판독 범위 다시 확인").click();
  await expect.poll(() => button(f.p, save).isEnabled()).toBe(true);
  expect(await button(f.p, keep).count()).toBe(0);
  await button(f.p, save).click();
  await title(f.p, "점검 결과").waitFor();
  expect(sent.at(-1)).not.toHaveProperty("tablesConfirmed");
  expect((await f.rows(f.db.tables.cycles[0].id)).length).toBe(1);
}, 40_000);

it("확인한 저장이 끊겨도 다시 물어 저장할 수 있다", async () => {
  const f = await setup();
  await ask(f);
  f.failOnce("bindings");
  await button(f.p, keep).click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(503);
  await expect.poll(() => button(f.p, save).isEnabled()).toBe(true);
  expect(f.db.tables.bindings).toEqual([]);
  await button(f.p, save).click();
  await button(f.p, keep).click();
  await title(f.p, "점검 결과").waitFor();
  expect(f.db.tables.bindings).toHaveLength(1);
}, 40_000);

it("파일을 나눠 올리면 첫 화면에서 바로 다른 파일을 올릴 수 있다", async () => {
  const f = await setup();
  await ask(f);
  await button(f.p, split).click();
  await expect.poll(() => f.p.getByTestId("start-upload").isEnabled()).toBe(true);
  expect(await button(f.p, keep).count()).toBe(0);
  await chooseUpload(f.p, await file(false));
  await reviewUpload(f.p);
  await button(f.p, save).click();
  await title(f.p, "점검 결과").waitFor();
  expect(f.db.tables.bindings).toHaveLength(1);
}, 40_000);

it("저장을 기다리는 동안 다른 시트로 바꾸면 앞 시트의 물음이 뜨지 않는다", async () => {
  const f = await setup();
  await start(f.p);
  await chooseUpload(f.p, await file(true, ["1공정", "2공정"]));
  await reviewUpload(f.p);
  const first = f.p.getByLabel("1공정 분류"), second = f.p.getByLabel("2공정 분류");
  if (!await first.isVisible()) await f.p.locator("summary").filter({ hasText: "참고 시트" }).click();
  await first.selectOption("adopted");
  await second.selectOption("excluded");
  await f.p.getByLabel("2공정 제외 사유").fill("다른 공정");
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await f.p.route("**/ledger/bindings", async route => { await held; await route.fallback(); }, { times: 1 });
  await button(f.p, save).click();
  await second.selectOption("adopted");
  await first.selectOption("excluded");
  await f.p.getByLabel("1공정 제외 사유").fill("다른 공정");
  release();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(400);
  await expect.poll(() => button(f.p, save).isEnabled()).toBe(true);
  expect(await button(f.p, keep).count()).toBe(0);
  // 지금 시트로 다시 저장하면 그 시트를 묻는다
  await button(f.p, save).click();
  await button(f.p, keep).waitFor();
  await button(f.p, keep).click();
  await title(f.p, "점검 결과").waitFor();
  expect(f.db.tables.bindings.map(row => row.sheet_name)).toEqual(["2공정"]);
}, 40_000);

it("물은 뒤 시트 분류를 바꾸면 물음이 사라지고, 되돌려 저장하면 다시 묻는다", async () => {
  const f = await setup();
  const sent = await ask(f);
  const sheet = f.p.getByLabel("위험성평가표 분류");
  await sheet.selectOption("unknown");
  await expect.poll(() => button(f.p, keep).count()).toBe(0);
  await sheet.selectOption("adopted");
  expect(await button(f.p, keep).count()).toBe(0);
  await button(f.p, save).click();
  await button(f.p, keep).click();
  await title(f.p, "점검 결과").waitFor();
  expect(sent.map(body => body.tablesConfirmed)).toEqual([undefined, undefined, true]);
}, 40_000);
