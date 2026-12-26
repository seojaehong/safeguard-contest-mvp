import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, confirm, disclosure, field, nav, openCycle, pick, proposal, restaurant, site, start, title } from "./helpers/delta11";
import { draftCycle, openGeneral, restoreAssessment, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
type Browser = Awaited<ReturnType<typeof browser>>;
async function expectLock(p: Page, locked: boolean, why: string) {
  for (const name of ["사업장 추가", "관리"]) {
    await expect.poll(async () => await button(p, name).getAttribute("aria-disabled") === "true", { message: why + " · " + name }).toBe(locked);
  }
  expect(await site(p).isDisabled(), why).toBe(locked);
}
async function receiving(f: Browser, blankDay = false) {
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  if (blankDay) await f.record(id, { conductedFrom: "", conductedTo: "" });
  await openCycle(f.p, id, "받기");
  await field(f.p, "함께 본 직원 수").fill("3");
  await button(f.p, "참여 방법 바꾸기").click();
  await button(f.p, "평가 기록 바꾸기").click();
  return { id, held: field(f.p, "참여한 날").first(), on: field(f.p, "평가한 날") };
}
const joined = async (f: Browser) => {
  await button(f.p, confirm).click();
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  return f.calls("participation").at(-1)!.body.heldAt;
};

it("delta 21 §22 · 처음 보이던 날짜를 다시 골라도 참여일은 평가한 날을 따라가지 않는다", async () => {
  const f = await browser();
  const { held, on } = await receiving(f);
  const first = await on.inputValue();
  await held.fill("2026-12-22");
  await held.fill(first);
  for (const day of ["2026-12-23", "2026-12-21"]) {
    await on.fill(day);
    expect(await held.inputValue(), "평가한 날 " + day).toBe(first);
  }
  expect(await joined(f)).toBe(first);
});

it("delta 21 §22 · 평가한 날이 비어 있던 평가표에서 날짜를 처음 넣어도 손대지 않은 참여일은 따라간다", async () => {
  const f = await browser();
  const { held, on } = await receiving(f, true);
  expect(await on.inputValue()).toBe("");
  for (const day of ["2026-12-21", "2026-12-23"]) {
    await on.fill(day);
    expect(await held.inputValue()).toBe(day);
  }
  expect(await joined(f)).toBe("2026-12-23");
});

it("delta 21 §22 · 평가한 날이 비어 있어도 직접 고른 참여일은 그대로다", async () => {
  const f = await browser();
  const { held, on } = await receiving(f, true);
  await held.fill("2026-12-20");
  await on.fill("2026-12-22");
  expect(await held.inputValue()).toBe("2026-12-20");
  expect(await joined(f)).toBe("2026-12-20");
});

it("delta 21 §22 · 평가한 날을 비우면 참여일은 그대로이고, 다시 넣으면 따라간다", async () => {
  const f = await browser();
  const { held, on } = await receiving(f);
  await on.fill("2026-12-22");
  await on.fill("");
  expect(await held.inputValue()).toBe("2026-12-22");
  await on.fill("2026-12-21");
  expect(await held.inputValue()).toBe("2026-12-21");
});

it.each(["이름", "종류"])("delta 21 §23 · 적다 만 새 회차 %s은 처음 만들기로 새 평가표를 만들면 비워지고 잠기지 않는다", async what => {
  const f = await browser();
  const general = await draftCycle(f, "QA 올린 회차");
  await restoreAssessment(f, general, await standardExcel());
  await openGeneral(f, general);
  const settings = async () => {
    await nav(f.p).getByRole("button", { name: /^고치기/u }).click();
    const panel = disclosure(f.p, "회차 설정");
    if (!(await panel.locator("..").evaluate(element => (element as HTMLDetailsElement).open))) await panel.click();
    const box = panel.locator("..");
    return { name: box.getByLabel("새 회차 이름", { exact: true }), type: box.locator("select").last() };
  };
  const { name, type } = await settings();
  const original = await type.inputValue();
  if (what === "이름") await name.fill("QA 적다 만 회차");
  else await type.selectOption(original === "ad_hoc" ? "regular" : "ad_hoc");
  await expectLock(f.p, true, "적다 만 새 회차");
  await nav(f.p).getByRole("button", { name: /^시작하기/u }).click();
  await pick(f.p);
  // 전에 평가한 적이 있는 사업장이라 이번 평가의 종류를 먼저 묻는다.
  await button(f.p, "평가표 만들기").click();
  await button(f.p, /^정기 평가/u).click();
  await button(f.p, "평가표 만들기").click();
  await title(f.p, "정하기").waitFor();
  await expectLock(f.p, false, "새 평가표를 만든 뒤");
  await site(f.p).selectOption(f.second.siteId);
  await site(f.p).selectOption(f.scope.siteId);
  await openGeneral(f, general);
  const after = await settings();
  expect([await after.name.inputValue(), await after.type.inputValue()]).toEqual(["", original]);
});

async function journal(f: Browser) {
  const id = await draftCycle(f, "QA 점검 카드");
  await restoreAssessment(f, id, await standardExcel());
  const issue = async (workDate: string) => ((await f.post("tbm-exports", { cycleId: id, workDate, siteName: "QA 첫 사업장" })).artifact as { id: string }).id;
  const old = await issue("2026-12-23"), now = await issue("2026-12-24");
  await openGeneral(f, id);
  await nav(f.p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
  await disclosure(f.p, /작업 전 점검 기록/u).click();
  const form = f.p.getByRole("group", { name: "작업 전에 공유한 평가 결과" });
  const card = form.getByRole("combobox", { name: "사용한 카드" });
  await expect.poll(() => card.inputValue()).toBe(now);
  return { old, now, form, card, work: form.getByLabel("작업일", { exact: true }) };
}

it("delta 21 §24 · 카드만 바꾸는 것은 날짜를 오가도 잠금 까닭이 아니다", async () => {
  const f = await browser();
  const { old, now, card, work } = await journal(f);
  await expectLock(f.p, false, "처음");
  await card.selectOption("");
  await expectLock(f.p, false, "카드 연결 안 함");
  await card.selectOption(now);
  await expectLock(f.p, false, "카드 다시 고름");
  await work.fill("2026-12-23");
  await expect.poll(() => card.inputValue()).toBe(old);
  await expectLock(f.p, true, "작업일 바꿈");
  await card.selectOption("");
  await expectLock(f.p, true, "작업일이 바뀐 채 카드 풂");
  await work.fill("2026-12-24");
  await expectLock(f.p, false, "작업일 되돌림");
  await card.selectOption("");
  await expectLock(f.p, false, "되돌린 뒤 카드 풂");
  await card.selectOption(now);
  await expectLock(f.p, false, "되돌린 뒤 카드 다시 고름");
});

it("delta 21 §24 · 작업일·위험·역할·인원·확인 표시는 바꿔 둔 동안만 잠근다", async () => {
  const f = await browser();
  const { form, work } = await journal(f);
  const risk = form.getByRole("combobox", { name: "공유한 작업과 위험" });
  const value = await risk.locator("option:not([value=''])").first().getAttribute("value");
  const checks = form.getByRole("checkbox");
  expect(await checks.count()).toBe(2);
  const steps: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
    ["작업일", () => work.fill("2026-12-20"), () => work.fill("2026-12-24")],
    ["위험", () => risk.selectOption(value!), () => risk.selectOption("")],
    ["진행 역할", () => form.getByLabel("진행 역할").fill("QA 반장"), () => form.getByLabel("진행 역할").fill("")],
    ...["도급인 참석 인원", "수급인 참석 인원"].map(name => {
      const input = form.getByLabel(name, { exact: true });
      let before = "";
      return [name, async () => { before = await input.inputValue(); await input.fill("7"); }, () => input.fill(before)] as [string, () => Promise<unknown>, () => Promise<unknown>];
    }),
    ["공유 확인", () => checks.nth(0).check(), () => checks.nth(0).uncheck()],
    ["결과 확인", () => checks.nth(1).check(), () => checks.nth(1).uncheck()],
  ];
  for (const [name, change, back] of steps) {
    await change();
    await expectLock(f.p, true, name + " 바꿈");
    await back();
    await expectLock(f.p, false, name + " 되돌림");
  }
});

it.each([
  { empty: "참여한 날", other: false }, { empty: "참여 방법 설명", other: true }, { empty: "참여한 날", other: true },
].flatMap(item => [true, false].map(open => ({ ...item, open }))))(
  "delta 21 §26 · $empty 칸이 비면 확정을 눌렀을 때 그 칸이 열리고 안내와 초점이 간다 (그 외=$other, 열어 둠=$open)", async ({ empty, other, open }) => {
    const f = await browser();
    const id = await f.make({ ...restaurant, jobs: ["T07285"] });
    await openCycle(f.p, id, "받기");
    await field(f.p, "함께 본 직원 수").fill("3");
    const toggle = button(f.p, "참여 방법 바꾸기");
    await toggle.click();
    const held = field(f.p, "참여한 날").first(), detail = field(f.p, "참여 방법 설명").first();
    if (other) await f.p.getByRole("combobox", { name: "방법", exact: true }).first().selectOption("other");
    if (other && empty !== "참여 방법 설명") await detail.fill("QA 현장 순회");
    if (empty === "참여한 날") await held.fill("");
    if (!open) { await toggle.click(); await expect.poll(() => held.count()).toBe(0); }
    // 브라우저가 입력 안내를 띄우는 칸에는 invalid 이벤트가 난다.
    await f.p.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { invalid: string[] }).invalid = seen;
      document.addEventListener("invalid", event => seen.push((event.target as HTMLInputElement).closest("label")!.innerText.trim()), true);
    });
    await button(f.p, confirm).focus();
    await f.p.keyboard.press("Enter");
    const target = empty === "참여한 날" ? held : detail;
    await target.waitFor();
    await expect.poll(() => target.evaluate(element => element === document.activeElement)).toBe(true);
    expect(await f.p.evaluate(() => (window as unknown as { invalid: string[] }).invalid)).toEqual([expect.stringContaining(empty)]);
    // 화면이 부드럽게 옮겨지므로 칸이 들어올 때까지 기다린다. 끝내 들어오지 않으면 실패한다.
    await expect.poll(() => target.evaluate(element => { const box = element.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight; }), { timeout: 5_000 }).toBe(true);
    expect([f.calls("participation").length, f.calls("confirm").length]).toEqual([0, 0]);
    await target.fill(empty === "참여한 날" ? "2026-12-22" : "QA 현장 순회");
    await button(f.p, confirm).click();
    await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  });

it.each(["제안을 받을 때", "초안을 볼 때"])("delta 21 §27 · 비회원도 %s 성공 응답이 끊기면 연결이 끊긴 것으로 알린다", async at => {
  const f = await browser();
  await start(f.p, true);
  const late = at === "초안을 볼 때";
  if (late) await pick(f.p);
  let count = 0;
  const match = (url: URL) => /\/first-time-guest\//u.test(url.pathname);
  await f.p.route(match, route => { count++; return route.fulfill({ status: 200, contentType: "application/json", body: '{"rows":[{"ke' }); });
  const make = button(f.p, "평가표 초안 보기");
  if (late) await make.click();
  else await pick(f.p).catch(() => undefined);
  await expect.poll(() => count).toBeGreaterThan(0);
  await expect.poll(() => f.p.locator("body").innerText()).toContain("인터넷 연결이 끊겼어요. 연결을 확인하고 다시 눌러 주세요.");
  if (!late) expect(await proposal(f.p).count()).toBe(0);
  await f.p.unroute(match);
  if (late) {
    await make.click();
    await title(f.p, "평가표 초안").waitFor();
  }
});
