import { expect, it } from "vitest";
import { button, decide, due, finish, nav, owner, risk, sheet, workspace } from "./one-path-fixture";

const setup = workspace();
const toggle = "한꺼번에 바꾸기";
const next = "확인하고 받기";
const keep = "이 줄은 그대로 두기";
const kim = "QA 김담당";
const newDue = "2027-01-20";
// delta_20 1항 원문.
const failedNotice = "저장하지 못한 줄이 있어요. 다시 넣거나 「이 줄은 그대로 두기」를 눌러 주세요.";
const typingNotice = "한꺼번에 바꾸던 내용이 남아 있어요. 저장하거나 「한꺼번에 바꾸기」를 눌러 닫아 주세요.";
const before = `맡을 사람 ${owner} · 기한 1월 6일`;
const after = `맡을 사람 ${kim} · 기한 1월 20일`;

async function open(id: string, total: number) {
  const s = sheet(id, Array.from({ length: total }, (_, i) => ({ ...risk(i + 1), defaultAssignment: true })));
  const f = await setup([s]);
  await f.open(id);
  await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
  await decide(f.p);
  await button(f.p, toggle).click();
  const apply = button(f.p, /^\d+줄 바꾸기$/u);
  const panel = apply.locator("..");
  // 윗줄은 「한꺼번에 바꾸기」 단추와 한 줄에 있다. 단추 글자는 빼고 읽는다.
  const top = async () => (await button(f.p, toggle).locator("..").innerText()).replace(toggle, "").replace(/\s+/gu, " ").trim();
  const seen = (message: string) => f.p.getByText(message, { exact: true }).filter({ visible: true }).count();
  return { ...f, s, apply, top, seen,
    person: panel.getByLabel("맡을 사람", { exact: true }), deadline: panel.getByLabel("기한", { exact: true }) };
}
type Opened = Awaited<ReturnType<typeof open>>;

/** 받기를 눌러도 정하기에 남고, 안내는 맞는 문구 하나만 보인다. */
async function blocked(f: Opened, shown: string, hidden: string) {
  await button(f.p, next).click();
  await expect.poll(() => f.seen(shown)).toBe(1);
  expect(await f.seen(hidden)).toBe(0);
  await decide(f.p);
  expect(await f.p.getByRole("heading", { name: "평가표가 준비됐어요", exact: true }).count()).toBe(0);
}

it.each([
  { total: 3, failed: 1, top: after, way: "그대로 두기" },
  { total: 3, failed: 1, top: after, way: "다시 넣기" },
  { total: 4, failed: 2, top: before, way: "그대로 두기" },
  { total: 4, failed: 2, top: before, way: "다시 넣기" },
  { total: 3, failed: 2, top: before, way: "그대로 두기" },
  { total: 3, failed: 2, top: before, way: "다시 넣기" },
  { total: 2, failed: 2, top: before, way: "그대로 두기" },
])("delta 20 §1, delta 21 §13 · $total줄 가운데 $failed줄 저장 실패 → 윗줄 $top → 받기 안내 → $way", async ({ total, failed, top, way }) => {
  const f = await open("partial", total);
  expect(await f.top()).toBe(before);
  const saved = total - failed;
  for (let n = saved + 1; n <= total; n++) f.fail("assessments/line-" + n, 422);
  await f.person.fill(kim);
  await f.deadline.fill(newDue);
  await f.apply.click();
  const retry = button(f.p, `저장하지 못한 ${failed}줄 다시 넣기`);
  await expect.poll(() => retry.isEnabled()).toBe(true);
  const owners = () => f.s.rows.map(row => row.fields.owner);
  const dates = () => f.s.rows.map(row => row.fields.due);
  const partial = <T,>(changed: T, old: T) => f.s.rows.map((_, i) => i < saved ? changed : old);
  expect(owners()).toEqual(partial(kim, owner));
  expect(await f.top()).toBe(top);

  await blocked(f, failedNotice, typingNotice);
  // 양식을 접어도 저장하지 못한 줄은 남아 있다.
  await button(f.p, toggle).click();
  await blocked(f, failedNotice, typingNotice);
  await button(f.p, toggle).click();
  expect(await f.top()).toBe(top);

  if (way === "그대로 두기") {
    await button(f.p, keep).click();
    await retry.waitFor({ state: "hidden" });
    expect(await f.top()).toBe(top);
    expect(owners()).toEqual(partial(kim, owner));
    expect(dates()).toEqual(partial(newDue, due));
  } else {
    await retry.click();
    await retry.waitFor({ state: "hidden" });
    await expect.poll(f.top).toBe(after);
    expect(owners()).toEqual(Array(total).fill(kim));
    expect(dates()).toEqual(Array(total).fill(newDue));
  }
  await button(f.p, next).click();
  await finish(f.p);
  expect(await f.seen(failedNotice)).toBe(0);
});

it("delta 20 §1 · 입력만 바꾸고 저장하지 않은 때의 안내는 그대로다", async () => {
  const f = await open("typing", 3);
  await f.person.fill(kim);
  await blocked(f, typingNotice, failedNotice);
  expect(f.patches()).toEqual([]);
  await button(f.p, toggle).click();
  await button(f.p, next).click();
  await finish(f.p);
});
