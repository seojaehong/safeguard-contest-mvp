import { expect, it } from "vitest";
import { browserTests, button, day, field, fixture, nav, restaurant, site, start } from "./helpers/delta11";
import { draftCycle, openGeneral } from "./helpers/delta13-upload";
import { seedCarry } from "./helpers/delta15-carry";

const browser = browserTests();

/** 3×3 척도의 일반 평가표에서 등급별 관리기준 한 칸을 적다 만 상태. */
async function typed() {
  const f = await browser();
  const id = await draftCycle(f, "QA 척도 평가");
  await f.post("assessments", { cycleId: id, fields: { process: "QA 가공", task: "QA 이송", hazard: "QA 손 끼임", controlMeasure: "QA 방호판", owner: "QA 담당", due: day }, scale: {} });
  await f.post("cycle-scale", { cycleId: id, choice: { kind: "builtin", id: "kosha_3x3_v1" } }, 200);
  await openGeneral(f, id);
  const go = (name: RegExp) => nav(f.p).getByRole("button", { name }).click();
  await go(/확인/u);
  const work = f.p.getByLabel(/작업 가능 여부$/u).filter({ visible: true });
  await work.first().waitFor();
  expect(await site(f.p).isDisabled()).toBe(false);
  await work.first().fill("QA 적다 만 기준");
  await expect.poll(() => site(f.p).isDisabled()).toBe(true);
  const apply = async (key: string) => {
    await go(/^고치기(?:\s|$)/u);
    await f.p.getByTestId("cycle-scale").getByRole("combobox").first().selectOption("builtin:" + key);
    await button(f.p, "이 회차 모든 행에 척도 적용").filter({ visible: true }).click();
  };
  return { ...f, id, go, work, apply };
}

it("delta 21 §52 · 관리기준을 적다가 척도를 모두 바꾸면 적다 만 표시도 지워져 사업장을 바꿀 수 있다", async () => {
  const f = await typed();
  await f.apply("three_level_v1");
  await expect.poll(() => f.calls("cycle-scale").at(-1)?.status).toBe(200);
  await expect.poll(() => site(f.p).isDisabled()).toBe(false);
  await f.go(/확인/u);
  expect(await f.p.locator("input").evaluateAll(items => items.some(item => (item as HTMLInputElement).value === "QA 적다 만 기준"))).toBe(false);
  // 새 척도의 칸을 적으면 다시 막고, 지우면 풀린다.
  await f.work.first().fill("QA 새 기준");
  await expect.poll(() => site(f.p).isDisabled()).toBe(true);
  await f.work.first().fill("");
  await expect.poll(() => site(f.p).isDisabled()).toBe(false);
  await site(f.p).selectOption(f.second.siteId);
  await expect.poll(() => site(f.p).inputValue()).toBe(f.second.siteId);
});

it("delta 21 §52 · 척도를 바꾸지 못하면 적다 만 값도 잠금도 그대로다", async () => {
  const f = await typed();
  f.failOnce("cycle-scale");
  await f.apply("three_level_v1");
  await expect.poll(() => f.calls("cycle-scale").at(-1)?.status).toBe(503);
  await f.go(/확인/u);
  expect(await f.work.first().inputValue()).toBe("QA 적다 만 기준");
  expect(await site(f.p).isDisabled()).toBe(true);
});

it("delta 21 §53 · 첫 등록이 겹친 뒤 이어쓰기에서 다른 사업장을 고르면 앞 사업장을 열었다는 안내가 남지 않는다", async () => {
  const f = await browser(fixture(undefined, true));
  await seedCarry(f.p, { ...restaurant, jobs: ["T07285"] });
  await start(f.p);
  await field(f.p, /사업장\(가게\) 이름/u).fill("QA 원래 입력");
  const other = await f.tab();
  await start(other);
  await field(other, /사업장\(가게\) 이름/u).fill("QA 먼저 만든 곳");
  await button(other, "시작하기").click();
  await button(other, /^처음 만들어요/u).waitFor();
  await button(f.p, "저장하고 계속").click();
  await button(f.p, "여기에 만들기").waitFor();
  expect(f.calls("context").at(-1)?.reply.code).toBe("WORKSPACE_CHANGED");
  f.options.fault = call => call.action === "first-time" ? { status: 422, body: { code: "QA", message: "QA 저장 실패" } } : undefined;
  await button(f.p, "사업장 추가").click();
  await f.p.getByLabel("어느 회사인가요?").selectOption(f.organizations[0].id);
  await field(f.p, "사업장 이름").fill("QA 새로 고른 곳");
  await button(f.p, "추가하기").click();
  await button(f.p, "처음 화면으로").waitFor();
  await expect.poll(async () => f.sites.length).toBe(2);
  const notice = f.p.getByText(/이미 만든 사업장을 열었어요/u);
  await button(f.p, "여기에 만들기").waitFor({ state: "detached" });
  expect(await notice.count()).toBe(0);
  await button(f.p, "처음 화면으로").click();
  await button(f.p, /^처음 만들어요/u).waitFor();
  expect(await notice.count()).toBe(0);
  expect(await site(f.p).inputValue()).toBe(f.sites.find(item => item.name === "QA 새로 고른 곳")!.id);
});
