import { expect, it } from "vitest";
import { browserTests, button, day, nav, openCycle, restaurant, site } from "./helpers/delta11";
import { draftCycle, openGeneral } from "./helpers/delta13-upload";

const browser = browserTests();
type Where = "고치기" | "평가표 확인" | "처음 만들기";

/** 척도 고르는 칸이 보이는 세 화면. 평가표 확인에서는 척도가 없는 회차에만 나온다. */
async function opened(where: Where) {
  const f = await browser();
  let id: string;
  if (where === "처음 만들기") {
    id = await f.make({ ...restaurant, jobs: ["T07285"] });
    await openCycle(f.p, id);
  } else {
    id = await draftCycle(f, "QA 척도 잠금");
    await f.post("assessments", { cycleId: id, fields: { process: "QA 가공", task: "QA 이송", hazard: "QA 손 끼임", controlMeasure: "QA 방호판", owner: "QA 담당", due: day }, scale: {} });
    if (where === "고치기") await f.post("cycle-scale", { cycleId: id, choice: { kind: "builtin", id: "kosha_3x3_v1" } }, 200);
    await openGeneral(f, id);
    await nav(f.p).getByRole("button", { name: where === "고치기" ? /^고치기(?:\s|$)/u : /확인/u }).click();
  }
  const pick = f.p.locator("label").filter({ hasText: "척도 바꾸기(이 회차 모든 행)" }).locator("select").filter({ visible: true });
  if (where === "처음 만들기") {
    await f.p.locator("summary").filter({ hasText: "위험성 기준 바꾸기" }).evaluate(element => { for (let up: Element | null = element; up; up = up.parentElement) if (up instanceof HTMLDetailsElement) up.open = true; });
  }
  await pick.waitFor();
  const custom = f.p.getByTestId("custom-scale").filter({ visible: true });
  const apply = button(f.p, "이 회차 모든 행에 척도 적용").filter({ visible: true });
  let release = () => {}, waiting = 0;
  const hold = async () => {
    const held = new Promise<void>(resolve => { release = resolve; });
    await f.p.route(url => url.pathname.endsWith("/cycle-scale"), async route => { waiting++; await held; await route.fallback(); });
  };
  return { ...f, id, pick, custom, apply, hold, release: () => release(), waiting: () => waiting };
}
const screens: Where[] = ["고치기", "평가표 확인", "처음 만들기"];

it.each(screens)("delta 21 §56·59 · %s 화면에서 척도를 모두 바꾸는 동안 척도 고르는 칸이 잠기고, 끝나면 고른 척도가 적용된다", async where => {
  const f = await opened(where);
  await f.pick.selectOption("builtin:three_level_v1");
  expect(await f.pick.isEnabled()).toBe(true);
  await f.hold();
  await f.apply.click();
  await expect.poll(f.waiting).toBe(1);
  expect(await f.pick.isDisabled()).toBe(true);
  expect(await f.apply.isDisabled()).toBe(true);
  expect(await site(f.p).isDisabled()).toBe(true);
  f.release();
  await expect.poll(() => f.calls("cycle-scale").at(-1)?.status).toBe(200);
  await expect.poll(() => site(f.p).isDisabled()).toBe(false);
  // 평가표 확인에서는 척도가 생기면 고르는 칸이 사라진다.
  if (await f.pick.count()) expect(await f.pick.isEnabled()).toBe(true);
  expect(f.waiting()).toBe(1);
});

it.each(screens)("delta 21 §56·59 · %s 화면에서 자체 척도를 적용하는 동안 그 칸도 모두 잠기고, 실패하면 적은 값 그대로 풀린다", async where => {
  const f = await opened(where);
  await f.pick.selectOption("custom");
  await f.custom.getByLabel("척도 이름").fill("창고 전용 기준");
  f.failOnce("cycle-scale");
  await f.hold();
  await f.apply.click();
  await expect.poll(f.waiting).toBe(1);
  expect(await f.pick.isDisabled()).toBe(true);
  const fields = f.custom.locator("input, select, textarea");
  expect(await fields.count()).toBeGreaterThan(3);
  expect(await fields.evaluateAll(items => items.filter(item => !item.matches(":disabled")).length), "잠기지 않은 자체 척도 칸").toBe(0);
  f.release();
  await expect.poll(() => f.calls("cycle-scale").at(-1)?.status).toBe(503);
  await expect.poll(() => f.pick.isEnabled()).toBe(true);
  expect(await f.pick.inputValue()).toBe("custom");
  expect(await f.custom.getByLabel("척도 이름").inputValue()).toBe("창고 전용 기준");
  expect(await fields.evaluateAll(items => items.filter(item => item.matches(":disabled")).length)).toBe(0);
  // 적다 만 값이 남았으니 사업장은 계속 잠긴다.
  expect(await site(f.p).isDisabled()).toBe(true);
});
