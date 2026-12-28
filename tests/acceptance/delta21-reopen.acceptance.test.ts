import { expect, it } from "vitest";
import { browserTests, button, openCycle, proposal, restaurant, type Json } from "./helpers/delta11";
import { chooseCarrySite, seedCarry } from "./helpers/delta15-carry";
import { choices, openJobs } from "./helpers/delta17-proposal";
import { codesOf, ledger, nameOf } from "./helpers/delta18-marks";
import { button as key, decide, due, nav, owner, risk, sheet, workspace } from "./one-path-fixture";

const browser = browserTests();
const setup = workspace();
const toggle = "한꺼번에 바꾸기";
const kim = "QA 김담당";
const park = "QA 박담당";
const newDue = "2027-01-20";
const before = `맡을 사람 ${owner} · 기한 1월 6일`;
const after = `맡을 사람 ${kim} · 기한 1월 20일`;
const selection = { business: "20007", typeId: "paste" };

async function jobs() {
  const options = (await ledger().menu(selection))!;
  const option = options.find(item => item.twins?.includes("T01438"));
  expect(option, "T01438 과 이름이 같은 처음 일").toBeDefined();
  expect(codesOf(option!)).toEqual(["T00123"]);
  return { name: nameOf(option!), all: options.flatMap(codesOf) };
}
async function sendAll(answers: string[]) {
  const f = await browser();
  await seedCarry(f.p, { ...selection, jobs: answers } as Json);
  await chooseCarrySite(f.p, f.scope.siteId);
  await proposal(f.p).waitFor();
  await openJobs(f);
  const next = async () => {
    const count = f.calls("first-time-preview").length;
    await button(f.p, "다음").click();
    await expect.poll(() => f.calls("first-time-preview").length).toBe(count + 1);
    await proposal(f.p).waitFor();
    return [...(f.calls("first-time-preview").at(-1)!.body.answers as { jobs: string[] }).jobs].sort();
  };
  return { f, next };
}

it.each([
  { label: "처음 일과 추가 일", old: ["T00123", "T01438"] },
  { label: "추가 일만", old: ["T01438"] },
])("delta 21 §3 · 옛 답에 $label 이 켜져 있으면 「다 해요」를 눌러도 추가 일이 남는다", async ({ old }) => {
  const { name, all } = await jobs();
  const { f, next } = await sendAll(old);
  await button(f.p, "다 해요").click();
  expect(await choices(f.p).getByRole("checkbox", { name, exact: true }).isChecked()).toBe(true);
  expect(await next()).toEqual([...new Set([...all, "T01438"])].sort());
});

it("delta 21 §3 · 새로 고를 때의 「다 해요」는 전과 같이 추가 일을 넣지 않는다", async () => {
  const { name, all } = await jobs();
  expect(all).not.toContain("T01438");
  const { f, next } = await sendAll(["T00119"]);
  await button(f.p, "다 해요").click();
  expect(await next()).toEqual([...all].sort());
  // 옛 답에서 뺀 뒤 다시 모두 켜도 되살아나지 않는다.
  const again = await sendAll(["T00123", "T01438", "T00119"]);
  await choices(again.f.p).getByRole("checkbox", { name, exact: true }).setChecked(false);
  await button(again.f.p, "다 해요").click();
  expect(await again.next()).toEqual([...all].sort());
});

const line = (p: Parameters<typeof key>[0]) => async () =>
  (await key(p, toggle).locator("..").innerText()).replace(toggle, "").replace(/\s+/gu, " ").trim();
async function opened(id: string, rows: ReturnType<typeof risk>[]) {
  const s = sheet(id, rows);
  const f = await setup([s]);
  const open = async () => {
    await f.open(id);
    await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
    await decide(f.p);
  };
  await open();
  return { ...f, s, reopen: open, top: line(f.p) };
}
const basic = (n: number, fields: Record<string, string> = {}) => {
  const row = { ...risk(n), defaultAssignment: true };
  Object.assign(row.fields, fields);
  return row;
};

it.each([
  { total: 3, saved: 1, top: before }, { total: 3, saved: 2, top: after },
  { total: 4, saved: 2, top: before }, { total: 5, saved: 3, top: after },
])("delta 21 §13 · $total줄 가운데 $saved줄에서 저장을 멈추고 다시 열어도 윗줄은 $top", async ({ total, saved, top }) => {
  const f = await opened("stop", Array.from({ length: total }, (_, i) => basic(i + 1)));
  await key(f.p, toggle).click();
  const apply = key(f.p, /^\d+줄 바꾸기$/u);
  const panel = apply.locator("..");
  await panel.getByLabel("맡을 사람", { exact: true }).fill(kim);
  await panel.getByLabel("기한", { exact: true }).fill(newDue);
  await expect.poll(() => apply.innerText()).toBe(total + "줄 바꾸기");
  await f.p.clock.pauseAt(new Date(await f.p.evaluate(() => Date.now() + 1_000)));
  try {
    await apply.evaluate(element => (element as HTMLButtonElement).click());
    for (let done = 1; done <= saved; done++) {
      await expect.poll(async () => {
        if (await f.p.getByText(`${total}줄 중 ${done}줄 저장했어요.`, { exact: true }).count()) return true;
        await f.p.clock.runFor(50);
        return false;
      }, { interval: 60, timeout: 10_000 }).toBe(true);
    }
    await key(f.p, "저장 멈추기").evaluate(element => (element as HTMLButtonElement).click());
    await f.p.clock.runFor(350);
  } finally { await f.p.clock.resume(); }
  await key(f.p, `저장하지 못한 ${total - saved}줄 다시 넣기`).waitFor();
  expect(f.s.rows.map(row => row.fields.owner)).toEqual(f.s.rows.map((_, i) => i < saved ? kim : owner));
  expect(await f.top(), "멈춘 직후").toBe(top);
  await f.reopen();
  await expect.poll(f.top, { message: "다시 연 뒤" }).toBe(top);
});

it.each([
  { label: "가장 많은 값", rows: () => [basic(1), basic(2, { owner: kim, due: newDue }), basic(3)], top: before },
  { label: "같으면 뒤쪽 줄의 값", rows: () => [basic(1), basic(2, { owner: kim, due: newDue })], top: after },
  { label: "같으면 뒤쪽 줄의 값(섞인 차례)", rows: () => [basic(1, { owner: kim }), basic(2), basic(3), basic(4, { owner: kim })], top: `맡을 사람 ${kim} · 기한 1월 6일` },
  { label: "사람과 기한을 따로 센다", rows: () => [basic(1, { due: newDue }), basic(2, { owner: kim, due: newDue }), basic(3)], top: `맡을 사람 ${owner} · 기한 1월 20일` },
  { label: "직접 고친 줄도 센다(21항)", rows: () => [basic(1), { ...risk(2), fields: { ...risk(2).fields, owner: kim, due: newDue } }, { ...risk(3), fields: { ...risk(3).fields, owner: kim, due: newDue } }], top: after },
])("delta 21 §13 · 열었을 때 윗줄 · $label", async ({ rows, top }) => {
  const f = await opened("shown", rows());
  await expect.poll(f.top).toBe(top);
});

it("delta 21 §13 · 실제 원장에서 일괄 저장을 멈춘 뒤 다시 열어도 멈춘 직후와 같다", async () => {
  const f = await browser();
  const id = await f.make(restaurant);
  await openCycle(f.p, id);
  const top = line(f.p);
  const first = await top();
  await button(f.p, toggle).click();
  const apply = button(f.p, /^\d+줄 바꾸기$/u);
  await apply.locator("..").getByLabel("맡을 사람", { exact: true }).fill(park);
  await expect.poll(() => apply.isEnabled()).toBe(true);
  expect(Number(/^\d+/u.exec(await apply.innerText())![0])).toBeGreaterThan(4);
  await apply.click();
  await expect.poll(async () => (await f.rows(id)).filter(row => row.fields.owner === park).length, { timeout: 8_000 }).toBeGreaterThanOrEqual(2);
  await button(f.p, "저장 멈추기").click();
  await button(f.p, /^저장하지 못한 \d+줄 다시 넣기$/u).waitFor();
  // 멈추기까지 몇 줄이 저장됐는지는 기계 빠르기에 달렸다. 저장된 모든 줄에서 21항대로 센다(가장 많은 값, 같으면 평가표 뒤쪽 줄).
  const owners = (await f.rows(id)).map(row => row.fields.owner).filter(Boolean);
  const count = (name: string) => owners.filter(other => other === name).length;
  const most = Math.max(...owners.map(count));
  const wanted = first.replace("QA 김담당", owners.findLast(name => count(name) === most)!);
  expect(await top()).toBe(wanted);
  await f.p.reload();
  await openCycle(f.p, id);
  await expect.poll(top).toBe(wanted);
});

it("delta 21 §13 · 「다시 넣기」로 새 값의 줄이 더 많아질 때 윗줄이 바뀐다", async () => {
  const f = await opened("retry", [1, 2, 3, 4].map(n => basic(n)));
  f.fail("assessments/line-2", 422);
  f.fail("assessments/line-3", 422, 422);
  f.fail("assessments/line-4", 422, 422, 422);
  await key(f.p, toggle).click();
  const apply = key(f.p, /^\d+줄 바꾸기$/u), panel = apply.locator("..");
  await panel.getByLabel("맡을 사람", { exact: true }).fill(kim);
  await panel.getByLabel("기한", { exact: true }).fill(newDue);
  await apply.click();
  const retry = (left: number) => key(f.p, `저장하지 못한 ${left}줄 다시 넣기`);
  await expect.poll(() => retry(3).isEnabled()).toBe(true);
  expect(await f.top(), "새 값 1줄, 앞 값 3줄").toBe(before);
  await retry(3).click();
  await expect.poll(async () => await retry(2).count() && await retry(2).isEnabled()).toBe(true);
  expect(await f.top(), "새 값 2줄, 앞 값 2줄").toBe(before);
  await retry(2).click();
  await expect.poll(async () => await retry(1).count() && await retry(1).isEnabled()).toBe(true);
  expect(await f.top(), "새 값 3줄, 앞 값 1줄").toBe(after);
  await f.reopen();
  await expect.poll(f.top, { message: "다시 연 뒤" }).toBe(after);
});

it("delta 21 §13 · 새로 누른 「바꾸기」가 한 줄만 저장되면 윗줄은 가장 많은 앞 값 그대로다", async () => {
  const f = await opened("fresh", [1, 2, 3, 4].map(n => basic(n)));
  f.fail("assessments/line-4", 422);
  await key(f.p, toggle).click();
  const apply = key(f.p, /^\d+줄 바꾸기$/u), panel = apply.locator("..");
  const person = panel.getByLabel("맡을 사람", { exact: true });
  await person.fill(kim);
  await apply.click();
  await expect.poll(async () => await key(f.p, "저장하지 못한 1줄 다시 넣기").count()).toBe(1);
  await key(f.p, "이 줄은 그대로 두기").click();
  const first = `맡을 사람 ${kim} · 기한 1월 6일`;
  await expect.poll(f.top).toBe(first);
  for (const n of [2, 3, 4]) f.fail("assessments/line-" + n, 422);
  await person.fill("QA 박담당");
  await apply.click();
  await expect.poll(async () => await key(f.p, "저장하지 못한 3줄 다시 넣기").count()).toBe(1);
  expect(await f.top(), "새 값 1줄").toBe(first);
});

it("delta 21 §9 · 모든 칸이 켜져 있고 빠진 것이 추가 일뿐이면 「선택 풀기」가 보인다", async () => {
  const { all } = await jobs();
  // 새로 모두 고른 답, 추가 일까지 켜진 옛 답, 처음 일 대신 추가 일만 켜진 옛 답.
  for (const answers of [all, [...all, "T01438"], [...all.filter(code => code !== "T00123"), "T01438"]]) {
    const { f } = await sendAll(answers);
    const boxes = choices(f.p).getByRole("checkbox");
    for (const box of await boxes.all()) expect(await box.isChecked()).toBe(true);
    expect(await button(f.p, "선택 풀기").count()).toBe(1);
    expect(await button(f.p, "다 해요").count()).toBe(0);
    await button(f.p, "선택 풀기").click();
    for (const box of await boxes.all()) expect(await box.isChecked()).toBe(false);
    expect(await button(f.p, "다 해요").count()).toBe(1);
  }
  // 「다 해요」를 누른 뒤에도 추가 일이 남은 채 「선택 풀기」로 바뀐다.
  const { f } = await sendAll(["T00123", "T01438"]);
  await button(f.p, "다 해요").click();
  expect(await button(f.p, "선택 풀기").count()).toBe(1);
  // 한 칸이라도 꺼져 있으면 「다 해요」다.
  const partial = await sendAll(all.filter(code => code !== "T00119"));
  expect(await button(partial.f.p, "다 해요").count()).toBe(1);
  expect(await button(partial.f.p, "선택 풀기").count()).toBe(0);
});

it.each([390, 1280])("delta 21 §11 · %i px 저장하지 못한 줄이 많아도 두 단추가 목록보다 위에 있다", async width => {
  const total = 24;
  const f = await opened("many", Array.from({ length: total }, (_, i) => basic(i + 1, { hazard: "QA 못 넣은 위험 " + (i + 1) })));
  await f.p.setViewportSize({ width, height: 800 });
  for (let n = 1; n <= total; n++) f.fail("assessments/line-" + n, 422);
  await key(f.p, toggle).click();
  const apply = key(f.p, /^\d+줄 바꾸기$/u);
  await apply.locator("..").getByLabel("맡을 사람", { exact: true }).fill(kim);
  await apply.click();
  const retry = key(f.p, `저장하지 못한 ${total}줄 다시 넣기`), keep = key(f.p, "이 줄은 그대로 두기");
  await expect.poll(async () => await retry.count() && await retry.isEnabled(), { timeout: 15_000 }).toBe(true);
  const list = f.p.locator("details").filter({ has: retry });
  const lines = list.getByText(/QA 못 넣은 위험 \d+/u);
  expect(await lines.count()).toBe(total);
  const tops = await lines.evaluateAll(items => items.map(item => item.getBoundingClientRect().top));
  for (const control of [retry, keep]) {
    const box = (await control.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(Math.min(...tops));
  }
  // 위로 옮긴 단추가 그대로 움직인다.
  await keep.click();
  await expect.poll(() => retry.count()).toBe(0);
  expect(f.s.rows.every(row => row.fields.owner === owner)).toBe(true);
}, 40_000);
