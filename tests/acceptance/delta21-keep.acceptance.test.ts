import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, confirm, disclosure, field, nav, openCycle, restaurant, site, start, title } from "./helpers/delta11";
import { draftCycle, openGeneral, restoreAssessment, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
type Browser = Awaited<ReturnType<typeof browser>>;
async function expectLock(p: Page, locked: boolean, why: string) {
  for (const name of ["사업장 추가", "관리"]) {
    await expect.poll(async () => await button(p, name).getAttribute("aria-disabled") === "true", { message: why + " · " + name }).toBe(locked);
  }
  expect(await site(p).isDisabled(), why).toBe(locked);
}

async function receiving(f: Browser, people: string) {
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id, "받기");
  if (people) {
    await field(f.p, "함께 본 직원 수").fill(people);
    await button(f.p, "참여 방법 바꾸기").click();
  } else {
    await disclosure(f.p, /참여·공유·교육 기록과 보존 항목/u).click();
    await disclosure(f.p, /근로자 참여 기록하기/u).click();
  }
  await button(f.p, "평가 기록 바꾸기").click();
  return { id, held: field(f.p, "참여한 날").first(), on: field(f.p, "평가한 날") };
}

it.each([
  { label: "잠깐 같아졌다 앞으로", held: "2026-12-23", days: ["2026-12-23", "2026-12-22"] },
  { label: "잠깐 같아졌다 뒤로 여러 번", held: "2026-12-22", days: ["2026-12-22", "2026-12-23", "2026-12-22", "2026-12-24"] },
  { label: "같아지지 않음", held: "2026-12-21", days: ["2026-12-23"] },
])("delta 21 §14 · 직접 고른 참여일은 평가한 날을 바꿔도 그대로 저장된다 · $label", async ({ held, days }) => {
  const f = await browser();
  const form = await receiving(f, "3");
  expect(await form.held.inputValue()).toBe(await form.on.inputValue());
  await form.held.fill(held);
  for (const day of days) {
    await form.on.fill(day);
    expect(await form.held.inputValue(), "평가한 날 " + day).toBe(held);
  }
  await button(f.p, confirm).click();
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  expect(f.calls("participation").at(-1)!.body).toMatchObject({ heldAt: held, participantCount: 3 });
  await expect.poll(() => f.db.tables.cycles[0].status).toBe("confirmed");
  expect(f.db.tables.cycles[0].conducted_from).toBe(days.at(-1));
});

it("delta 21 §14 · 손대지 않은 참여일은 평가한 날을 따라간다", async () => {
  const f = await browser();
  const form = await receiving(f, "3");
  for (const day of ["2026-12-23", "2026-12-21", "2026-12-24", "2026-12-22"]) {
    await form.on.fill(day);
    expect(await form.held.inputValue()).toBe(day);
  }
  await button(f.p, confirm).click();
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  expect(f.calls("participation").at(-1)!.body).toMatchObject({ heldAt: "2026-12-22" });
});

it("delta 21 §14 · 인원 없이 참여일만 고쳐도 평가한 날이 지나가며 지우지 않고 잠금도 남는다", async () => {
  const f = await browser();
  const form = await receiving(f, "");
  const first = await form.on.inputValue();
  await form.held.fill("2026-12-22");
  await form.on.fill("2026-12-22");
  await form.on.fill(first);
  expect(await form.held.inputValue()).toBe("2026-12-22");
  await expectLock(f.p, true, "참여일만 고침");
});

it.each(["이름", "종류", "둘 다"])("delta 21 §15 · 적다 만 새 회차 %s은 처음 만들기 평가표를 열면 비워지고 잠기지 않는다", async what => {
  const f = await browser();
  const first = await f.make({ ...restaurant, jobs: ["T07285"] });
  const general = await draftCycle(f, "QA 올린 회차");
  await restoreAssessment(f, general, await standardExcel());
  await openGeneral(f, general);
  await nav(f.p).getByRole("button", { name: /^고치기/u }).click();
  await disclosure(f.p, "회차 설정").click();
  const box = disclosure(f.p, "회차 설정").locator("..").locator("label, div, section").filter({ has: button(f.p, "회차 만들기") }).last()
    .or(disclosure(f.p, "회차 설정").locator(".."));
  const name = box.locator("input[placeholder]").last(), type = box.locator("select").last();
  const original = await type.inputValue();
  if (what !== "종류") await name.fill("QA 적다 만 회차");
  if (what !== "이름") await type.selectOption(original === "ad_hoc" ? "regular" : "ad_hoc");
  await expectLock(f.p, true, "적다 만 새 회차");
  await nav(f.p).getByRole("button", { name: /^시작하기/u }).click();
  const select = f.p.getByRole("combobox", { name: /^(회차|평가표)$/u });
  if (!(await select.isVisible())) await disclosure(f.p, "저장한 평가표 열기").click();
  await select.selectOption(first);
  await nav(f.p).getByRole("button", { name: "받기", exact: true }).waitFor();
  await expectLock(f.p, false, "처음 만들기 평가표를 연 뒤");
  await site(f.p).selectOption(f.second.siteId);
  await expect.poll(() => site(f.p).inputValue()).toBe(f.second.siteId);
});

it("delta 21 §24 · 처음 보이던 카드로 되돌린 뒤 새 카드 목록이 와도 잠기지 않는다", async () => {
  const f = await browser();
  const id = await draftCycle(f, "QA 점검 카드");
  await restoreAssessment(f, id, await standardExcel());
  const issue = async (siteName: string) => ((await f.post("tbm-exports", { cycleId: id, workDate: "2026-12-24", siteName })).artifact as { id: string }).id;
  const cardA = await issue("QA 첫 사업장");
  await openGeneral(f, id);
  await nav(f.p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
  const journal = disclosure(f.p, /작업 전 점검 기록/u);
  await journal.click();
  const card = f.p.getByRole("combobox", { name: "사용한 카드" });
  await expect.poll(() => card.inputValue()).toBe(cardA);
  await card.selectOption("");
  await expectLock(f.p, false, "카드 연결 안 함");
  await card.selectOption(cardA);
  await expectLock(f.p, false, "처음 카드로 되돌림");

  await f.p.clock.runFor(1_000);
  const cardB = await issue("QA 다른 창 이름");
  expect(cardB).not.toBe(cardA);
  // 다른 기록을 저장하면 이 창도 카드 목록을 다시 읽는다.
  const join = f.p.getByTestId("risk-records").locator("details").filter({ hasText: /근로자 참여 기록하기/u }).first();
  await join.locator("summary").first().click();
  await join.getByLabel("참석 인원", { exact: true }).fill("2");
  await join.getByLabel("참석 역할", { exact: true }).fill("QA 반장");
  await join.getByRole("button", { name: "참여 기록 추가", exact: true }).click();
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  await expect.poll(() => card.locator("option").evaluateAll(items => items.map(item => (item as HTMLOptionElement).value))).toContain(cardB);
  expect(await card.inputValue()).toBe(cardA);
  await expectLock(f.p, false, "새 카드 목록이 온 뒤");
});

it("delta 21 §24 · 고르지 않은 카드는 새 목록으로 바뀌어도 잠금 까닭이 아니다", async () => {
  const f = await browser();
  const id = await draftCycle(f, "QA 점검 카드");
  await restoreAssessment(f, id, await standardExcel());
  await openGeneral(f, id);
  await nav(f.p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
  await disclosure(f.p, /작업 전 점검 기록/u).click();
  const card = f.p.getByRole("combobox", { name: "사용한 카드" });
  expect(await card.inputValue()).toBe("");
  const issued = await f.post("tbm-exports", { cycleId: id, workDate: "2026-12-24", siteName: "QA 다른 창" });
  const join = f.p.getByTestId("risk-records").locator("details").filter({ hasText: /근로자 참여 기록하기/u }).first();
  await join.locator("summary").first().click();
  await join.getByLabel("참석 인원", { exact: true }).fill("2");
  await join.getByLabel("참석 역할", { exact: true }).fill("QA 반장");
  await join.getByRole("button", { name: "참여 기록 추가", exact: true }).click();
  await expect.poll(() => card.inputValue()).toBe((issued.artifact as { id: string }).id);
  await expectLock(f.p, false, "새 카드가 저절로 보인 뒤");
});

/** 상태는 성공인데 본문을 끝까지 받지 못한 응답. 요청은 서버에서 이미 처리됐다. */
async function broken(f: Browser, action: RegExp) {
  let count = 0;
  const match = (url: URL) => action.test(url.pathname);
  await f.p.route(match, async route => {
    const request = route.request(), url = new URL(request.url());
    const [, name] = /\/ledger\/(.+)$/u.exec(url.pathname)!;
    const result = await f.route(request.method(), name, request.postData() ? request.postDataJSON() : {}, url.searchParams);
    expect(result.status).toBeLessThan(300);
    count++;
    await route.fulfill({ status: result.status, contentType: "application/json", body: JSON.stringify(result.body).slice(0, 12) });
  });
  return { count: () => count, restore: () => f.p.unroute(match) };
}
const lost = "인터넷 연결이 끊겼어요.";

it("delta 21 §20 · 평가표를 만든 응답이 끊기면 알리고, 다시 누르면 같은 평가표를 연다", async () => {
  const f = await browser();
  await start(f.p);
  const input = f.p.getByRole("searchbox", { name: "업종 검색" });
  if (!(await input.isVisible())) await button(f.p, /^처음 만들어요/u).click();
  await input.fill("한식당");
  await button(f.p, /^한식당(?:\s|$)/u).click();
  const make = button(f.p, /^(?:평가표 만들기|다시 저장)$/u);
  await make.waitFor();
  const net = await broken(f, /\/ledger\/first-time$/u);
  await make.click();
  await expect.poll(net.count).toBe(1);
  await expect.poll(() => f.p.locator("body").innerText()).toContain(lost);
  await net.restore();
  await make.click();
  await title(f.p, "정하기").waitFor();
  expect(f.db.tables.cycles).toHaveLength(1);
});

it("delta 21 §20 · 사업장 이름을 바꾼 응답이 끊겨도 화면이 무너지지 않고 연결이 끊긴 것으로 알린다", async () => {
  const f = await browser();
  await start(f.p);
  await site(f.p).waitFor();
  await button(f.p, "관리").click();
  await field(f.p, "사업장 이름").fill("QA 바꾼 이름");
  const net = await broken(f, /\/ledger\/workspaces$/u);
  await button(f.p, /^(?:이름 )?저장(?:하기)?$/u).click();
  await expect.poll(net.count).toBe(1);
  await expect.poll(() => f.p.locator("body").innerText()).toContain(lost);
  expect(await site(f.p).count()).toBe(1);
});

it.each([
  { at: "확정", action: /\/ledger\/confirm$/u, text: null },
  { at: "엑셀 받기", action: /\/ledger\/standard-exports$/u, text: "인터넷 연결이 끊겼어요. 평가는 확정했어요. 엑셀만 다시 받으면 돼요." },
])("delta 21 §20 · 확정하고 엑셀 받기 도중 $at에서 닿지 못하면 단계 안내 앞에 끊김을 알린다", async ({ at, action, text }) => {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id, "받기");
  await field(f.p, "함께 본 직원 수").fill("3");
  let count = 0;
  const match = (url: URL) => action.test(url.pathname);
  await f.p.route(match, route => { count++; return route.abort("internetdisconnected"); });
  await button(f.p, confirm).click();
  await expect.poll(() => count).toBeGreaterThan(0);
  await expect.poll(() => f.p.locator("body").innerText()).toContain(text ?? "인터넷 연결이 끊겼어요. 참여 기록까지 저장했어요. 다시 누르면 확정부터 이어서 해요.");
  expect(f.db.tables.cycles[0].status).toBe(at === "확정" ? "draft" : "confirmed");
  await f.p.unroute(match);
  await button(f.p, at === "확정" ? confirm : /엑셀.*받기|다시 받기/u).first().click();
  await expect.poll(() => f.calls("standard-exports").at(-1)?.status).toBe(201);
  expect(f.db.tables.cycles[0].status).toBe("confirmed");
  expect(f.db.tables.participation).toHaveLength(1);
});

it("delta 21 §20 · 확정하고 엑셀 받기에서 성공 응답을 끝까지 못 받아도 끊김을 먼저 알린다", async () => {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id, "받기");
  await field(f.p, "함께 본 직원 수").fill("3");
  const net = await broken(f, /\/ledger\/standard-exports$/u);
  await button(f.p, confirm).click();
  await expect.poll(net.count).toBe(1);
  await expect.poll(() => f.p.locator("body").innerText()).toContain("인터넷 연결이 끊겼어요. 평가는 확정했어요. 엑셀만 다시 받으면 돼요.");
});
