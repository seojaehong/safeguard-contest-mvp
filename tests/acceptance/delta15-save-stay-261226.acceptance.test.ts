import type { Locator, Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, disclosure, edit, field, openCycle, restaurant, rowCard } from "./helpers/delta11";

// 261226 — 저장하는 동안 다른 곳으로 옮겼으면 끝난 뒤 초점과 화면을 빼앗지 않는다. 저장 응답은 시험이 풀어 줄 때까지 붙잡는다.
const browser = browserTests();
const save = "저장하고 다음 줄", criteria = "위험성 기준 바꾸기";
const patch = /^assessments\//u;
const focused = (target: Locator) => target.evaluateAll(items => items.some(item => item === document.activeElement || item.contains(document.activeElement)));
const levels = (rows: { id: string; scale: Record<string, unknown>; acceptable: string }[]) => rows.map(row => [row.id, row.scale, row.acceptable]);

async function opened(at = 0) {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id);
  const rows = await f.rows(id);
  expect(rows.length).toBeGreaterThan(2);
  await edit(f.p, rows[0]);
  // 화면에 놓인 차례대로 줄을 본다.
  const shown = await f.p.getByRole("article").evaluateAll(items => items.map(item => item.id.replace("first-risk-", "")));
  expect(shown).toHaveLength(rows.length);
  const ordered = shown.map(key => rows.find(row => row.id === key)!);
  const row = ordered.at(at)!, card = (item = row) => rowCard(f.p, item.fields.hazard);
  const owner = await edit(f.p, row);
  await owner.fill("QA 저장한 담당");
  /** 저장을 누르고 요청이 붙잡힌 때에 돌아온다. release 를 부르면 응답하고 화면이 풀릴 때까지 기다린다. */
  async function hold(status = 200) {
    const gate = Promise.withResolvers<void>();
    let held = 0;
    f.options.fault = async call => {
      if (call.method !== "PATCH" || !patch.test(call.action)) return;
      held++;
      await gate.promise;
      return status === 200 ? undefined : { status, body: { code: "QA", message: "QA 저장 장애" } };
    };
    const before = f.calls(patch, "PATCH").length;
    await button(f.p, save).click();
    await expect.poll(() => held).toBe(1);
    await expect.poll(() => card().isDisabled()).toBe(true);
    return async () => {
      gate.resolve();
      await expect.poll(() => f.calls(patch, "PATCH").slice(before).map(call => call.status)).toEqual([status]);
      await expect.poll(() => button(f.p, "한꺼번에 바꾸기").isEnabled()).toBe(true);
      await f.p.waitForTimeout(400);
      f.options.fault = undefined;
    };
  }
  return { ...f, id, ordered, row, card, owner, hold };
}
const summary = (p: Page) => disclosure(p, criteria);
const panel = (p: Page) => p.locator("details").filter({ has: p.locator("summary", { hasText: criteria }) });
const top = (target: Locator) => target.evaluate(item => Math.round(item.getBoundingClientRect().top));

it.each(["누름", "자판"])("1 저장 중 「위험성 기준 바꾸기」를 열면(%s) 끝난 뒤에도 연 칸이 화면 안에 있고 초점이 그대로다", async way => {
  const f = await opened();
  const release = await f.hold();
  if (way === "누름") await summary(f.p).click(); else await summary(f.p).press("Enter");
  expect(await panel(f.p).evaluate(item => (item as HTMLDetailsElement).open)).toBe(true);
  expect(await focused(summary(f.p))).toBe(true);
  await release();
  expect(await focused(summary(f.p)), "초점").toBe(true);
  expect(await panel(f.p).evaluate(item => (item as HTMLDetailsElement).open)).toBe(true);
  const at = await top(summary(f.p));
  expect(at >= 0 && at < await f.p.evaluate(() => innerHeight), "연 칸 자리 " + at).toBe(true);
  expect(await f.card(f.ordered[1]).getAttribute("aria-expanded")).toBe("false");
  expect((await f.rows(f.id)).find(row => row.id === f.row.id)?.fields.owner).toBe("QA 저장한 담당");
});

it("2 저장 중 묶음 머리글을 눌러 접으면 끝난 뒤 다시 펼쳐지지 않는다", async () => {
  const f = await opened();
  const head = button(f.p, new RegExp("^" + f.row.fields.process + " · 위험", "u"));
  const release = await f.hold();
  await head.click();
  expect(await head.getAttribute("aria-expanded")).toBe("false");
  await release();
  expect(await head.getAttribute("aria-expanded")).toBe("false");
  expect(await f.p.getByRole("article").filter({ visible: true }).count()).toBe(0);
  expect((await f.rows(f.id)).find(row => row.id === f.row.id)?.fields.owner).toBe("QA 저장한 담당");
});

it("3 저장 중 아무것도 누르지 않으면 다음 줄이 열리고 초점이 그 줄로 간다", async () => {
  const f = await opened();
  await (await f.hold())();
  expect(await f.card().getAttribute("aria-expanded")).toBe("false");
  expect(await f.card(f.ordered[1]).getAttribute("aria-expanded")).toBe("true");
  expect(await focused(f.p.locator("#first-risk-" + f.ordered[1].id))).toBe(true);
});

it("3 마지막 줄을 저장하면 「확인하고 받기」로 간다", async () => {
  const f = await opened(-1);
  await (await f.hold())();
  expect(await f.p.getByRole("article").getByRole("button", { expanded: true }).count()).toBe(0);
  expect(await focused(button(f.p, "확인하고 받기"))).toBe(true);
});

it("4 저장이 실패하면 적은 값이 남고, 다시 저장하면 앞서 다른 곳을 눌렀어도 다음 줄이 열린다", async () => {
  const f = await opened();
  const release = await f.hold(503);
  await summary(f.p).click();
  await release();
  expect(await f.card().getAttribute("aria-expanded")).toBe("true");
  expect(await field(f.p, "맡을 사람").inputValue()).toBe("QA 저장한 담당");
  expect((await f.rows(f.id)).find(row => row.id === f.row.id)?.fields.owner).toBe(f.row.fields.owner);
  await (await f.hold())();
  expect((await f.rows(f.id)).find(row => row.id === f.row.id)?.fields.owner).toBe("QA 저장한 담당");
  expect(await f.card().getAttribute("aria-expanded")).toBe("false");
  expect(await f.card(f.ordered[1]).getAttribute("aria-expanded")).toBe("true");
});

it.each(["ArrowDown", "ArrowUp"])("5 저장 중 기준 칸을 연 뒤 저장이 끝나자마자 %s 를 눌러도 어느 줄의 위험성도 바뀌지 않는다", async key => {
  const f = await opened();
  const before = levels(await f.rows(f.id));
  const release = await f.hold();
  await summary(f.p).click();
  await release();
  for (let n = 0; n < 3; n++) await f.p.keyboard.press(key);
  await f.p.waitForTimeout(300);
  expect(await f.p.getByRole("article").getByText("미저장", { exact: true }).count(), "고치지 않은 줄의 미저장 표시").toBe(0);
  // 사용자가 이어서 저장하더라도 다음 줄의 값은 그대로여야 한다.
  await edit(f.p, f.ordered[1]);
  const next = await field(f.p, "맡을 사람");
  await next.fill("QA 다음 담당");
  await button(f.p, save).click();
  await expect.poll(() => f.calls(patch, "PATCH").filter(call => call.status === 200)).toHaveLength(2);
  const after = await f.rows(f.id);
  expect(after.find(row => row.id === f.ordered[1].id)?.fields.owner).toBe("QA 다음 담당");
  expect(levels(after)).toEqual(before);
});
