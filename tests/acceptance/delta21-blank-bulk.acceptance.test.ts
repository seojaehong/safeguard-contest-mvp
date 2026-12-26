import { expect, it } from "vitest";
import { browserTests, button, confirm, due, edit, member, nav, openCycle, restaurant, site, title, type Row } from "./helpers/delta11";

const browser = browserTests();
type Fields = { owner?: string; due?: string };
const park = "QA 박담당", choi = "QA 최담당", manual = "2027-01-20", later = "2027-01-15";
const toggle = "한꺼번에 바꾸기", keep = "이 줄은 그대로 두기";
// delta_21 28항 원문.
const guide = "바꿀 것만 적어 주세요. 비워 둔 칸은 그대로예요.";
const show = (owner: string, date: string) => `맡을 사람 ${owner} · 기한 ${date.replace(/^\d{4}-0?(\d+)-0?(\d+)$/u, "$1월 $2일")}`;

/** 처음 만들기로 만든 평가표. direct 인 줄은 사람이 직접 고쳐 저장한다. */
async function opened(...wanted: (Fields & { direct?: boolean })[]) {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  f.db.tables.assessments.splice(wanted.length);
  f.db.tables.assessments.forEach((row, i) => {
    const { direct, ...fields } = wanted[i];
    Object.assign((row.raw_values as unknown as { extra: Fields }).extra, { owner: member, due, ...(direct ? {} : fields) });
  });
  for (const [i, { direct, ...fields }] of wanted.entries()) if (direct) {
    const result = await f.write("assessments/" + (await f.rows(id))[i].id, { fields }, "PATCH");
    expect(result.status, JSON.stringify(result.body)).toBe(200);
  }
  await openCycle(f.p, id);
  await button(f.p, toggle).click();
  const apply = button(f.p, /^\d+줄 바꾸기$/u), panel = apply.locator("..");
  const person = panel.getByLabel("맡을 사람", { exact: true }), deadline = panel.getByLabel("기한", { exact: true });
  const typed = async () => [await person.inputValue(), await deadline.inputValue()];
  const saved = async () => (await f.rows(id)).map(row => [row.fields.owner, row.fields.due]);
  const top = async () => (await button(f.p, toggle).locator("..").innerText()).replace(toggle, "").replace(/\s+/gu, " ").trim();
  const locked = async () => await button(f.p, "사업장 추가").getAttribute("aria-disabled") === "true" && await site(f.p).isDisabled();
  /** 바꾸기를 누르고 끝날 때까지 기다린다. */
  const save = async (count: number) => {
    await expect.poll(() => apply.innerText()).toBe(count + "줄 바꾸기");
    await apply.click();
    await f.p.getByText(new RegExp(count + "줄을 저장했어요", "u")).waitFor();
  };
  return { ...f, id, apply, panel, person, deadline, typed, saved, top, locked, save };
}

it("delta 21 §28 · 열면 두 칸이 비어 있고, 지금 값은 윗줄에만 보이며 저장할 것이 없다", async () => {
  const f = await opened({}, { owner: park, due: manual, direct: true });
  expect(await f.typed()).toEqual(["", ""]);
  expect(await f.panel.getByText(guide, { exact: true }).isVisible()).toBe(true);
  await expect.poll(f.top).toBe(show(park, manual));
  expect(await f.apply.isDisabled()).toBe(true);
  await expect.poll(f.locked).toBe(false);
  await button(f.p, "확인하고 받기").click();
  await title(f.p, "평가표가 준비됐어요").waitFor();
});

it.each([
  { what: "기한", fill: { due: later } }, { what: "맡을 사람", fill: { owner: choi } }, { what: "둘 다", fill: { owner: choi, due: later } },
])("delta 21 §28 · $what만 적으면 적은 것만 바뀌고, 직접 고친 줄은 그대로다", async ({ fill }: { fill: Fields }) => {
  // 같은 수라 윗줄에는 직접 고친 둘째 줄의 값이 보인다.
  const f = await opened({}, { owner: park, due: manual, direct: true });
  if (fill.owner) await f.person.fill(fill.owner);
  if (fill.due) await f.deadline.fill(fill.due);
  await f.save(1);
  expect(await f.saved()).toEqual([[fill.owner ?? member, fill.due ?? due], [park, manual]]);
  await expect.poll(f.typed).toEqual(["", ""]);
  await expect.poll(f.locked).toBe(false);
});

it.each([{ blank: "owner", fill: { due: later } }, { blank: "due", fill: { owner: choi } }] as { blank: keyof Fields; fill: Fields }[])(
  "delta 21 §28 · 저장된 $blank 가 비어 있는 줄도 비워 둔 칸 때문에 채워지지 않는다", async ({ blank, fill }) => {
    const f = await opened({ [blank]: "" }, {}, { owner: park, due: manual, direct: true });
    if (fill.owner) await f.person.fill(fill.owner);
    if (fill.due) await f.deadline.fill(fill.due);
    await f.save(2);
    const row = { owner: fill.owner ?? member, due: fill.due ?? due };
    expect(await f.saved()).toEqual([[blank === "owner" ? "" : row.owner, blank === "due" ? "" : row.due], [row.owner, row.due], [park, manual]]);
  });

it("delta 21 §28 · 칸을 열어 둔 채 다른 줄을 직접 고친 뒤 기한만 바꿔도 맡을 사람은 그대로다", async () => {
  const f = await opened({ owner: choi }, { owner: park, direct: true }, { owner: park, direct: true });
  await expect.poll(f.top).toBe(show(park, due));
  const rows = await f.rows(f.id);
  await edit(f.p, rows[2] as Row);
  // 줄 고치기 칸은 아래쪽에 있다. 한꺼번에 바꾸기 칸과 이름이 같다.
  const own = f.p.getByLabel("맡을 사람", { exact: true }).filter({ visible: true }).last();
  await own.fill(choi);
  await button(f.p, "저장하고 다음 줄").click();
  await expect.poll(async () => (await f.saved())[2][0]).toBe(choi);
  if (!(await f.deadline.isVisible())) await button(f.p, toggle).click();
  expect(await f.typed()).toEqual(["", ""]);
  await f.deadline.fill(later);
  await f.save(1);
  expect(await f.saved()).toEqual([[choi, later], [park, due], [choi, due]]);
});

it.each(["그대로 두기", "다시 넣기", "닫았다 열기"])("delta 21 §28 · 기한만 적어 일부만 저장되면 적은 값이 남고, %s 뒤에는 비워진다", async way => {
  const f = await opened({}, { owner: choi }, { owner: "" });
  const [, second] = await f.rows(f.id);
  f.failOnce("assessments/" + second.id, "PATCH", 422);
  await f.deadline.fill(later);
  await expect.poll(() => f.apply.innerText()).toBe("3줄 바꾸기");
  await f.apply.click();
  const retry = button(f.p, "저장하지 못한 1줄 다시 넣기");
  await expect.poll(() => retry.isEnabled()).toBe(true);
  expect(await f.saved()).toEqual([[member, later], [choi, due], ["", later]]);
  expect(await f.typed()).toEqual(["", later]);
  await expect.poll(f.locked).toBe(true);
  if (way === "닫았다 열기") {
    // 저장하지 못한 줄이 있는 동안은 접었다 펴도 남는다.
    await button(f.p, toggle).click();
    await button(f.p, toggle).click();
    expect(await f.typed()).toEqual(["", later]);
  }
  await (way === "다시 넣기" ? retry : button(f.p, keep)).click();
  await retry.waitFor({ state: "hidden" });
  await expect.poll(f.typed).toEqual(["", ""]);
  await expect.poll(f.locked).toBe(false);
  // 다시 넣어도 맡을 사람은 건드리지 않는다.
  expect(await f.saved()).toEqual([[member, later], [choi, way === "다시 넣기" ? later : due], ["", later]]);
});

it("delta 21 §28 · 일부만 바뀐 뒤 남은 값과 섞이지 않게, 이어서 맡을 사람만 바꾸면 기한은 줄마다 그대로다", async () => {
  const f = await opened({}, {}, {});
  const [first] = await f.rows(f.id);
  f.failOnce("assessments/" + first.id, "PATCH", 422);
  await f.deadline.fill(later);
  await f.apply.click();
  await button(f.p, keep).click();
  await expect.poll(f.typed).toEqual(["", ""]);
  await f.person.fill(choi);
  await f.save(3);
  expect(await f.saved()).toEqual([[choi, due], [choi, later], [choi, later]]);
});

it("delta 21 §28 · 적다가 닫으면 비워지고 잠금도 풀린다", async () => {
  const f = await opened({}, {});
  await f.person.fill(choi);
  await f.deadline.fill(later);
  await expect.poll(f.locked).toBe(true);
  await button(f.p, toggle).click();
  await expect.poll(f.locked).toBe(false);
  await button(f.p, toggle).click();
  expect(await f.typed()).toEqual(["", ""]);
  expect(await f.saved()).toEqual([[member, due], [member, due]]);
});

it("delta 21 §35 · 적은 값으로 바꿀 줄이 있을 때만 남은 입력이고, 직접 고친 줄만 다르면 막지 않는다", async () => {
  const f = await opened({}, { owner: park, due: manual, direct: true });
  await f.person.fill(member);
  await f.deadline.fill(due);
  expect(await f.apply.isDisabled()).toBe(true);
  await expect.poll(f.locked).toBe(false);
  for (const [box, other, same] of [[f.person, choi, member], [f.deadline, later, due]] as const) {
    await box.fill(other);
    await expect.poll(f.locked).toBe(true);
    await box.fill(same);
    await expect.poll(f.locked).toBe(false);
  }
  await f.person.fill("   ");
  await expect.poll(f.locked).toBe(false);
  await f.person.fill(member);
  await button(f.p, "확인하고 받기").click();
  await title(f.p, "평가표가 준비됐어요").waitFor();
  expect(await button(f.p, confirm).isVisible()).toBe(true);
  await nav(f.p).getByRole("button", { name: "정하기", exact: true }).click();
  expect(await f.saved()).toEqual([[member, due], [park, manual]]);
});

it("delta 21 §35 · 모든 줄을 직접 고쳤으면 무엇을 적어도 막지 않는다", async () => {
  const f = await opened({ owner: park, direct: true }, { due: manual, direct: true });
  await f.person.fill(choi);
  await f.deadline.fill(later);
  expect(await f.apply.isDisabled()).toBe(true);
  await expect.poll(f.locked).toBe(false);
  await button(f.p, "확인하고 받기").click();
  await title(f.p, "평가표가 준비됐어요").waitFor();
});

it("delta 21 §35 · 바꿀 줄이 하나라도 남으면 받기를 막는다", async () => {
  const f = await opened({ due: later }, {}, { owner: park, due: manual, direct: true });
  await f.deadline.fill(later);
  await expect.poll(() => f.apply.innerText()).toBe("1줄 바꾸기");
  await expect.poll(f.locked).toBe(true);
  await button(f.p, "확인하고 받기").click();
  await f.p.getByText(/^한꺼번에 바꾸던 내용이 남아 있어요/u).first().waitFor();
  await title(f.p, "정하기").waitFor();
  expect(await title(f.p, "평가표가 준비됐어요").count()).toBe(0);
});

it.each(["펼친 채", "접은 채"])("delta 21 §36 · 저장하는 동안 바꾸기 칸을 %s 두어도 「저장 멈추기」가 보이고, 누르면 남은 줄은 저장하지 않는다", async shape => {
  const f = await opened(...Array.from({ length: 7 }, () => ({})));
  const stop = button(f.p, "저장 멈추기");
  expect(await stop.count()).toBe(0);
  const retry = button(f.p, /^저장하지 못한 \d+줄 다시 넣기$/u);
  await f.deadline.fill(later);
  let begin = f.apply;
  if (shape === "접은 채") {
    // 저장하지 못한 줄은 칸을 접어 둔 채 다시 넣을 수 있다.
    f.options.fault = call => call.method === "PATCH" ? { status: 422, body: { code: "QA", message: "QA 저장 실패" } } : undefined;
    await f.apply.click();
    await expect.poll(() => retry.isEnabled()).toBe(true);
    f.options.fault = undefined;
    await button(f.p, toggle).click();
    await expect.poll(() => f.apply.count()).toBe(0);
    begin = retry;
  }
  // 저장 요청을 붙잡아 저장하는 동안을 길게 둔다.
  const held: (() => void)[] = [];
  let open = false;
  await f.p.route(url => /\/assessments\//u.test(url.pathname), async route => {
    if (!open && route.request().method() === "PATCH") await new Promise<void>(resolve => held.push(resolve));
    await route.fallback();
  });
  await begin.click();
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await stop.waitFor();
  expect(await f.apply.count()).toBe(shape === "접은 채" ? 0 : 1);
  await stop.click();
  open = true;
  held.splice(0).forEach(resolve => resolve());
  await expect.poll(() => retry.isEnabled()).toBe(true);
  expect(await stop.count()).toBe(0);
  const left = Number((await retry.innerText()).match(/\d+/u)![0]);
  expect(left).toBeGreaterThan(0);
  expect((await f.saved()).filter(([, date]) => date === due)).toHaveLength(left);
  await retry.click();
  await retry.waitFor({ state: "hidden" });
  expect(await f.saved()).toEqual(Array.from({ length: 7 }, () => [member, later]));
});
