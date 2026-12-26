import { expect, it } from "vitest";
import { button, decide, due, field, finish, nav, owner, risk, sheet, workspace } from "./one-path-fixture";

const setup = workspace();
const toggle = "한꺼번에 바꾸기";
const kim = "QA 김담당";
const park = "QA 박담당";

// 아스트라 7차 3-1, 솔 7차 7번. 첫 줄만 저장하고 멈춘 뒤 담당자를 고치려 한다.
it.each(["다시 넣기", "그대로 두고 다시 바꾸기"])("delta 18 §5 · 저장하지 못한 줄이 있으면 담당자·기한 칸이 잠기고 보이는 값만 저장된다 → %s", async way => {
  const s = sheet("locked", [1, 2, 3].map(number => ({ ...risk(number), defaultAssignment: true })));
  const f = await setup([s]);
  await f.open("locked");
  await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
  await decide(f.p);
  await button(f.p, toggle).click();
  const apply = button(f.p, /^\d+줄 바꾸기$/u);
  const panel = apply.locator("..");
  const person = panel.getByLabel("맡을 사람", { exact: true }), deadline = panel.getByLabel("기한", { exact: true });
  const owners = () => s.rows.map(row => row.fields.owner);
  const dates = () => s.rows.map(row => row.fields.due);
  const newDue = "2027-01-20";
  await person.fill(kim);
  await deadline.fill(newDue);
  await expect.poll(() => apply.innerText()).toBe("3줄 바꾸기");
  await f.p.clock.pauseAt(new Date(await f.p.evaluate(() => Date.now() + 1_000)));
  try {
    await apply.evaluate(element => (element as HTMLButtonElement).click());
    await f.p.getByText("3줄 중 1줄 저장했어요.", { exact: true }).waitFor();
    await button(f.p, "저장 멈추기").evaluate(element => (element as HTMLButtonElement).click());
    await f.p.clock.runFor(350);
  } finally {
    await f.p.clock.resume();
  }
  const retry = button(f.p, "저장하지 못한 2줄 다시 넣기");
  await expect.poll(() => retry.isEnabled()).toBe(true);
  expect(owners()).toEqual([kim, owner, owner]);
  const lockedValues = async () => {
    expect(await person.isDisabled()).toBe(true);
    expect(await deadline.isDisabled()).toBe(true);
    expect([await person.inputValue(), await deadline.inputValue()]).toEqual([kim, newDue]);
  };
  await lockedValues();
  // 접었다 펴도 다시 넣을 값이 그대로 보인다.
  await button(f.p, toggle).click();
  await button(f.p, toggle).click();
  await lockedValues();

  if (way === "다시 넣기") {
    await retry.click();
    await retry.waitFor({ state: "hidden" });
    expect(owners()).toEqual([kim, kim, kim]);
    expect(dates()).toEqual([newDue, newDue, newDue]);
    // 다 저장하면 칸이 다시 빈다(delta_21 28항).
    expect([await person.inputValue(), await deadline.inputValue()]).toEqual(["", ""]);
  } else {
    await button(f.p, "이 줄은 그대로 두기").click();
    await retry.waitFor({ state: "hidden" });
    expect(owners()).toEqual([kim, owner, owner]);
    expect(dates()).toEqual([newDue, due, due]);
    expect(await person.isEnabled()).toBe(true);
    expect(await deadline.isEnabled()).toBe(true);
    await person.fill(park);
    await apply.click();
    await expect.poll(owners).toEqual([park, park, park]);
  }
  await expect.poll(() => person.isEnabled()).toBe(true);
  await button(f.p, "확인하고 받기").click();
  await finish(f.p);
  expect(await field(f.p, "맡을 사람").count()).toBe(0);
});
