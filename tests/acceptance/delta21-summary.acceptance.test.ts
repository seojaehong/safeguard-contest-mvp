import { expect, it } from "vitest";
import { browserTests, button, defaults, direct, disclosure, field, openCycle, rowCard, site, title } from "./helpers/delta11";
import { button as key, card, decide, due, nav, owner, risk, sheet, workspace } from "./one-path-fixture";

const browser = browserTests();
const setup = workspace();
const toggle = "한꺼번에 바꾸기";
const kim = "QA 김담당";
const later = "2027-01-20";
const basic = (n: number, level = "중", fields: Record<string, string> = {}) => {
  const row = { ...risk(n, level), defaultAssignment: true };
  Object.assign(row.fields, fields);
  return row;
};
type Fields = { owner?: string; due?: string };
/** 21항을 그대로 옮긴 셈. 직접 고친 줄까지 모든 줄에서 빈칸을 빼고 가장 많은 값, 같으면 평가표 순서로 뒤쪽 줄의 값. */
function most(rows: { fields: Fields }[], name: keyof Fields) {
  const values = rows.map(row => row.fields[name] ?? "").filter(Boolean);
  const count = (value: string) => values.filter(other => other === value).length;
  const best = Math.max(...values.map(count));
  return values.findLast(value => count(value) === best)!;
}
const wanted = (rows: Parameters<typeof most>[0]) =>
  `맡을 사람 ${most(rows, "owner")} · 기한 ${most(rows, "due").replace(/^\d{4}-0?(\d+)-0?(\d+)$/u, "$1월 $2일")}`;

async function opened(rows: ReturnType<typeof basic>[]) {
  const s = sheet("saved", rows);
  const f = await setup([s]);
  const p = f.p;
  const reopen = async () => {
    await f.open("saved");
    await nav(p).getByRole("button", { name: "정하기", exact: true }).click();
    await decide(p);
  };
  await reopen();
  const top = async () => (await key(p, toggle).locator("..").innerText()).replace(toggle, "").replace(/\s+/gu, " ").trim();
  const apply = key(p, /^\d+줄 바꾸기$/u);
  const input = (name: string) => apply.locator("..").getByLabel(name, { exact: true });
  const same = async (why: string) => {
    await expect.poll(top, { message: why }).toBe(wanted(s.rows as ReturnType<typeof basic>[]));
  };
  const retry = (left: number) => key(p, `저장하지 못한 ${left}줄 다시 넣기`);
  const ready = (left: number) => expect.poll(async () => await retry(left).count() && await retry(left).isEnabled(), { timeout: 12_000 }).toBe(true);
  return { ...f, s, reopen, top, apply, input, same, retry, ready };
}

it("delta 21 §13 · 고치던 줄이 빠진 채 다 넣어도 윗줄은 저장된 줄의 값이고, 다시 열어도 같으며 막지 않는다", async () => {
  const f = await opened([basic(1), basic(2)]);
  await key(f.p, toggle).click();
  await card(f.p, "조리대 화상 02").click();
  // 열어 두기만 한 줄은 함께 바뀐다(39항). 빠지는 것은 고치던 줄이다.
  const own = f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last();
  await own.fill("QA 적다 만 담당");
  await f.input("맡을 사람").fill(kim);
  await f.input("기한").fill(later);
  await expect.poll(() => f.apply.innerText()).toBe("1줄 바꾸기");
  await f.apply.click();
  await expect.poll(() => f.s.rows[0].fields.owner).toBe(kim);
  await f.p.getByText(/1줄을 저장했어요/u).waitFor();
  expect(f.s.rows[1].fields.owner).toBe(owner);
  await own.fill(owner);
  expect(wanted(f.s.rows as ReturnType<typeof basic>[])).toBe(`맡을 사람 ${owner} · 기한 1월 6일`);
  await f.same("저장 직후");
  // 윗줄이 넣은 값과 달라도 적다 만 것이 아니다.
  await key(f.p, "확인하고 받기").click();
  await f.p.getByRole("heading", { name: "평가표가 준비됐어요", exact: true }).waitFor();
  expect(await f.p.getByText(/적다 만/u).count()).toBe(0);
  await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
  await f.reopen();
  await f.same("다시 연 뒤");
  await key(f.p, toggle).click();
  // 지금 값은 윗줄에만 보이고 칸은 비어 있다(28항).
  expect([await f.input("맡을 사람").inputValue(), await f.input("기한").inputValue()]).toEqual(["", ""]);
});

it.each([
  { label: "앞줄이 낮고 뒷줄이 높음", levels: ["하", "상"], failed: "assessments/line-1" },
  { label: "앞줄이 높고 뒷줄이 낮음", levels: ["상", "하"], failed: "assessments/line-2" },
])("delta 21 §13 · 화면 순서와 평가표 순서가 달라도 절반만 저장한 윗줄은 다시 연 것과 같다 · $label", async ({ levels, failed }) => {
  const f = await opened(levels.map((level, i) => basic(i + 1, level)));
  f.fail(failed, 422);
  await key(f.p, toggle).click();
  await f.input("맡을 사람").fill(kim);
  await f.input("기한").fill(later);
  await f.apply.click();
  await f.ready(1);
  await f.same("저장 직후");
  await key(f.p, "이 줄은 그대로 두기").click();
  await f.same("그대로 둔 뒤");
  const shown = await f.top();
  await f.reopen();
  await expect.poll(f.top).toBe(shown);
});

it("delta 21 §13 · 다시 넣기를 모두 성공하면 앞서 저장한 기한까지 윗줄에 보이고 받기를 막지 않는다", async () => {
  const f = await opened([basic(1), basic(2, "중", { owner: kim, due: later })]);
  await f.same("열었을 때");
  // 기한이 바뀌는 둘째 줄은 처음에 저장되고, 사람만 바뀌는 첫 줄이 다시 넣기에 남는다.
  f.fail("assessments/line-1", 422);
  await key(f.p, toggle).click();
  await f.input("맡을 사람").fill("QA 셋째 담당");
  await f.input("기한").fill(due);
  await f.apply.click();
  await f.ready(1);
  await f.same("한 줄 저장한 뒤");
  await f.retry(1).click();
  await expect.poll(() => f.retry(1).count()).toBe(0);
  await f.same("다시 넣은 뒤");
  expect(await f.top()).toBe("맡을 사람 QA 셋째 담당 · 기한 1월 6일");
  await key(f.p, "확인하고 받기").click();
  await f.p.getByRole("heading", { name: "평가표가 준비됐어요", exact: true }).waitFor();
  await f.reopen();
  await f.same("다시 연 뒤");
});

it("delta 21 §13 · 맡을 사람과 기한이 따로 바뀌는 다섯 줄에서 단계마다 저장된 줄과 같다", async () => {
  const f = await opened([basic(1), basic(2), basic(3, "중", { due: later }), basic(4, "중", { due: "2027-01-08" }), basic(5, "중", { due: "2027-01-09" })]);
  await f.same("열었을 때");
  f.fail("assessments/line-3", 422);
  f.fail("assessments/line-4", 422, 422);
  f.fail("assessments/line-5", 422, 422);
  await key(f.p, toggle).click();
  await f.input("맡을 사람").fill(kim);
  await f.input("기한").fill(later);
  await f.apply.click();
  await f.ready(3);
  await f.same("두 줄 저장");
  await f.retry(3).click();
  await f.ready(2);
  await f.same("세 줄째 저장");
  expect(await f.top()).toBe(`맡을 사람 ${kim} · 기한 1월 20일`);
  await key(f.p, "이 줄은 그대로 두기").click();
  await f.same("그대로 둔 뒤");
  await f.reopen();
  await f.same("다시 연 뒤");
});

it("delta 21 §21 · 직접 고친 줄도 세어 가장 많은 값이 보인다", async () => {
  const f = await opened([basic(1), basic(2, "중", { owner: kim }), { ...risk(3), defaultAssignment: false, fields: { ...risk(3).fields, owner: "QA 직접 담당" } },
    { ...risk(4), defaultAssignment: false, fields: { ...risk(4).fields, owner: "QA 직접 담당" } }]);
  await f.same("열었을 때");
  expect(await f.top()).toBe("맡을 사람 QA 직접 담당 · 기한 1월 6일");
});

it("delta 21 §13 · 실제 원장에서 새 위험은 저장 직후와 다시 연 뒤 모두 윗줄에 보이는 사람과 기한을 받는다", async () => {
  const f = await browser();
  const id = await f.make({ ...direct, customJob: "QA 첫 일" });
  const second = "QA 둘째 줄 끼임";
  for (const hazard of ["QA 첫 줄 베임", second]) await f.post("assessments", { cycleId: id, defaultAssignment: true, scale: { riskLevel: "중" },
    fields: { process: "QA 둘째 일", hazard, controlMeasure: "QA 덮개", owner: defaults.owner, due: defaults.due } });
  await openCycle(f.p, id);
  const top = async () => (await button(f.p, toggle).locator("..").innerText()).replace(toggle, "").replace(/\s+/gu, " ").trim();
  await button(f.p, toggle).click();
  const card = rowCard(f.p, second);
  if (!(await card.isVisible())) await button(f.p, "모두 펼치기").click();
  await card.click();
  // 고치던 줄만 빠진다(39항). 바꾼 뒤 되돌린다.
  const own = f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last();
  await own.fill("QA 적다 만 담당");
  const apply = button(f.p, /^\d+줄 바꾸기$/u);
  await apply.locator("..").getByLabel("맡을 사람", { exact: true }).fill("QA 박담당");
  await apply.locator("..").getByLabel("기한", { exact: true }).fill(later);
  await expect.poll(() => apply.innerText()).toBe("1줄 바꾸기");
  await apply.click();
  await expect.poll(async () => (await f.rows(id)).filter(row => row.fields.owner === "QA 박담당").length).toBe(1);
  await own.fill(defaults.owner);
  await expect.poll(() => apply.innerText()).toMatch(/^[01]줄 바꾸기$/u);
  const add = async (hazard: string) => {
    const before = await top();
    const stored = await f.rows(id) as Parameters<typeof most>[0];
    expect(before, hazard).toBe(wanted(stored));
    const values = [most(stored, "owner"), most(stored, "due")];
    const panel = disclosure(f.p, "위험 더하기");
    if (!(await panel.locator("..").evaluate(element => (element as HTMLDetailsElement).open))) await panel.click();
    await field(f.p, "일").fill("QA 새 일");
    await field(f.p, "위험").fill(hazard);
    await field(f.p, "대책").fill("QA 통로 표시");
    await button(f.p, "더하기").click();
    await expect.poll(async () => (await f.rows(id)).some(row => row.fields.hazard === hazard)).toBe(true);
    const row = (await f.rows(id)).find(item => item.fields.hazard === hazard)!;
    expect([row.fields.owner, row.fields.due], hazard).toEqual(values);
    await expect.poll(top, { message: "더한 뒤" }).toBe(wanted(await f.rows(id) as Parameters<typeof most>[0]));
  };
  await add("QA 저장 직후 넘어짐");
  await openCycle(f.p, id);
  await title(f.p, "정하기").waitFor();
  await add("QA 다시 연 뒤 넘어짐");
  await expect.poll(() => site(f.p).isEnabled()).toBe(true);
});
