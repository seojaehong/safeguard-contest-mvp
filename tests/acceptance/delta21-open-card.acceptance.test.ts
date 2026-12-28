import { expect, it } from "vitest";
import { browserTests, button, due, edit, member, openCycle, restaurant, rowCard, site, title } from "./helpers/delta11";

const browser = browserTests();
const choi = "QA 최담당", later = "2027-01-15", toggle = "한꺼번에 바꾸기";

/** 처음 만들기로 만든 평가표의 앞 count 줄. 한꺼번에 바꾸기 칸을 펼쳐 둔다. */
async function opened(count: number) {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  f.db.tables.assessments.splice(count);
  await openCycle(f.p, id);
  await button(f.p, toggle).click();
  const rows = await f.rows(id);
  expect(rows.map(row => [row.fields.owner, row.fields.due])).toEqual(rows.map(() => [member, due]));
  const apply = button(f.p, /^\d+줄 바꾸기$/u), panel = apply.locator("..");
  const person = panel.getByLabel("맡을 사람", { exact: true }), deadline = panel.getByLabel("기한", { exact: true });
  // 줄 고치기 칸은 한꺼번에 바꾸기 칸과 이름이 같고 그 아래에 있다.
  const own = (name: string) => f.p.getByLabel(name, { exact: true }).filter({ visible: true }).last();
  const measure = f.p.locator("label").filter({ hasText: /^대책/u, visible: true }).locator("textarea");
  const saved = async () => (await f.rows(id)).map(row => [row.fields.owner, row.fields.due]);
  const isOpen = async (n: number) => await rowCard(f.p, rows[n].fields.hazard).getAttribute("aria-expanded") === "true";
  const save = async (lines: number) => {
    await expect.poll(() => apply.innerText()).toBe(lines + "줄 바꾸기");
    await apply.click();
    await f.p.getByText(new RegExp("^" + lines + "줄을 저장했어요", "u")).waitFor();
  };
  return { ...f, id, lines: rows, apply, person, deadline, own, measure, saved, isOpen, save };
}

it.each([1, 2])("delta 21 §39 · 직접 열어 보기만 한 카드도 한꺼번에 바뀌고, 열린 카드에 새 값이 보인다 (위험 %i줄)", async count => {
  const f = await opened(count);
  await edit(f.p, f.lines[0]);
  expect(await f.isOpen(0)).toBe(true);
  await f.person.fill(choi);
  await f.deadline.fill(later);
  await f.save(count);
  expect(await f.saved()).toEqual(f.lines.map(() => [choi, later]));
  await expect.poll(() => f.isOpen(0)).toBe(true);
  await expect.poll(async () => [await f.own("맡을 사람").inputValue(), await f.own("기한").inputValue()]).toEqual([choi, later]);
  // 남은 입력이 없으니 받기도 사업장 선택도 막지 않는다.
  await expect.poll(() => site(f.p).isDisabled()).toBe(false);
  await button(f.p, "확인하고 받기").click();
  await title(f.p, "평가표가 준비됐어요").waitFor();
});

it("delta 21 §39 · 「저장하고 다음 줄」로 저절로 열린 카드도 한꺼번에 바뀌고 새 값이 보인다", async () => {
  const f = await opened(3);
  // 화면 순서가 저장 순서와 다를 수 있어, 저장 뒤 열린 줄을 찾아 쓴다.
  await edit(f.p, f.lines[0]);
  await f.measure.fill("QA 고친 대책");
  await button(f.p, "저장하고 다음 줄").click();
  await expect.poll(async () => (await f.rows(f.id))[0].fields.controlMeasure).toBe("QA 고친 대책");
  const next = async () => { for (const n of [1, 2]) if (await rowCard(f.p, f.lines[n].fields.hazard).isVisible() && await f.isOpen(n)) return n; return 0; };
  await expect.poll(next).toBeGreaterThan(0);
  const auto = await next();
  await f.deadline.fill(later);
  await f.save(2);
  // 직접 고친 첫 줄은 그대로다.
  expect(await f.saved()).toEqual([[member, due], [member, later], [member, later]]);
  await expect.poll(() => f.isOpen(auto)).toBe(true);
  await expect.poll(() => f.own("기한").inputValue()).toBe(later);
});

it("delta 21 §39 · 한꺼번에 바꾼 뒤 열려 있던 카드에서 대책만 고쳐 저장해도 새 값이 옛 값으로 돌아가지 않는다", async () => {
  const f = await opened(2);
  await edit(f.p, f.lines[0]);
  await f.person.fill(choi);
  await f.deadline.fill(later);
  await f.save(2);
  await expect.poll(() => f.own("기한").inputValue()).toBe(later);
  await f.measure.fill("QA 새 대책");
  await button(f.p, "저장하고 다음 줄").click();
  await expect.poll(async () => (await f.rows(f.id))[0].fields.controlMeasure).toBe("QA 새 대책");
  expect(await f.saved()).toEqual([[choi, later], [choi, later]]);
});

it("delta 21 §39 · 고치던 카드는 빠지고 적던 값이 남으며, 되돌리면 다시 대상에 들어간다", async () => {
  const f = await opened(2);
  await edit(f.p, f.lines[0]);
  await f.own("맡을 사람").fill("QA 적다 만 담당");
  await f.deadline.fill(later);
  await f.save(1);
  expect(await f.saved()).toEqual([[member, due], [member, later]]);
  expect(await f.own("맡을 사람").inputValue()).toBe("QA 적다 만 담당");
  await f.own("맡을 사람").fill(member);
  await f.deadline.fill(later);
  await f.save(1);
  expect(await f.saved()).toEqual([[member, later], [member, later]]);
  await expect.poll(() => f.own("기한").inputValue()).toBe(later);
});

it.each(["직접 연 카드", "저절로 열린 카드"])("delta 21 §42 · %s가 있을 때 「한꺼번에 바꾸기」를 펼쳤다 접어도 카드가 닫히지 않고 바꾼 값이 보인다", async how => {
  const f = await opened(3);
  await button(f.p, toggle).click();
  await expect.poll(() => f.apply.count()).toBe(0);
  await edit(f.p, f.lines[0]);
  let open = 0;
  if (how === "저절로 열린 카드") {
    await f.measure.fill("QA 고친 대책");
    await button(f.p, "저장하고 다음 줄").click();
    const next = async () => { for (const n of [1, 2]) if (await rowCard(f.p, f.lines[n].fields.hazard).isVisible() && await f.isOpen(n)) return n; return 0; };
    await expect.poll(next).toBeGreaterThan(0);
    open = await next();
  }
  for (let n = 0; n < 3; n++) {
    await button(f.p, toggle).click();
    expect(await button(f.p, toggle).getAttribute("aria-expanded")).toBe(String(n % 2 === 0));
    expect(await f.isOpen(open)).toBe(true);
  }
  await f.person.fill(choi);
  await f.deadline.fill(later);
  await f.save(open ? 2 : 3);
  await expect.poll(() => f.isOpen(open)).toBe(true);
  await expect.poll(async () => [await f.own("맡을 사람").inputValue(), await f.own("기한").inputValue()]).toEqual([choi, later]);
  expect((await f.saved())[open]).toEqual([choi, later]);
});

it("delta 21 §42 · 고치던 카드를 연 채 「한꺼번에 바꾸기」를 펼쳐도 카드와 적던 값이 그대로다", async () => {
  const f = await opened(2);
  await button(f.p, toggle).click();
  await expect.poll(() => f.apply.count()).toBe(0);
  await edit(f.p, f.lines[0]);
  await f.own("맡을 사람").fill("QA 적다 만 담당");
  await button(f.p, toggle).click();
  expect(await f.isOpen(0)).toBe(true);
  expect(await f.own("맡을 사람").inputValue()).toBe("QA 적다 만 담당");
  await f.deadline.fill(later);
  await f.save(1);
  expect(await f.saved()).toEqual([[member, due], [member, later]]);
  expect(await f.own("맡을 사람").inputValue()).toBe("QA 적다 만 담당");
});
