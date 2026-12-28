import { expect, it } from "vitest";
import { browserTests, button, proposal } from "./helpers/delta11";
import { forType } from "./helpers/reviewed-source";
import { mark, openJobs, preview, saveVisibleRows, shownMark, startProposal, type BrowserFixture } from "./helpers/delta17-proposal";

const browser = browserTests();
const restaurants = "91002";

/** 카페 제안에서 한 줄은 빼고 한 줄은 있어요로 표시한다. */
async function marked() {
  const base = await browser();
  const f = await startProposal(base, restaurants, "cafe");
  const [gone, kept] = preview(f);
  await mark(f, gone, "빼기");
  await mark(f, kept, "있어요");
  const search = f.p.getByRole("searchbox", { name: "업종 검색" });
  const typeGroup = f.p.getByRole("group", { name: "사업 유형" });
  /** 「일 더하거나 빼기」에서 이전을 눌러 업종 화면까지 간다. */
  const toBusiness = async () => {
    if (await proposal(f.p).isVisible()) await openJobs(f);
    for (let step = 0; step < 4 && !(await search.isVisible()); step++) await button(f.p, "이전").click();
    await search.waitFor();
  };
  const other = async () => { await button(f.p, /^그 밖의 음식점(?:\s|$)/u).click(); await typeGroup.waitFor(); };
  const cafe = forType("cafe").label;
  const choose = async (label: string) => {
    await typeGroup.getByRole("button", { name: label, exact: true }).click();
    await proposal(f.p).waitFor();
  };
  const find = async (text: string, name: RegExp) => { await search.fill(text); await button(f.p, name).first().click(); };
  const shown = async () => [await shownMark(f as BrowserFixture, gone.hazard), await shownMark(f as BrowserFixture, kept.hazard)];
  expect(await shown()).toEqual(["빼기", "있어요"]);
  return { ...f, gone, kept, cafe, typeGroup, search, toBusiness, other, choose, find, shown };
}

it("delta 21 §41 · 업종 화면까지 돌아가 같은 카페를 다시 고르면 빼 둔 위험이 평가표에 들어가지 않는다", async () => {
  const f = await marked();
  const before = preview(f).map(row => row.key);
  await f.toBusiness();
  await f.other();
  await f.choose(f.cafe);
  expect(preview(f).map(row => row.key)).toEqual(before);
  expect(await f.shown()).toEqual(["빼기", "있어요"]);
  const { saved } = await saveVisibleRows(f);
  expect(saved).toHaveLength(before.length - 1);
  expect(saved.some(row => row.fields.hazard === f.gone.hazard)).toBe(false);
});

it("delta 21 §41 · 유형을 고르기 전에 업종 화면으로 다시 돌아가기를 되풀이해도 같은 카페면 표시가 남는다", async () => {
  const f = await marked();
  await f.toBusiness();
  for (let n = 0; n < 2; n++) {
    await f.other();
    await button(f.p, "이전").click();
    await f.search.waitFor();
  }
  await f.other();
  await f.choose(f.cafe);
  expect(await f.shown()).toEqual(["빼기", "있어요"]);
});

it("delta 21 §41 · 유형 화면까지만 돌아가 같은 카페를 다시 골라도 표시가 남는다", async () => {
  const f = await marked();
  await openJobs(f);
  await button(f.p, "이전").click();
  await f.typeGroup.waitFor();
  await f.choose(f.cafe);
  expect(await f.shown()).toEqual(["빼기", "있어요"]);
});

it("delta 21 §41 · 다른 유형으로 옮기면 그 유형에도, 다시 돌아온 카페에도 표시가 남지 않는다", async () => {
  const f = await marked();
  await f.toBusiness();
  await f.other();
  const names = (await f.typeGroup.getByRole("button").evaluateAll(items => items.map(item => item.getAttribute("aria-label") ?? ""))).filter(Boolean);
  await f.choose(names.find(name => name !== f.cafe)!);
  for (const row of [f.gone, f.kept]) if (preview(f).some(item => item.hazard === row.hazard)) expect(await shownMark(f, row.hazard)).toBe("제안");
  await f.toBusiness();
  await f.other();
  await f.choose(f.cafe);
  expect(await f.shown()).toEqual(["제안", "제안"]);
});

it("delta 21 §41 · 다른 업종으로 옮겼다가 카페로 돌아오면 표시가 남지 않는다", async () => {
  const f = await marked();
  await f.toBusiness();
  await f.find("은행 지점", /^은행 지점(?:\s|$)/u);
  await proposal(f.p).waitFor();
  await f.toBusiness();
  await f.search.fill("");
  await f.other();
  await f.choose(f.cafe);
  expect(await f.shown()).toEqual(["제안", "제안"]);
});

it("delta 21 §41 · 「여기에 없어요」로 옮기면 빈 일 고르기가 나오고, 카페로 돌아와도 표시가 남지 않는다", async () => {
  const f = await marked();
  await f.toBusiness();
  await f.other();
  await button(f.p, "여기에 없어요").click();
  await f.typeGroup.waitFor({ state: "hidden" });
  expect(await f.p.getByRole("checkbox", { checked: true }).count()).toBe(0);
  await button(f.p, "이전").click();
  await f.typeGroup.waitFor();
  await f.choose(f.cafe);
  expect(await f.shown()).toEqual(["제안", "제안"]);
});
