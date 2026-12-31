import type { Page } from "playwright";
import { expect, it } from "vitest";
import {
  browserTests, button, direct, oldKey, pick, proposal, start, title, words, type Json, type Preview,
} from "./helpers/delta11";

const browser = browserTests();
const create = /^(?:평가표 만들기|다시 저장)$/u;
const jobGroup = (p: Page) => p.getByRole("group", { name: "하는 일", exact: true });
const savedAnswers = (p: Page) => p.evaluate(key => {
  const raw = sessionStorage.getItem(key);
  return raw ? (JSON.parse(raw) as { answers: Record<string, unknown> }).answers : null;
}, oldKey);

async function openCarry(p: Page, siteId: string, reload = false) {
  if (reload) await p.reload();
  else await start(p);
  const destination = p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
  await destination.selectOption(siteId, { timeout: 6000 });
  await proposal(p).or(button(p, create)).first().waitFor();
}

async function carry(industry = "한식당", reject = true) {
  const f = await browser();
  await f.make(direct);
  await f.make(direct, f.second);
  await start(f.p, true);
  await pick(f.p, industry);
  await button(f.p, "평가표 초안 보기").click();
  await title(f.p, "평가표 초안").waitFor();
  await Promise.all([
    f.p.waitForURL(url => url.pathname === "/login", { timeout: 5000 }),
    button(f.p, "로그인하고 이어서 저장").click(),
  ]);
  expect(await savedAnswers(f.p)).not.toBeNull();
  await openCarry(f.p, f.scope.siteId);
  if (reject) {
    f.failOnce("first-time");
    await submit(f.p);
    await words(f.p, /QA 일시 저장 장애/u).first().waitFor();
    await proposal(f.p).waitFor();
    expect(f.calls("first-time").map(call => call.status)).toEqual([503]);
  }
  return f;
}

function preview(f: Awaited<ReturnType<typeof carry>>) {
  const rows = f.calls("first-time-preview").at(-1)?.reply.rows as Preview[] | undefined;
  if (!rows?.length) throw Error("이어쓰기 제안의 공개 미리보기에 위험이 없습니다.");
  return rows;
}

async function mark(f: Awaited<ReturnType<typeof carry>>, row: Preview, label = "빼기") {
  const group = button(f.p, new RegExp(`^${row.job} · 위험`, "u"));
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  return group.locator("xpath=ancestor::section[1]").getByRole("article")
    .filter({ has: f.p.getByText(row.hazard, { exact: true }) }).getByRole("button", { name: label, exact: true });
}

const receiving = "입고 및 검수";
// 91067ae89 distinction: failed list retrieval must leave the proposal and saved marks intact.
it("§3 일 목록 조회가 실패하면 오류를 알리고 제안·표시·이어쓰기 답을 보존한다", async () => {
  const f = await carry("납품 도매상");
  const row = preview(f).find(item => item.job === receiving)!;
  const exclude = await mark(f, row);
  await exclude.press("Space");
  const answers = await savedAnswers(f.p);
  const previews = f.calls("first-time-preview").length;
  f.failOnce("first-time-jobs");
  await button(f.p, /^(?:일 더하거나 빼기|일 고치기)$/u).click();
  await expect.poll(() => f.calls("first-time-jobs").at(-1)?.status).toBe(503);
  await words(f.p, /QA 일시 저장 장애|일 목록.*(?:불러|가져|읽|실패)/u).first().waitFor();
  expect(await proposal(f.p).isVisible()).toBe(true);
  expect(await exclude.getAttribute("aria-pressed")).toBe("true");
  expect(await savedAnswers(f.p)).toEqual(answers);
  expect(f.calls("first-time-preview")).toHaveLength(previews);
  expect(f.calls("first-time").map(call => call.status)).toEqual([503]);
}, 19_000);

// 91067ae89 distinction: changing or clearing checkboxes is still provisional until Next.
it.each(["한 일 선택 해제", "선택 풀기"])("§4 %s 직후 새로고침하면 이전 제안과 표시로 돌아온다", async operation => {
  const f = await carry();
  const before = preview(f);
  const row = before[0];
  const exclude = await mark(f, row);
  await exclude.press("Space");
  expect(await exclude.getAttribute("aria-pressed")).toBe("true");
  const original = await savedAnswers(f.p);
  await button(f.p, /^(?:일 더하거나 빼기|일 고치기)$/u).click();
  const checked = jobGroup(f.p).getByRole("checkbox", { checked: true });
  await checked.first().waitFor();
  const count = await checked.count();
  if (operation === "선택 풀기") {
    const clear = button(f.p, operation);
    if (!(await clear.isVisible())) await button(f.p, "다 해요").click();
    expect.soft(await savedAnswers(f.p)).toEqual(original);
    await clear.click();
  } else {
    await checked.first().uncheck();
  }
  expect(await checked.count()).toBe(operation === "선택 풀기" ? 0 : count - 1);
  expect.soft(await savedAnswers(f.p)).toEqual(original);
  await openCarry(f.p, f.scope.siteId, true);
  expect(preview(f).map(item => item.key).sort()).toEqual(before.map(item => item.key).sort());
  expect(await (await mark(f, row)).getAttribute("aria-pressed")).toBe("true");
  expect(f.calls("first-time").map(call => call.status)).toEqual([503]);
}, 19_000);

async function submit(p: Page) {
  const type = button(p, /^수시 평가/u);
  const save = button(p, create);
  await type.or(save).first().waitFor();
  if (!(await type.isVisible())) await save.click();
  await type.click();
  await save.click();
}

// 91067ae89 distinction: page-local retry IDs are insufficient after reloading changed answers.
it("§8 서버 저장 후 끊긴 수정 답은 재접속에서도 같은 번호를 쓰고 첫 답은 첫 번호를 쓴다", async () => {
  const f = await carry("한식당", false);
  const initialCycles = f.db.tables.cycles.length;
  f.options.drop = call => call.action === "first-time" && call.method === "POST" && call.status < 300;
  const attempt = async (count: number) => {
    await submit(f.p);
    await expect.poll(() => f.calls("first-time").length).toBe(count);
    const call = f.calls("first-time")[count - 1];
    expect(call.status, JSON.stringify(call.reply)).toBeGreaterThanOrEqual(200);
    expect(call.status, JSON.stringify(call.reply)).toBeLessThan(300);
    expect(call.body.requestId).toEqual(expect.any(String));
    await expect.poll(() => button(f.p, create).isEnabled()).toBe(true);
    return call;
  };
  const a = await attempt(1);
  await proposal(f.p).waitFor();
  const row = preview(f)[0];
  await (await mark(f, row)).press("Space");
  const b = await attempt(2);
  expect(b.body.answers).toMatchObject({ presence: { [row.key]: "no" } });
  expect(b.body.requestId).not.toBe(a.body.requestId);
  expect(await f.rows(String(b.reply.cycleId))).not.toEqual([]);
  expect((await f.rows(String(b.reply.cycleId))).map(item => item.fields.hazard)).not.toContain(row.hazard);
  await openCarry(f.p, f.scope.siteId, true);
  const retry = await attempt(3);
  expect.soft(retry.body.answers).toEqual(b.body.answers);
  expect.soft(retry.body.requestId).toBe(b.body.requestId);
  expect.soft(retry.reply.cycleId).toBe(b.reply.cycleId);
  const exclude = await mark(f, row);
  expect(await exclude.getAttribute("aria-pressed")).toBe("true");
  await exclude.press("Space");
  expect(((await savedAnswers(f.p)) as Json).presence).not.toMatchObject({ [row.key]: "no" });
  const again = await attempt(4);
  expect.soft(again.body.requestId).toBe(a.body.requestId);
  expect.soft(again.reply.cycleId).toBe(a.reply.cycleId);
  expect(f.db.tables.cycles).toHaveLength(initialCycles + 2);
}, 27_000);
