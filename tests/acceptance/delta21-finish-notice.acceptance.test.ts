import { expect, it } from "vitest";
import type { Page } from "playwright";
import { browserTests, button, confirm, disclosure, draft, edit, evaluation, field, openCycle, restaurant, site, words } from "./helpers/delta11";

const browser = browserTests();
const reason = /QA 일시 저장 장애/u;
const save = "저장하고 다음 줄";
type Opened = Awaited<ReturnType<typeof opened>>;

async function opened(step: "정하기" | "받기", size = { width: 1280, height: 800 }) {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285", "T07287"] });
  await f.p.setViewportSize(size);
  await openCycle(f.p, id, step);
  return { ...f, id };
}
/** 저장과 받기를 모두 실패시킨다. 읽기는 그대로 된다. */
const refuse = (f: Opened, only: RegExp = /./u) => {
  f.options.fault = call => call.method !== "GET" && only.test(call.action) ? { status: 503, body: { code: "QA_ONCE", message: "QA 일시 저장 장애. 다시 시도해 주세요." } } : undefined;
};
const middle = (p: Page, name: string | RegExp) => button(p, name).filter({ visible: true }).first().evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
/** 까닭을 적은 글이 화면 안에 통째로 있고 다른 것에 가려지지 않는다. */
const seen = (p: Page, text: RegExp) => p.getByText(text).filter({ visible: true }).evaluateAll(items => items.some(item => {
  const box = item.getBoundingClientRect();
  if (box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) return false;
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return !!top && (item.contains(top) || top.contains(item));
}));
const openScale = async (p: Page) => {
  const summary = p.locator("summary").filter({ hasText: "위험성 기준 바꾸기" }).filter({ visible: true });
  if (!(await summary.evaluate(element => (element.parentElement as HTMLDetailsElement).open))) await summary.click();
};
const choice = (p: Page) => p.locator("label").filter({ hasText: "척도 바꾸기(이 회차 모든 행)" }).locator("select").filter({ visible: true });
const apply = "이 회차 모든 행에 척도 적용";
const criteria = (p: Page) => p.locator("legend").filter({ hasText: "회차 판단 기준" }).filter({ visible: true });
const deadline = (p: Page) => p.getByLabel("상 조치 기한", { exact: true }).filter({ visible: true });
const sizes = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];

it.each(sizes)("delta 21 §64 · 폭 $width 정하기에서 한 줄 저장이 실패하면 까닭이 화면 안에 보이고 적은 값이 남는다", async size => {
  const f = await opened("정하기", size), [row] = await f.rows(f.id);
  const owner = await edit(f.p, row);
  await owner.fill("QA 새 담당");
  await middle(f.p, save);
  refuse(f);
  await button(f.p, save).click();
  await expect.poll(() => f.calls("assessments/" + row.id, "PATCH").at(-1)?.status).toBe(503);
  await expect.poll(() => seen(f.p, reason)).toBe(true);
  expect(await owner.inputValue()).toBe("QA 새 담당");
  expect(await f.p.getByText(/저장했(?:어요|습니다)/u).filter({ visible: true }).count()).toBe(0);
  expect((await f.rows(f.id)).find(item => item.id === row.id)?.fields.owner).toBe(row.fields.owner);
});

it.each(sizes)("delta 21 §64 · 폭 $width 정하기에서 위험성 기준 저장이나 척도 적용이 실패하면 까닭이 화면 안에 보이고 적은 값이 남는다", async size => {
  const f = await opened("정하기", size);
  await openScale(f.p);
  await deadline(f.p).fill("QA 즉시");
  const keep = f.p.getByRole("button", { name: /기준 저장$/u }).filter({ visible: true }).first();
  await keep.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
  refuse(f);
  await keep.click();
  await expect.poll(() => f.traffic.some(call => call.method !== "GET" && call.status === 503)).toBe(true);
  await expect.poll(() => seen(f.p, reason)).toBe(true);
  expect(await deadline(f.p).inputValue()).toBe("QA 즉시");
  await choice(f.p).selectOption("builtin:kosha_3x3_v1");
  await middle(f.p, apply);
  await button(f.p, apply).filter({ visible: true }).click();
  await expect.poll(() => f.calls("cycle-scale").at(-1)?.status).toBe(503);
  await expect.poll(() => seen(f.p, reason)).toBe(true);
  expect(await choice(f.p).inputValue()).toBe("builtin:kosha_3x3_v1");
  expect(await deadline(f.p).inputValue()).toBe("QA 즉시");
  expect(await f.p.getByText(/저장했(?:어요|습니다)|척도 .*걸었습니다/u).filter({ visible: true }).count()).toBe(0);
});

it.each(sizes)("delta 21 §64 · 폭 $width 받기에서 초안 받기가 실패하면 까닭이 화면 안에 보이고, 다시 눌러 받으면 화면이 움직이지 않는다", async size => {
  const f = await opened("받기", size);
  const button1 = button(f.p, draft);
  await middle(f.p, draft);
  refuse(f, /exports$/u);
  await button1.click();
  await expect.poll(() => f.calls("standard-exports").at(-1)?.status).toBe(503);
  await expect.poll(() => seen(f.p, reason)).toBe(true);
  expect(await f.p.getByText(/받았어요|내려받았/u).filter({ visible: true }).count()).toBe(0);
  f.options.fault = undefined;
  await middle(f.p, draft);
  const before = await button1.evaluate(element => element.getBoundingClientRect().top);
  await Promise.all([f.p.waitForEvent("download"), button1.click()]);
  await expect.poll(() => button1.isEnabled()).toBe(true);
  await f.p.waitForTimeout(400);
  expect(Math.abs(await button1.evaluate(element => element.getBoundingClientRect().top) - before), "받기 단추가 움직인 거리").toBeLessThan(size.height / 8);
  expect(await f.p.getByText(reason).filter({ visible: true }).count()).toBe(0);
});

it.each(sizes.flatMap(size => ["participation", "confirm"].map(action => ({ ...size, action }))))(
  "delta 21 §64 · 폭 $width 받기에서 확정하다 $action 이 실패하면 까닭이 화면 안에 보이고 적은 직원 수가 남는다", async ({ action, ...size }) => {
    const f = await opened("받기", size);
    await field(f.p, "함께 본 직원 수").fill("3");
    await middle(f.p, confirm);
    refuse(f, new RegExp("^" + action + "$", "u"));
    await button(f.p, confirm).click();
    const anyway = button(f.p, "이대로 확정하고 받기");
    if (await anyway.waitFor({ timeout: 1500 }).then(() => true, () => false)) { await middle(f.p, "이대로 확정하고 받기"); await anyway.click(); }
    await expect.poll(() => f.calls(action).at(-1)?.status).toBe(503);
    await expect.poll(() => seen(f.p, /QA 일시 저장 장애|다시 누르|못\s?했/u)).toBe(true);
    // 참여 기록 저장이 막혔으면 칸에, 확정만 막혔으면 저장된 기록에 적은 수가 남는다.
    if (action === "participation") expect(await field(f.p, "함께 본 직원 수").inputValue()).toBe("3");
    else expect(f.db.tables.participation).toMatchObject([{ participant_count: 3 }]);
    expect(await f.p.getByText(/확정했(?:어요|습니다)/u).filter({ visible: true }).count()).toBe(0);
    expect(f.db.tables.cycles.find(cycle => cycle.id === f.id)?.status).not.toBe("confirmed");
    expect(f.calls("standard-exports")).toHaveLength(0);
  });

it.each(sizes)("delta 21 §64 · 폭 $width 받기에서 평가 기록 저장이 실패하면 까닭이 화면 안에 보이고 적은 이름이 남는다", async size => {
  const f = await opened("받기", size);
  await evaluation(f.p);
  await field(f.p, "평가한 사람").fill("QA 새 평가자");
  await middle(f.p, "저장");
  refuse(f);
  await button(f.p, "저장").click();
  await expect.poll(() => f.calls(/^cycles\//u, "PATCH").at(-1)?.status).toBe(503);
  await expect.poll(() => seen(f.p, reason)).toBe(true);
  expect(await field(f.p, "평가한 사람").inputValue()).toBe("QA 새 평가자");
});

it("delta 21 §65 · 정하기에서 등급 기준을 적다가 척도를 모두 바꾸면 앞 척도의 칸이 사라지고 사업장과 받기가 풀린다", async () => {
  const f = await opened("정하기");
  await openScale(f.p);
  expect(await criteria(f.p).count()).toBe(1);
  await deadline(f.p).fill("QA 즉시");
  await expect.poll(() => site(f.p).isDisabled()).toBe(true);
  await choice(f.p).selectOption("builtin:kosha_3x3_v1");
  await button(f.p, apply).filter({ visible: true }).click();
  await expect.poll(() => f.calls("cycle-scale").at(-1)?.status).toBe(200);
  await expect.poll(() => site(f.p).isDisabled()).toBe(false);
  await openScale(f.p);
  expect(await criteria(f.p).count()).toBe(1);
  expect(await f.p.locator("input, textarea").evaluateAll(items => items.some(item => (item as HTMLInputElement).value === "QA 즉시"))).toBe(false);
  await button(f.p, "확인하고 받기").click();
  await Promise.all([f.p.waitForEvent("download"), button(f.p, draft).click()]);
});

it("delta 21 §65 · 정하기에서 같은 척도를 다시 적용하면 적다 만 등급 기준은 그대로 남는다", async () => {
  const f = await opened("정하기");
  await openScale(f.p);
  await deadline(f.p).fill("QA 즉시");
  await choice(f.p).selectOption("builtin:three_level_v1");
  await button(f.p, apply).filter({ visible: true }).click();
  await expect.poll(() => f.calls("cycle-scale").at(-1)?.status).toBe(200);
  await expect.poll(() => button(f.p, apply).filter({ visible: true }).isEnabled()).toBe(true);
  await openScale(f.p);
  expect(await deadline(f.p).inputValue()).toBe("QA 즉시");
  expect(await site(f.p).isDisabled()).toBe(true);
});

it("delta 21 §65 · 정하기의 위험성 기준은 지금 행이 쓰는 척도만 보이고, 쓰는 행이 없을 때만 모두 보인다", async () => {
  const f = await opened("정하기");
  await f.post("cycle-scale", { cycleId: f.id, choice: { kind: "builtin", id: "kosha_3x3_v1" } }, 200);
  const rows = f.db.tables.assessments as Record<string, unknown>[], [first] = rows;
  const now = first.scale_id, older = f.db.tables.scales.map(scale => (scale as { id: string }).id).find(id => id !== now);
  expect(older, "앞 척도").toBeDefined();
  const shown = async () => { await openCycle(f.p, f.id); await openScale(f.p); return criteria(f.p).count(); };
  expect(await shown()).toBe(1);
  first.scale_id = older;
  expect(await shown(), "두 척도를 나눠 쓸 때").toBe(2);
  for (const row of rows) row.scale_id = null;
  expect(await shown(), "쓰는 행이 없을 때").toBe(2);
});

const missing = "근로자 참여 기록이 없어요.";
async function confirmed(f: Opened) {
  await disclosure(f.p, /^참여·공유·교육 기록과 보존 항목$/u).click();
  await expect.poll(() => words(f.p, missing).count()).toBeGreaterThan(0);
  await field(f.p, "함께 본 직원 수").fill("3");
  const file = f.p.waitForEvent("download", { timeout: 8000 });
  await button(f.p, confirm).click();
  const anyway = button(f.p, "이대로 확정하고 받기");
  if (await anyway.waitFor({ timeout: 1500 }).then(() => true, () => false)) await anyway.click();
  expect(await (await file).failure()).toBeNull();
  expect(f.calls("participation").map(call => call.status)).toEqual([201]);
  expect(f.db.tables.cycles.find(cycle => cycle.id === f.id)?.status).toBe("confirmed");
}
it("delta 21 §66 · 직원 수를 적고 확정하면 다시 열지 않아도 참여 기록이 없다는 안내가 사라진다", async () => {
  const f = await opened("받기");
  await confirmed(f);
  await expect.poll(() => f.p.getByText(missing, { exact: true }).count()).toBe(0);
});

it("delta 21 §66 · 확정 뒤 점검 결과를 다시 읽지 못해도 엑셀을 받고 실패로 알리지 않는다", async () => {
  const f = await opened("받기");
  let failed = 0;
  f.options.fault = call => {
    if (call.method !== "GET" || call.action !== "quality" || !f.calls("participation").length) return;
    failed++;
    return { status: 503, body: { code: "QA_ONCE", message: "QA 일시 저장 장애. 다시 시도해 주세요." } };
  };
  await confirmed(f);
  expect(failed).toBeGreaterThan(0);
  await f.p.waitForTimeout(300);
  expect(await f.p.getByText(reason).filter({ visible: true }).count()).toBe(0);
  expect(await f.p.locator('[role="alert"]').filter({ visible: true }).count()).toBe(0);
});

it("delta 21 §66 · 확정 요청이 한 번 실패한 뒤 다시 눌러 확정해도 참여 기록이 없다는 안내가 남지 않는다", async () => {
  const f = await opened("받기");
  await disclosure(f.p, /^참여·공유·교육 기록과 보존 항목$/u).click();
  await expect.poll(() => f.p.getByText(missing, { exact: true }).count()).toBeGreaterThan(0);
  f.failOnce("confirm");
  const press = async () => {
    await button(f.p, confirm).click();
    const anyway = button(f.p, "이대로 확정하고 받기");
    if (await anyway.waitFor({ timeout: 1500 }).then(() => true, () => false)) await anyway.click();
  };
  await field(f.p, "함께 본 직원 수").fill("3");
  await press();
  await expect.poll(() => f.calls("confirm").map(call => call.status)).toEqual([503]);
  const file = f.p.waitForEvent("download", { timeout: 8000 });
  await press();
  expect(await (await file).failure()).toBeNull();
  expect(f.calls("confirm").map(call => call.status)).toEqual([503, 200]);
  expect(f.calls("participation").map(call => call.status)).toEqual([201]);
  await expect.poll(() => f.p.getByText(missing, { exact: true }).count()).toBe(0);
});
