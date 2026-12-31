import { expect, it } from "vitest";
import type { Page } from "playwright";
import {
  browserTests, button, defaults, direct, field, fixture, initialTime, oldKey, origin, pick, proposal,
  start, title, words, type Preview,
} from "./helpers/delta11";

const browser = browserTests();
const create = /^평가표 만들기$|^다시 저장$/u;
const decide = (page: Page) => title(page, "정하기");
const destination = (page: Page) => page.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
const kindPrompt = (page: Page) => words(page, /이번에는 어떤 평가인가요\?/u);
const reloadNotice = "사이트가 새로 바뀌어 고른 내용을 이어 쓰지 못했어요. 다시 골라 주세요.";
const saved = (page: Page) => page.evaluate(key => sessionStorage.getItem(key), oldKey);
async function seed(page: Page, raw: string) {
  await page.goto(origin + "/login");
  await page.evaluate(({ key, raw }) => sessionStorage.setItem(key, raw), { key: oldKey, raw });
}
async function fromGuest(page: Page) {
  await start(page, true);
  await pick(page);
  await button(page, "평가표 초안 보기").click();
  await title(page, "평가표 초안").waitFor();
  await Promise.all([page.waitForURL(url => url.pathname === "/login"), button(page, "로그인하고 이어서 저장").click()]);
  const raw = await saved(page);
  expect(raw).not.toBeNull();
  return raw!;
}
type Harness = Awaited<ReturnType<typeof browser>>;
async function enterSite(page: Page, id: string, reload = false) {
  if (reload) await page.reload();
  else await start(page);
  await destination(page).waitFor({ timeout: 6500 });
  await destination(page).selectOption(id);
}
async function chooseType(page: Page, label: RegExp) {
  const type = button(page, label);
  const submit = button(page, create);
  await type.or(submit).first().waitFor();
  if (!(await type.isVisible())) await submit.click();
  await type.click();
  await submit.click();
}
async function withHistory() {
  const f = await browser();
  await f.make(direct);
  await f.make(direct, f.second);
  await fromGuest(f.p);
  return f;
}
async function rejectFirst(f: Harness, type = /^수시 평가/u) {
  f.failOnce("first-time");
  await enterSite(f.p, f.scope.siteId);
  await chooseType(f.p, type);
  await words(f.p, /QA 일시 저장 장애/u).first().waitFor();
  const first = f.calls("first-time")[0];
  expect(first.status).toBe(503);
  expect(first.body.siteId).toBe(f.scope.siteId);
  return first;
}
async function firstWorkspace(f: Harness) {
  await start(f.p);
  await field(f.p, /사업장\(가게\) 이름/u).fill("QA 한 곳 사업장");
  await button(f.p, "저장하고 계속").click();
}

it("§1 정상 · 비회원 답으로 로그인하고 첫 사업장을 만들면 한 번에 평가표를 생성한다", async () => {
  const f = await browser(fixture(undefined, true));
  const raw = JSON.parse(await fromGuest(f.p)) as { requestId: string };
  await firstWorkspace(f);
  await decide(f.p).waitFor();
  expect(f.calls("first-time").map(call => [call.status, call.body.requestId])).toEqual([[201, raw.requestId]]);
  expect(f.db.tables.cycles).toHaveLength(1);
  const cycle = f.db.tables.cycles[0];
  expect(cycle).toMatchObject({ person_in_charge: defaults.personInCharge, conducted_from: defaults.conductedFrom });
  expect((await f.rows(cycle.id)).length).toBeGreaterThan(0);
  expect(await saved(f.p)).toBeNull();
  await f.p.reload();
  await button(f.p, /^처음 만들어요/u).waitFor();
  expect(f.calls("first-time")).toHaveLength(1);
});

it("§1 결함 · 첫 자동 저장 실패 뒤 새로고침에서는 사장이 누를 때만 같은 요청 번호로 저장한다", async () => {
  const f = await browser(fixture(undefined, true));
  await fromGuest(f.p);
  f.failOnce("first-time");
  await firstWorkspace(f);
  await words(f.p, /QA 일시 저장 장애/u).first().waitFor();
  const first = f.calls("first-time")[0];
  expect(first.status).toBe(503);
  await f.p.reload();
  const submit = button(f.p, create);
  await submit.and(f.p.locator(":enabled")).or(decide(f.p)).first().waitFor();
  expect(f.calls("first-time").map(call => call.status)).toEqual([503]);
  expect(f.db.tables.cycles).toHaveLength(0);
  await submit.click();
  await decide(f.p).waitFor();
  expect(f.calls("first-time").map(call => [call.status, call.body.requestId]))
    .toEqual([[503, first.body.requestId], [201, first.body.requestId]]);
  expect(f.db.tables.cycles).toHaveLength(1);
});

it("§1 결함 · 첫 사업장 충돌 직후 새로고침해도 다른 탭 사업장에 자동 저장하지 않는다", async () => {
  const f = await browser(fixture(undefined, true));
  await fromGuest(f.p);
  await start(f.p);
  await field(f.p, /사업장\(가게\) 이름/u).fill("QA 원래 입력");
  const other = await f.tab();
  await start(other);
  await field(other, /사업장\(가게\) 이름/u).fill("QA 먼저 만든 사업장");
  await button(other, "시작하기").click();
  await button(other, /^처음 만들어요/u).waitFor();
  const reloadHeld = Promise.withResolvers<void>();
  const lookup = Promise.withResolvers<void>();
  let intercept = true;
  f.options.fault = async call => {
    if (intercept && call.tab === f.p && call.action === "context" && call.method === "GET") {
      intercept = false;
      lookup.resolve();
      await reloadHeld.promise;
    }
  };
  try {
    await button(f.p, "저장하고 계속").click();
    await lookup.promise;
    expect(f.calls("context").at(-1)?.reply.code).toBe("WORKSPACE_CHANGED");
    await f.p.reload();
  } finally {
    reloadHeld.resolve();
  }
  const choose = button(f.p, "여기에 만들기");
  const manual = button(f.p, create);
  try {
    await expect.poll(async () => f.calls("first-time").length > 0 || await destination(f.p).isVisible()
      || await choose.isVisible() || (await manual.isVisible() && await manual.isEnabled()),
    { timeout: 7000 }).toBe(true);
  } catch (error) {
    const traffic = f.traffic.filter(call => call.tab === f.p)
      .map(({ method, action, status }) => ({ method, action, status }));
    const screen = await f.p.locator("body").innerText();
    throw new Error("Reload did not reach a save choice. " + JSON.stringify({
      screen, traffic, cycles: f.db.tables.cycles.length,
    }), { cause: error });
  }
  expect(f.calls("first-time")).toHaveLength(0);
  expect(f.db.tables.cycles).toHaveLength(0);
  await words(f.p, /QA 먼저 만든 사업장/u).first().waitFor();
  if (await choose.isVisible()) await choose.click();
  else if (await destination(f.p).isVisible()) {
    const existing = destination(f.p).getByRole("option", { name: /QA 먼저 만든 사업장/u });
    await destination(f.p).selectOption((await existing.getAttribute("value"))!);
  }
  await button(f.p, create).click();
  await decide(f.p).waitFor();
  expect(f.calls("first-time").map(call => call.status)).toEqual([201]);
});

it("§1 결함 · 다른 사업장으로 바꾸면 이전 수시 유형을 복원하지 않고 종류를 다시 묻는다", async () => {
  const f = await withHistory();
  const first = await rejectFirst(f);
  expect(first.body.assessmentType).toBe("ad_hoc");
  await enterSite(f.p, f.second.siteId, true);
  const submit = button(f.p, create);
  await submit.and(f.p.locator(":enabled")).or(kindPrompt(f.p)).or(decide(f.p)).first().waitFor();
  const automatic = f.calls("first-time").slice(1).map(call => ({ siteId: call.body.siteId, type: call.body.assessmentType }));
  expect(automatic).toEqual([]);
  await chooseType(f.p, /^정기 평가$/u);
  await decide(f.p).waitFor();
  const [original, next] = f.calls("first-time");
  expect(next.body).toMatchObject({ siteId: f.second.siteId, assessmentType: "regular" });
  expect(next.body.requestId).not.toBe(original.body.requestId);
  expect(f.db.tables.cycles.find(cycle => cycle.id === next.reply.cycleId)).toMatchObject({
    site_id: f.second.siteId, assessment_type: "regular",
  });
});

it("§1 결함 · 복제 탭에서 정기와 수시를 고르면 요청 번호와 원장 회차가 각각 다르다", async () => {
  const f = await withHistory();
  const raw = await saved(f.p);
  expect(raw).not.toBeNull();
  // A same-origin popup starts with the opener's actual sessionStorage copy.
  const [popup] = await Promise.all([f.p.waitForEvent("popup"), f.p.evaluate(() => { window.open("about:blank"); })]);
  const duplicate = await f.tab(popup);
  await duplicate.clock.setFixedTime(new Date(Date.parse(initialTime) + 120_000));
  await duplicate.goto(origin + "/login");
  expect(await saved(duplicate)).toBe(raw);
  await enterSite(f.p, f.scope.siteId);
  await enterSite(duplicate, f.scope.siteId);
  await proposal(f.p).or(kindPrompt(f.p)).first().waitFor();
  await proposal(duplicate).or(kindPrompt(duplicate)).first().waitFor();
  await chooseType(f.p, /^정기 평가$/u);
  await decide(f.p).waitFor();
  await chooseType(duplicate, /^수시 평가/u);
  await decide(duplicate).waitFor();
  const [a] = f.calls("first-time");
  const [b] = f.calls("first-time", "POST", duplicate);
  expect(a.body.assessmentType).toBe("regular");
  expect(b.body.assessmentType).toBe("ad_hoc");
  expect.soft(a.body.requestId).not.toBe(b.body.requestId);
  expect.soft(a.reply.cycleId).not.toBe(b.reply.cycleId);
  expect(f.db.tables.cycles.find(cycle => cycle.id === b.reply.cycleId)?.assessment_type).toBe("ad_hoc");
});

it("§1 결함 · 위험 하나를 뺀 뒤 새로고침하면 마지막 답을 보이고 새 번호로만 저장한다", async () => {
  const f = await withHistory();
  const first = await rejectFirst(f);
  const [row] = f.calls("first-time-preview").at(-1)?.reply.rows as Preview[];
  const group = button(f.p, new RegExp("^" + row.job + " · 위험"));
  const item = group.locator("xpath=ancestor::section[1]").getByRole("article")
    .filter({ has: f.p.getByText(row.hazard, { exact: true }) });
  const exclude = item.getByRole("button", { name: "빼기", exact: true });
  const expose = async () => {
    if (await group.getAttribute("aria-expanded") === "false") await group.click();
    await exclude.waitFor();
  };
  await expose();
  await exclude.press("Space");
  expect(await exclude.getAttribute("aria-pressed")).toBe("true");
  await enterSite(f.p, f.scope.siteId, true);
  await button(f.p, create).and(f.p.locator(":enabled")).or(decide(f.p)).first().waitFor();
  const automatic = f.calls("first-time").slice(1);
  if (automatic.length) {
    expect.soft(automatic[0].body.answers).toMatchObject({ presence: { [row.key]: "no" } });
  }
  expect(automatic).toHaveLength(0);
  await expose();
  expect(await exclude.getAttribute("aria-pressed")).toBe("true");
  await chooseType(f.p, /^수시 평가/u);
  await decide(f.p).waitFor();
  const next = f.calls("first-time").at(-1)!;
  expect(next.body.requestId).not.toBe(first.body.requestId);
  expect(next.body.answers).toMatchObject({ presence: { [row.key]: "no" } });
  expect((await f.rows(String(next.reply.cycleId))).map(item => item.fields.hazard)).not.toContain(row.hazard);
});

it.each([1, 2])("§2 결함 · 구버전 v%i 답을 지우고 변경 안내를 한 번만 보인다", async version => {
  const f = await browser();
  await seed(f.p, JSON.stringify({ v: version, savedAt: await f.p.evaluate(() => Date.now()),
    answers: { ...direct, ...(version === 2 ? { rowAnswers: {} } : {}) } }));
  await start(f.p);
  const notice = words(f.p, reloadNotice);
  await notice.or(destination(f.p)).first().waitFor();
  expect.soft(await notice.count()).toBe(1);
  expect.soft(await saved(f.p)).toBeNull();
  expect.soft(f.calls("first-time-preview")).toHaveLength(0);
  expect(f.calls("first-time")).toHaveLength(0);
  if (await notice.isVisible()) {
    await f.p.reload();
    await button(f.p, /^처음 만들어요/u).waitFor();
    expect(await notice.count()).toBe(0);
  }
});

it("§2 결함 · 검수 위험이 0줄인 최신 이어쓰기는 자동 저장 없이 일 고르기로 돌아간다", async () => {
  const f = await browser(fixture(undefined, true));
  const packet = JSON.parse(await fromGuest(f.p)) as { answers: Record<string, unknown> };
  await seed(f.p, JSON.stringify({ ...packet, answers: { business: "90504", jobs: ["T01085"], rowAnswers: {} } }));
  await firstWorkspace(f);
  await expect.poll(() => f.calls("first-time-preview").at(-1)?.reply.rows).toEqual([]);
  const jobs = f.p.getByRole("group", { name: "하는 일", exact: true }).or(
    words(f.p, /어떤 일을 하나요\?|어떤 일을 하세요\?|하는 일을 골라/u)).first();
  const empty = words(f.p, /준비된 위험이 없어요|만들.*위험이 없어요|NO_ROWS/u).first();
  await jobs.or(empty).or(button(f.p, create)).first().waitFor();
  expect.soft(f.calls("first-time")).toHaveLength(0);
  expect.soft(await jobs.isVisible()).toBe(true);
  expect(f.db.tables.cycles).toHaveLength(0);
});
