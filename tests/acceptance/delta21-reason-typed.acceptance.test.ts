import { expect, it } from "vitest";
import { browserTests, button, confirm, day, edit, member, nav, openCycle, restaurant, site, title } from "./helpers/delta11";

const browser = browserTests();
/** 참여 기록은 저장했고, 앞 blanks 줄의 맡을 사람만 비어 있는 평가표. 확정을 눌러 이유 칸을 고쳐 적는다. */
async function typed(blanks: number) {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await f.post("participation", { cycleId: id, stage: "hazard_identification", method: "site_walkthrough", heldAt: day, participantCount: 2, participantRoles: "QA 직원" });
  f.db.tables.assessments.splice(blanks + 1);
  for (const row of f.db.tables.assessments.slice(0, blanks)) (row.raw_values as unknown as { extra: { owner: string } }).extra.owner = "";
  await openCycle(f.p, id, "받기");
  const reason = f.p.getByLabel(/남은 것을 채우지 못한 이유/u).filter({ visible: true });
  const locked = async () => await site(f.p).isDisabled() && await button(f.p, "사업장 추가").getAttribute("aria-disabled") === "true" && await button(f.p, "관리").getAttribute("aria-disabled") === "true";
  const free = async () => !(await site(f.p).isDisabled()) && await button(f.p, "사업장 추가").getAttribute("aria-disabled") !== "true" && await button(f.p, "관리").getAttribute("aria-disabled") !== "true";
  await button(f.p, confirm).click();
  await reason.waitFor();
  const suggested = await reason.inputValue();
  expect(await free()).toBe(true);
  await reason.fill("QA 다음 주에 정합니다");
  await expect.poll(locked).toBe(true);
  const fill = async (n: number) => {
    const row = (await f.rows(id))[n];
    await edit(f.p, row);
    await f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last().fill(member);
    await button(f.p, "저장하고 다음 줄").click();
    await expect.poll(async () => (await f.rows(id))[n].fields.owner).toBe(member);
  };
  const receive = async () => {
    await nav(f.p).getByRole("button", { name: "받기", exact: true }).click();
    await title(f.p, "평가표가 준비됐어요").waitFor();
  };
  return { ...f, id, reason, suggested, locked, free, fill, receive };
}

it("delta 21 §43 · 이유를 고쳐 적다가 빠진 것을 모두 채우면 이유 칸이 사라지고 사업장을 바꿀 수 있다", async () => {
  const f = await typed(1);
  await button(f.p, "먼저 적기").click();
  await title(f.p, "정하기").waitFor();
  await f.fill(0);
  // 받기로 돌아가지 않아도 풀린다.
  await expect.poll(f.free).toBe(true);
  await f.receive();
  expect(await f.reason.count()).toBe(0);
  await expect.poll(f.free).toBe(true);
  await site(f.p).selectOption(f.second.siteId);
  await expect.poll(() => site(f.p).inputValue()).toBe(f.second.siteId);
});

it("delta 21 §43 · 아직 빠진 것이 남으면 적다 만 이유로 세어 전처럼 막는다", async () => {
  const f = await typed(2);
  await button(f.p, "먼저 적기").click();
  await title(f.p, "정하기").waitFor();
  await f.fill(0);
  await expect.poll(f.locked).toBe(true);
  await f.receive();
  await button(f.p, confirm).click();
  await f.reason.waitFor();
  expect(await f.reason.inputValue()).toBe("QA 다음 주에 정합니다");
  expect(await f.locked()).toBe(true);
});

it("delta 21 §43 · 이유를 제안한 문장으로 되돌리면 막지 않는다", async () => {
  const f = await typed(1);
  await f.reason.fill(f.suggested);
  await expect.poll(f.free).toBe(true);
});

it("delta 21 §43 · 빠진 것을 모두 채운 뒤에는 이유 없이 확정된다", async () => {
  const f = await typed(1);
  await button(f.p, "먼저 적기").click();
  await title(f.p, "정하기").waitFor();
  await f.fill(0);
  await f.receive();
  await button(f.p, confirm).click();
  await expect.poll(() => f.calls("confirm").at(-1)?.status).toBe(200);
  expect(JSON.stringify(f.calls("confirm").at(-1)?.body)).not.toContain("QA 다음 주에 정합니다");
});
