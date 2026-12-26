import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, disclosure, due, edit, field, member, openCycle, restaurant, type Row } from "./helpers/delta11";

const browser = browserTests();
type Browser = Awaited<ReturnType<typeof browser>>;
type Fields = { owner?: string; due?: string };
const park = "QA 박담당", choi = "QA 최담당", later = "2027-01-15";
const toggle = "한꺼번에 바꾸기";
const show = (owner: string, date: string) => `맡을 사람 ${owner} · 기한 ${date.replace(/^\d{4}-0?(\d+)-0?(\d+)$/u, "$1월 $2일")}`;
const top = async (p: Page) => (await button(p, toggle).locator("..").innerText()).replace(toggle, "").replace(/\s+/gu, " ").trim();

/** 21항을 그대로 옮긴 셈. 모든 줄, 빈칸 빼고, 가장 많은 값, 같으면 평가표 순서로 뒤쪽 줄. */
function most(rows: { fields: Fields }[], name: keyof Fields) {
  const values = rows.map(row => row.fields[name] ?? "").filter(Boolean);
  const count = (value: string) => values.filter(other => other === value).length;
  return values.findLast(value => count(value) === Math.max(...values.map(count)))!;
}
async function top21(f: Browser, id: string, why: string) {
  const rows = await f.rows(id);
  const want = [most(rows, "owner"), most(rows, "due")];
  await expect.poll(() => top(f.p), { message: why }).toBe(show(want[0], want[1]));
  return want;
}
/** 위험을 하나 더하고, 보낸 값이 윗줄에 보이던 값과 같은지 본다. */
async function add(f: Browser, id: string, hazard: string, want: string[]) {
  const panel = disclosure(f.p, "위험 더하기");
  if (!(await panel.locator("..").evaluate(element => (element as HTMLDetailsElement).open))) await panel.click();
  await field(f.p, "일").fill("QA 새 일");
  await field(f.p, "위험").fill(hazard);
  await field(f.p, "대책").fill("QA 통로 표시");
  await button(f.p, "더하기").click();
  await expect.poll(async () => (await f.rows(id)).some(row => row.fields.hazard === hazard)).toBe(true);
  const row = (await f.rows(id)).find(item => item.fields.hazard === hazard)!;
  expect([row.fields.owner, row.fields.due], hazard).toEqual(want);
}
async function patch(f: Browser, row: Row, fields: Fields & { controlMeasure?: string }) {
  const result = await f.write("assessments/" + row.id, { fields }, "PATCH");
  expect(result.status, JSON.stringify(result.body)).toBe(200);
}
/** 처음 만들기로 만든 평가표. 기본값을 쓰는 줄을 넘긴 수만큼만 남기고 맡을 사람과 기한을 정한다. */
async function sheet(f: Browser, ...fields: Fields[]) {
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  f.db.tables.assessments.splice(fields.length);
  f.db.tables.assessments.forEach((row, i) => {
    const raw = row.raw_values as unknown as { extra: Fields; origin: { defaultAssignment: boolean } };
    expect(raw.origin.defaultAssignment).toBe(true);
    Object.assign(raw.extra, { owner: member, due, ...fields[i] });
  });
  return id;
}
async function bulk(f: Browser, count: number, owner: string, date: string) {
  await button(f.p, toggle).click();
  const apply = button(f.p, /^\d+줄 바꾸기$/u);
  await apply.locator("..").getByLabel("맡을 사람", { exact: true }).fill(owner);
  await apply.locator("..").getByLabel("기한", { exact: true }).fill(date);
  await expect.poll(() => apply.innerText()).toBe(count + "줄 바꾸기");
  await apply.click();
  await f.p.getByText(new RegExp(count + "줄을 저장했어요", "u")).waitFor();
}

it.each(["바로", "다시 열고"])("delta 21 §21 · 모든 줄을 직접 고친 뒤 %s 더한 위험도 저장된 맡을 사람과 기한을 받는다", async when => {
  const f = await browser();
  const id = await sheet(f, {}, {});
  await openCycle(f.p, id);
  await bulk(f, 2, park, later);
  expect(await top21(f, id, "한꺼번에 바꾼 뒤")).toEqual([park, later]);
  // 대책만 고치고 맡을 사람과 기한은 건드리지 않는다. 저장하면 다음 줄이 저절로 열린다.
  await edit(f.p, (await f.rows(id))[0]);
  const box = f.p.locator("label").filter({ hasText: /^대책/u }).locator("textarea").filter({ visible: true }).first();
  const edited = async () => (await f.rows(id)).filter(row => /직접 고친/u.test(row.fields.controlMeasure)).length;
  for (const n of [1, 2]) {
    await expect.poll(async () => await box.count() ? await box.inputValue() : "직접 고친").not.toMatch(/직접 고친/u);
    await box.fill("QA 직접 고친 대책 " + n);
    await button(f.p, "저장하고 다음 줄").click();
    await expect.poll(edited).toBe(n);
    expect(await top21(f, id, n + "줄 고친 뒤")).toEqual([park, later]);
  }
  await expect.poll(async () => (await f.rows(id)).every(row => (row as unknown as { manualAssignment?: boolean }).manualAssignment)).toBe(true);
  if (when === "다시 열고") await openCycle(f.p, id);
  const want = await top21(f, id, "더하기 전");
  await add(f, id, "QA 새 넘어짐", want);
  expect(want).toEqual([park, later]);
});

it("delta 21 §21 · 직접 고친 줄과 기본값 줄을 함께 세고, 같으면 평가표 뒤쪽 줄의 값이다", async () => {
  const f = await browser();
  const id = await sheet(f, {}, {});
  const [first, second] = await f.rows(id);
  await patch(f, first, { owner: park, due: later });
  await openCycle(f.p, id);
  expect(await top21(f, id, "첫 줄만 직접 고침")).toEqual([member, due]);
  await patch(f, first, { owner: member, due });
  await patch(f, second, { owner: park, due: later });
  await openCycle(f.p, id);
  expect(await top21(f, id, "뒤쪽 줄을 직접 고침")).toEqual([park, later]);
  await add(f, id, "QA 새 넘어짐", [park, later]);
});

it("delta 21 §21 · 빈칸은 아무리 많아도 세지 않고, 사람과 기한은 따로 센다", async () => {
  const f = await browser();
  const id = await sheet(f, { owner: choi, due: "" }, { owner: "", due: later }, { owner: "", due: "" }, { owner: "", due: "" });
  await openCycle(f.p, id);
  expect(await top21(f, id, "열었을 때")).toEqual([choi, later]);
  await add(f, id, "QA 새 넘어짐", [choi, later]);
});

it.each([
  { label: "로그인한 사람", remembered: "", owner: member }, { label: "기억한 이름", remembered: choi, owner: choi },
])("delta 21 §21 · 모든 줄이 비었을 때만 $label과 기본 기한을 쓴다", async ({ remembered, owner }) => {
  const f = await browser();
  const id = await sheet(f, { owner: "", due: "" }, { owner: "", due: "" });
  await openCycle(f.p, id);
  if (remembered) {
    await f.p.evaluate(([key, value]) => localStorage.setItem(key, value), ["safeclaw:first-time-owner:" + f.scope.siteId, remembered]);
    await openCycle(f.p, id);
  }
  // 기본 기한은 평가표를 만든 날(한국 날짜)에서 14일 뒤다.
  const normal = new Date(Date.parse(f.db.tables.cycles[0].created_at!) + (14 * 24 + 9) * 3_600_000).toISOString().slice(0, 10);
  await expect.poll(() => top(f.p)).toBe(show(owner, normal));
  await add(f, id, "QA 새 넘어짐", [owner, normal]);
  // 한 줄이라도 있으면 그 값이다.
  const [first] = await f.rows(id);
  await patch(f, first, { owner: park, due: later });
  const added = (await f.rows(id)).at(-1)!;
  await patch(f, added, { owner: "", due: "" });
  await openCycle(f.p, id);
  expect(await top21(f, id, "한 줄만 있음")).toEqual([park, later]);
});

it("delta 21 §21 · 이월한 평가표에서 한꺼번에 바꾼 값도 윗줄과 새 위험에 쓰인다", async () => {
  const f = await browser();
  const from = await sheet(f, { owner: "", due: "" }, { owner: "", due: "" });
  await f.finalize(from);
  const { cycle } = await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 이월", previousCycleId: from });
  const id = (cycle as { id: string }).id;
  await f.post("carryover", { cycleId: id, fromCycleId: from });
  await openCycle(f.p, id);
  await bulk(f, 2, park, later);
  expect(await top21(f, id, "저장 직후")).toEqual([park, later]);
  await add(f, id, "QA 새 넘어짐", [park, later]);
  await openCycle(f.p, id);
  expect(await top21(f, id, "다시 연 뒤")).toEqual([park, later]);
});
