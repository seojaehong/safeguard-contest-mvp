import { expect, it } from "vitest";
import { button, card, decide, field, finish, nav, owner, risk, sheet, workspace } from "./one-path-fixture";

const setup = workspace();
const toggle = "한꺼번에 바꾸기";
const next = "확인하고 받기";
const newOwner = "QA 새 담당";

async function threeRows(id: string) {
  const s = sheet(id, [1, 2, 3].map(number => ({ ...risk(number), defaultAssignment: true })));
  const f = await setup([s]);
  await f.open(id);
  await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
  await decide(f.p);
  await button(f.p, toggle).click();
  const apply = button(f.p, /^\d+줄 바꾸기$/u);
  const input = apply.locator("..").getByLabel("맡을 사람", { exact: true });
  const openSecond = () => card(f.p, s.rows[1].fields.hazard).click();
  const owners = () => s.rows.map(row => row.fields.owner);
  return { ...f, apply, input, openSecond, owners, s };
}

it.each(["다시 넣기", "그대로 두기"])("delta 17 §2 · 첫 줄 저장 후 멈춤 → 둘째 카드 열기 → 일반 변경 차단 → %s", async resolution => {
  const f = await threeRows("stop");
  await f.input.fill(newOwner);
  await expect.poll(() => f.apply.innerText()).toBe("3줄 바꾸기");
  // Hold the next write's throttle until the first saved row is visible and Stop is pressed.
  await f.p.clock.pauseAt(new Date(await f.p.evaluate(() => Date.now() + 1_000)));
  try {
    await f.apply.evaluate(element => (element as HTMLButtonElement).click());
    await f.p.getByText("3줄 중 1줄 저장했어요.", { exact: true }).waitFor();
    expect(f.owners()).toEqual([newOwner, owner, owner]);
    await button(f.p, "저장 멈추기").evaluate(element => (element as HTMLButtonElement).click());
    await f.p.clock.runFor(350);
  } finally {
    await f.p.clock.resume();
  }
  const retry = button(f.p, "저장하지 못한 2줄 다시 넣기");
  await expect.poll(() => retry.isEnabled()).toBe(true);
  await f.openSecond();
  // 열어 두기만 한 둘째 줄도 대상에 센다(delta_21 39항).
  expect(await f.apply.innerText()).toBe("2줄 바꾸기");
  expect(await f.apply.isDisabled()).toBe(true);
  await f.apply.evaluate(element => (element as HTMLButtonElement).click());
  expect(f.patches().map(call => call.path)).toEqual(["assessments/line-1"]);
  await button(f.p, next).click();
  await decide(f.p);
  await button(f.p, toggle).click();
  expect(await retry.isVisible()).toBe(true);
  await button(f.p, next).click();
  await decide(f.p);
  expect(f.owners()).toEqual([newOwner, owner, owner]);

  if (resolution === "다시 넣기") {
    await retry.click();
    await retry.waitFor({ state: "hidden" });
    expect(f.owners()).toEqual([newOwner, newOwner, newOwner]);
    expect(f.patches().map(call => call.path)).toEqual(["assessments/line-1", "assessments/line-2", "assessments/line-3"]);
  } else {
    await button(f.p, "이 줄은 그대로 두기").click();
    await retry.waitFor({ state: "hidden" });
    expect(f.owners()).toEqual([newOwner, owner, owner]);
    expect(f.patches()).toHaveLength(1);
  }
  await button(f.p, next).click();
  await finish(f.p);
});

it("delta 16 §4 · 실패 카드 편집 중에는 재시도 목록에 남고, 되돌린 뒤에는 열린 카드도 저장", async () => {
  const f = await threeRows("dirty");
  f.fail("assessments/line-2", 422);
  await f.input.fill(newOwner);
  await f.apply.click();
  const retry = button(f.p, "저장하지 못한 1줄 다시 넣기");
  await expect.poll(() => retry.isEnabled()).toBe(true);
  await f.openSecond();
  const editor = field(f.p, "맡을 사람").last();
  await editor.fill("QA 카드에서 적다 만 담당");
  await retry.click();
  const reason = f.p.getByText(/고치던 줄이에요\. 저장하거나 되돌린 뒤 다시 넣어 주세요\./u);
  await reason.waitFor();
  expect(await editor.inputValue()).toBe("QA 카드에서 적다 만 담당");
  expect(f.patches().filter(call => call.path === "assessments/line-2").map(call => call.status)).toEqual([422]);
  await button(f.p, next).click();
  await decide(f.p);
  await editor.fill(owner);
  await retry.click();
  await retry.waitFor({ state: "hidden" });
  expect(f.patches().filter(call => call.path === "assessments/line-2").map(call => call.status)).toEqual([422, 200]);
  expect(f.owners()).toEqual([newOwner, newOwner, newOwner]);
});

it("delta 16 §4 · 담당자 앞뒤 공백은 변경 대상과 받기를 막는 입력에서 제외", async () => {
  const f = await threeRows("spaces");
  await f.input.fill("  " + owner + "  ");
  expect(await f.apply.innerText()).toBe("0줄 바꾸기");
  expect(await f.apply.isDisabled()).toBe(true);
  await button(f.p, next).click();
  await finish(f.p);
  expect(f.patches()).toEqual([]);
  expect(f.owners()).toEqual([owner, owner, owner]);
});
