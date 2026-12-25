import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, confirm, disclosure, field, nav, openCycle, restaurant, site } from "./helpers/delta11";
import { draftCycle, openGeneral, restoreAssessment, standardExcel } from "./helpers/delta13-upload";

const browser = browserTests();
type Browser = Awaited<ReturnType<typeof browser>>;

async function expectLock(p: Page, locked: boolean, why: string) {
  for (const name of ["사업장 추가", "관리"]) {
    await expect.poll(async () => await button(p, name).getAttribute("aria-disabled") === "true", { message: why + " · " + name }).toBe(locked);
  }
  expect(await site(p).isDisabled(), why + " · 사업장 선택").toBe(locked);
}

const joinTitle = /근로자 참여 기록하기/u;
async function openJoin(p: Page) {
  const panel = disclosure(p, joinTitle), group = disclosure(p, /참여·공유·교육 기록과 보존 항목/u);
  await panel.or(group).first().waitFor();
  if (!(await panel.isVisible())) await group.click();
  if (!(await panel.locator("..").evaluate(element => (element as HTMLDetailsElement).open))) await panel.click();
}
async function confirmedCycle(f: Browser, kind: string, before?: () => Promise<void>) {
  if (kind === "처음 만든 평가표") {
    const id = await f.make({ ...restaurant, jobs: ["T07285"] });
    await openCycle(f.p, id, "받기");
    await before?.();
    await button(f.p, confirm).click();
    await button(f.p, "이대로 확정하고 받기").click();
    await expect.poll(() => f.calls("confirm").at(-1)?.status).toBe(200);
  } else {
    const id = await draftCycle(f, "QA 확정한 평가표");
    await restoreAssessment(f, id, await standardExcel());
    await f.finalize(id);
    await openGeneral(f, id);
    await nav(f.p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
  }
  expect(f.db.tables.cycles[0].status).toBe("confirmed");
  await openJoin(f.p);
}

it.each(["처음 만든 평가표", "올린 평가표"])("delta 21 §1 · 확정한 %s에서 참여 기록을 적다 말면 잠기고 되돌리거나 저장하면 풀린다", async kind => {
  const f = await browser();
  await confirmedCycle(f, kind);
  const p = f.p;
  await expectLock(p, false, "처음");
  const box = p.getByTestId("risk-records").locator("details").filter({ hasText: joinTitle }).first();
  const input = (name: string | RegExp) => name === "참여 단계" || name === "방법"
    ? box.getByRole("combobox", { name, exact: true }) : box.getByLabel(name, { exact: true });
  await box.locator("summary").filter({ hasText: "증빙 위치 바꾸기" }).click();

  for (const name of ["참석 역할", /협의/u, "참여한 날", "참여 증빙 위치(회의록 등)", "참여 단계", "방법"]) {
    const control = input(name).first();
    const old = await control.inputValue();
    if (await control.evaluate(element => element instanceof HTMLSelectElement)) {
      const values = await control.locator("option").evaluateAll(items => items.map(item => (item as HTMLOptionElement).value));
      await control.selectOption(values.find(value => value !== old && value !== "other" && value !== "")!);
      await expectLock(p, true, name + " 바꿈");
      await control.selectOption(old);
    } else {
      await control.fill(name === "참여한 날" ? "2026-12-01" : "QA 적다 만 내용");
      await expectLock(p, true, name + " 적음");
      await control.fill(old);
    }
    await expectLock(p, false, name + " 되돌림");
  }

  const count = input("참석 인원");
  for (const value of ["0", ""]) {
    await count.fill(value);
    await expectLock(p, false, "참석 인원만 「" + value + "」");
  }
  // 인원이 0이어도 다른 칸을 적었으면 적다 만 것이다.
  await count.fill("0");
  await input("참석 역할").fill("QA 현장 반장");
  await expectLock(p, true, "인원 0, 역할 적음");
  await count.fill("2");
  await expectLock(p, true, "저장 직전");
  await box.getByRole("button", { name: "참여 기록 추가", exact: true }).click();
  await expect.poll(() => f.calls("participation").at(-1)?.status).toBe(201);
  expect(f.calls("participation").at(-1)!.body).toMatchObject({ participantCount: 2, participantRoles: "QA 현장 반장" });
  await expectLock(p, false, "저장한 뒤");
});

it("delta 21 §1 · 확정하기 전에 적다 만 참여 기록도 확정한 뒤 사업장을 바꾸면 사라지므로 잠긴 채다", async () => {
  const f = await browser();
  const roles = () => field(f.p, "참석 역할");
  await confirmedCycle(f, "처음 만든 평가표", async () => {
    await openJoin(f.p);
    await roles().fill("QA 확정 전 역할");
    await field(f.p, "함께 본 직원 수").first().fill("0");
  });
  expect(await roles().inputValue()).toBe("QA 확정 전 역할");
  await expectLock(f.p, true, "확정 뒤에도 적다 만 역할");
  await roles().fill("");
  await expectLock(f.p, false, "지운 뒤");
});

async function journalOpen(f: Browser) {
  const journal = disclosure(f.p, /작업 전 점검 기록/u);
  await journal.waitFor();
  const details = journal.locator("..");
  if (!(await details.evaluate(element => (element as HTMLDetailsElement).open))) await journal.click();
  const form = f.p.getByRole("group", { name: "작업 전에 공유한 평가 결과" });
  return { work: form.getByLabel("작업일", { exact: true }), card: form.getByRole("combobox", { name: "사용한 카드" }),
    role: form.getByLabel("진행 역할", { exact: true }) };
}
async function general(f: Browser, confirmed: boolean) {
  const id = await draftCycle(f, "QA 점검 카드");
  await restoreAssessment(f, id, await standardExcel());
  if (confirmed) await f.finalize(id);
  return id;
}
const toFinish = (p: Page) => nav(p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
const receive = "작업 전 점검(TBM) 자료 받기";

it.each([false, true])("delta 21 §2 · 점검 자료를 받아 카드가 잡힌 채 작업일을 바꿨다 되돌리면 풀린다 (확정=%s)", async confirmed => {
  const f = await browser();
  await openGeneral(f, await general(f, confirmed));
  await toFinish(f.p);
  await button(f.p, receive).click();
  await expect.poll(() => f.calls("tbm-exports").at(-1)?.status).toBe(201);
  const cardId = (f.calls("tbm-exports").at(-1)!.reply.artifact as { id: string }).id;
  const { work, card, role } = await journalOpen(f);
  await expect.poll(() => card.inputValue()).toBe(cardId);
  await expectLock(f.p, false, "카드를 받은 직후");
  const day = await work.inputValue();
  for (let turn = 0; turn < 2; turn++) {
    await work.fill("2026-12-01");
    expect(await card.inputValue()).toBe("");
    await expectLock(f.p, true, "작업일 바꿈");
    await work.fill(day);
    expect(await card.inputValue()).toBe(cardId);
    await expectLock(f.p, false, "작업일 되돌림");
  }
  // 카드만 바꾼 것은 적은 것이 아니다(24항).
  await card.selectOption("");
  await expectLock(f.p, false, "카드 연결 안 함");
  await card.selectOption(cardId);
  await expectLock(f.p, false, "카드 다시 고름");
  await role.fill("QA 반장");
  await work.fill("2026-12-01");
  await work.fill(day);
  await expectLock(f.p, true, "날짜만 되돌리고 역할은 남음");
  await role.fill("");
  await expectLock(f.p, false, "모두 되돌림");
});

it.each([false, true])("delta 21 §2 · 카드 목록이 늦게 와도 적은 것이 없으면 잠기지 않는다 (확정=%s)", async confirmed => {
  const f = await browser();
  const id = await general(f, confirmed);
  const issued = await f.post("tbm-exports", { cycleId: id, workDate: "2026-12-24", siteName: "QA 첫 사업장" });
  const cardId = (issued.artifact as { id: string }).id;
  const gate = Promise.withResolvers<void>();
  let held = 0;
  f.options.fault = async call => {
    if (call.action === "records" && call.method === "GET") { held++; await gate.promise; }
    return undefined;
  };
  try {
    await openGeneral(f, id);
    await expect.poll(() => held).toBeGreaterThan(0);
    // 다른 응답이 모두 온 뒤에도 카드 목록만 늦는다. 점검 기록 양식은 이미 떠 있다.
    const form = f.p.locator("fieldset").filter({ hasText: "작업 전에 공유한 평가 결과" });
    await form.waitFor({ state: "attached" });
    await f.p.waitForTimeout(700);
    expect(await form.locator("option").filter({ hasText: "TBM 카드" }).count()).toBe(0);
    gate.resolve();
    await toFinish(f.p);
    const { work, card, role } = await journalOpen(f);
    expect(await work.inputValue()).toBe("2026-12-24");
    await expect.poll(() => card.inputValue()).toBe(cardId);
    await expectLock(f.p, false, "목록이 온 뒤");
    await role.fill("QA 반장");
    await expectLock(f.p, true, "역할 적음");
    await role.fill("");
    await work.fill("2026-12-01");
    await work.fill("2026-12-24");
    await expectLock(f.p, false, "되돌림");
  } finally { gate.resolve(); }
});
