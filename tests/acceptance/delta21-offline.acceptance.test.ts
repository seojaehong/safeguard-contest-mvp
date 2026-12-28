import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, confirm, disclosure, openCycle, pick, proposal, restaurant, site, start, title } from "./helpers/delta11";
import { chooseUpload, draftCycle, openGeneral, restoreAssessment, reviewUpload, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
type Browser = Awaited<ReturnType<typeof browser>>;
const lost = "인터넷 연결이 끊겼어요. 연결을 확인하고 다시 눌러 주세요.";
const english = /failed to fetch|networkerror|load failed|fetch failed|typeerror/iu;

/** 요청이 서버에 닿기 전에 끊는다. 돌려주는 함수를 부르면 다시 이어진다. */
async function cut(p: Page, path: RegExp) {
  let count = 0;
  const match = (url: URL) => path.test(url.pathname);
  await p.route(match, route => { count++; return route.abort("internetdisconnected"); });
  return { count: () => count, restore: () => p.unroute(match) };
}
async function told(p: Page) {
  await expect.poll(() => p.locator("body").innerText()).toContain(lost);
  expect(await p.locator("body").innerText()).not.toMatch(english);
}
const ledger = (action: string) => new RegExp("/api/risk-v0/ledger/" + action + "$", "u");
const guest = /\/api\/risk-v0\/first-time-guest\//u;
const editor = async (p: Page) => {
  await button(p, "한꺼번에 바꾸기").click();
  const apply = button(p, /^\d+줄 바꾸기$/u);
  await apply.locator("..").getByLabel("맡을 사람", { exact: true }).fill("QA 박담당");
  await expect.poll(() => apply.isEnabled()).toBe(true);
  return apply;
};

it("delta 21 §12 · 업종을 골라 제안을 받을 때", async () => {
  const f = await browser();
  await start(f.p);
  const net = await cut(f.p, ledger("first-time-(?:jobs|preview)"));
  await pick(f.p).catch(() => undefined);
  expect(net.count()).toBeGreaterThan(0);
  await told(f.p);
  await net.restore();
});

it("delta 21 §12 · 평가표를 만들 때, 이어지면 다시 눌러 만든다", async () => {
  const f = await browser();
  await start(f.p);
  await pick(f.p);
  const net = await cut(f.p, ledger("first-time"));
  const make = button(f.p, /^(?:평가표 만들기|다시 저장)$/u);
  await make.click();
  await told(f.p);
  expect(net.count()).toBe(1);
  await net.restore();
  await make.click();
  await expect.poll(() => f.calls("first-time").at(-1)?.status).toBe(201);
  await title(f.p, "정하기").waitFor();
  expect(await f.p.locator("body").innerText()).not.toContain(lost);
});

it("delta 21 §12 · 한꺼번에 바꾸기를 저장할 때, 이어지면 다시 넣는다", async () => {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id);
  const apply = await editor(f.p);
  const net = await cut(f.p, ledger("assessments/[^/]+"));
  await apply.click();
  const retry = button(f.p, /^저장하지 못한 \d+줄 다시 넣기$/u);
  await retry.waitFor({ timeout: 15_000 });
  await told(f.p);
  expect(net.count()).toBeGreaterThan(0);
  await net.restore();
  await retry.click();
  await expect.poll(async () => (await f.rows(id)).every(row => row.fields.owner === "QA 박담당"), { timeout: 15_000 }).toBe(true);
}, 45_000);

it("delta 21 §12 · 평가를 확정할 때", async () => {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id, "받기");
  // 연결이 끊기면 확정 여부를 다시 묻는 요청도 닿지 못한다.
  const net = await cut(f.p, ledger(".+"));
  await button(f.p, confirm).click();
  await button(f.p, "이대로 확정하고 받기").click();
  await expect.poll(net.count).toBeGreaterThan(0);
  await told(f.p);
  expect(f.db.tables.cycles[0].status).not.toBe("confirmed");
});

it("delta 21 §12 · 엑셀을 받을 때", async () => {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id, "받기");
  const net = await cut(f.p, ledger("standard-exports"));
  await button(f.p, "초안 엑셀 받기").click();
  await expect.poll(net.count).toBe(1);
  await told(f.p);
});

it("delta 21 §12 · 점검 자료를 받을 때", async () => {
  const f = await browser();
  const id = await draftCycle(f, "QA 점검");
  await restoreAssessment(f, id, await standardExcel());
  await openGeneral(f, id);
  await f.p.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
  const net = await cut(f.p, ledger("tbm-exports"));
  await button(f.p, "작업 전 점검(TBM) 자료 받기").click();
  await expect.poll(net.count).toBe(1);
  await told(f.p);
});

it("delta 21 §12 · 저장한 평가표를 열 때", async () => {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await start(f.p);
  await disclosure(f.p, /^저장한 평가표 열기$/u).click();
  const net = await cut(f.p, ledger("(?:assessments|quality|records|actions|decisions)"));
  await f.p.getByRole("combobox", { name: /^(회차|평가표)$/u }).selectOption(id);
  await expect.poll(net.count).toBeGreaterThan(0);
  await told(f.p);
});

it("delta 21 §12 · 첫 화면에서 사업장을 불러올 때", async () => {
  const f = await browser();
  const net = await cut(f.p, /\/api\/risk-v0\/ledger\//u);
  await start(f.p);
  await expect.poll(net.count).toBeGreaterThan(0);
  await told(f.p);
});

it("delta 21 §12 · 사업장을 추가할 때", async () => {
  const f = await browser();
  await start(f.p);
  await site(f.p).waitFor();
  await button(f.p, "사업장 추가").click();
  const form = f.p.locator("form").filter({ has: button(f.p, /추가|저장|만들기/u) }).first();
  const fields = form.getByRole("textbox");
  for (const input of await fields.all()) if (await input.isEditable()) await input.fill("QA 새 사업장");
  const net = await cut(f.p, /\/api\/risk-v0\/ledger\//u);
  await form.getByRole("button", { name: /추가|저장|만들기/u }).last().click();
  await expect.poll(net.count).toBeGreaterThan(0);
  await told(f.p);
});

async function upload(f: Browser, path: RegExp) {
  await start(f.p);
  const net = await cut(f.p, path);
  await chooseUpload(f.p, await standardExcel());
  await expect.poll(net.count).toBeGreaterThan(0);
  await told(f.p);
}
it.each([
  { label: "올릴 자리를 받을 때", path: ledger("uploads") },
  { label: "파일을 저장소에 올릴 때", path: /^\/mem\//u },
  { label: "올린 서식을 읽을 때", path: ledger("sources") },
])("delta 21 §12 · 쓰던 서식 · $label", async ({ path }) => { await upload(await browser(), path); });

it("delta 21 §12 · 쓰던 서식 · 열 연결을 저장할 때, 이어지면 다시 눌러 저장한다", async () => {
  const f = await browser();
  await start(f.p);
  await chooseUpload(f.p, await standardExcel());
  await reviewUpload(f.p);
  const net = await cut(f.p, ledger("bindings"));
  const save = button(f.p, "연결 확인 · 평가표 저장");
  await save.click();
  await expect.poll(net.count).toBe(1);
  await told(f.p);
  await net.restore();
  await save.click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
});

it("delta 21 §12 · 로그인하지 않고 업종을 골라 제안을 받을 때", async () => {
  const f = await browser();
  await start(f.p, true);
  const net = await cut(f.p, guest);
  await pick(f.p).catch(() => undefined);
  expect(net.count()).toBeGreaterThan(0);
  await told(f.p);
  expect(await proposal(f.p).count()).toBe(0);
});
