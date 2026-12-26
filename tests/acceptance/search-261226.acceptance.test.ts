import type { Page } from "playwright";
import { afterEach, describe, expect, it } from "vitest";
import { button, field, finish, origin, receive, sheet, today, workspace } from "./one-path-fixture";

// 업종 검색 고침(1~5), 거꾸로 적은 평가 날짜(6), 휴대폰 입력칸 글자(7).
const confirm = "확정하고 엑셀 받기";
const popular = ["한식당", "카페", "미용실", "온라인 쇼핑몰", "학원·공부방", "화물 운송"];
const search = (p: Page) => p.getByRole("searchbox", { name: "업종 검색", exact: true });
const results = (p: Page) => p.locator('button[aria-pressed="false"]:visible').evaluateAll(items =>
  items.map(item => item.querySelector("span")?.firstChild?.textContent?.trim() ?? ""));
const said = (p: Page, text: string | RegExp) => p.getByText(text, { exact: true }).filter({ visible: true }).count();
const isoDay = (offset: number) => new Date(Date.parse(today) + offset * 86_400_000).toISOString().slice(0, 10);

describe("업종 검색", { timeout: 60_000 }, () => {
  const setup = workspace();
  const searching = async (guest = false) => {
    const f = await setup();
    if (guest) await f.p.goto(origin + "/#guest"); else await f.member();
    await button(f.p, /^처음 만들어요/).click();
    await search(f.p).waitFor();
    return f.p;
  };

  it("1 흔한 가게 이름은 맞는 사업이 첫 결과다", async () => {
    const p = await searching();
    for (const [word, first] of [["치과", "의원"], ["피부과", "의원"], ["한의원", "의원"], ["꽃집", "소매 매장"], ["안경점", "소매 매장"],
      ["휴대폰", "소매 매장"], ["서점", "소매 매장"], ["필라테스", "헬스장"], ["요가", "헬스장"], ["고깃집", "한식당"], ["타이어", "카센터"]]) {
      await search(p).fill(word);
      expect.soft((await results(p))[0], word).toBe(first);
      expect.soft(await said(p, "비슷한 사업"), word).toBe(0);
    }
    await search(p).fill("횟집");
    expect.soft((await results(p))[0], "횟집").toMatch(/^일식집/u);
  });

  it.each([false, true])("2 자료가 없는 말은 없다고 알리고 번호로 찾기와 자주 찾는 사업 여섯 개를 보인다 (비회원=%s)", async guest => {
    const p = await searching(guest);
    for (const word of ["노래방", "주유소", "PC방", "당구장", "키즈카페", "캠핑장", "애견미용", "여행사"]) {
      await search(p).fill(word);
      expect.soft(await said(p, "비슷한 사업"), word).toBe(0);
      expect.soft(await said(p, /^찾는 업종이 없어요/u), word).toBe(1);
      expect.soft(await said(p, "자주 찾는 사업"), word).toBe(1);
      expect.soft(await results(p), word).toEqual(popular);
      expect.soft(await p.getByRole(guest ? "link" : "button", { name: /^사업자번호로 찾기/u }).filter({ visible: true }).count(), word).toBe(1);
    }
  });

  it("3 넓은 말은 사업 하나를 골라 주지 않는다", async () => {
    const p = await searching();
    for (const word of ["공장", "사무실", "점포", "주방", "학교"]) {
      await search(p).fill(word);
      expect.soft(await said(p, "비슷한 사업"), word).toBe(0);
      // 자주 찾는 사업은 검색 결과가 아니라 여섯 개를 늘 함께 보인다.
      expect.soft(await results(p), word).toEqual(popular);
    }
  });

  it("4 이름이 맞는 업종이 먼저 나온다", async () => {
    const p = await searching();
    for (const [word, label] of [["축사", "축산업"], ["이사", "구역화물"], ["타일", "타일"], ["미장", "미장"]]) {
      await search(p).fill(word);
      const first = await p.locator('button[aria-pressed="false"]:visible').first().innerText();
      expect.soft(first.replace(/\s/gu, ""), word).toContain(label);
      expect.soft(await said(p, "비슷한 사업"), word).toBe(0);
    }
  });

  it("5 자판을 잘못 누른 말은 비슷한 사업을 찾아 준다", async () => {
    const p = await searching();
    for (const [word, label] of [["미용싫", "미용실"], ["스마트스토엉", "온라인 쇼핑몰"]]) {
      await search(p).fill(word);
      expect.soft(await said(p, "비슷한 사업"), word).toBe(1);
      expect.soft(await results(p), word).toContain(label);
    }
  });
});

describe("거꾸로 적은 평가 날짜", { timeout: 60_000 }, () => {
  const setup = workspace();
  const reversed = async () => {
    const f = await setup([sheet("dates")]);
    await f.open("dates");
    await finish(f.p);
    await field(f.p, /함께 본 직원 수/).fill("3");
    await button(f.p, "평가 기록 바꾸기").click();
    await f.p.locator("summary").filter({ hasText: "자세히 적기" }).click();
    await field(f.p, "평가를 마친 날").fill(isoDay(-1));
    return f;
  };
  const alert = (p: Page) => p.getByRole("alert").filter({ hasText: "평가를 마친 날" }).filter({ visible: true });

  it.each([["평가를 마친 날", 0], ["평가를 마친 날", 1], ["평가한 날", -1], ["평가한 날", -2]] as const)(
    "6 마친 날이 앞서면 확정을 보내지 않고 알리며, 「%s」을 고치면(%i일) 확정된다", async (label, offset) => {
      const { p, log, calls } = await reversed();
      const writes = () => log.filter(call => call.method !== "GET" && call.path !== "usage").map(call => call.method + " " + call.path);
      const before = writes();
      await button(p, confirm).click();
      await alert(p).waitFor({ timeout: 3_000 });
      await p.waitForTimeout(500);
      expect(writes()).toEqual(before);
      await field(p, label).fill(isoDay(offset));
      await expect.poll(() => alert(p).count()).toBe(0);
      await receive(p, confirm);
      expect(calls("confirm").map(call => call.status)).toEqual([200]);
      const saved = Object.assign({ conductedFrom: today }, ...calls("cycles/dates", "PATCH").map(call => call.body));
      expect(saved.conductedTo >= saved.conductedFrom, JSON.stringify(saved)).toBe(true);
    });

  it("6 날짜 칸을 접어 둔 채 확정해도 보내지 않고 고칠 칸을 펼친다", async () => {
    const { p, calls } = await reversed();
    await button(p, "평가 기록 바꾸기").click();
    expect(await field(p, "평가한 날").count()).toBe(0);
    await button(p, confirm).click();
    await alert(p).waitFor({ timeout: 3_000 });
    expect(await field(p, "평가한 날").count()).toBe(1);
    expect(calls("confirm")).toEqual([]);
  });

  it.each([["펼친 채", 360], ["접은 채", 360], ["펼친 채", 390], ["접은 채", 390]] as const)(
    "6 날짜 칸을 %s 폭 %i 화면 아래쪽의 확정 단추를 누르면 고칠 곳을 알리는 말이 함께 보인다", async (state, width) => {
      const saved = sheet("saved");
      saved.cycle.conducted_to = today;
      const { p, open, calls } = await setup([saved]);
      await p.setViewportSize({ width, height: 780 });
      await open("saved");
      await finish(p);
      await field(p, /함께 본 직원 수/).fill("3");
      await button(p, "평가 기록 바꾸기").click();
      await field(p, "평가한 날").fill(isoDay(1));
      if (state === "접은 채") await button(p, "평가 기록 바꾸기").click();
      await button(p, confirm).evaluate(item => item.scrollIntoView({ block: "end", behavior: "instant" }));
      await button(p, confirm).click();
      await p.waitForTimeout(700);
      expect(calls("confirm")).toEqual([]);
      const seen = await p.getByRole("alert").evaluateAll(items => items.filter(item => item.textContent!.includes("평가를 마친 날"))
        .map(item => { const box = item.getBoundingClientRect(); return { top: Math.round(box.top), bottom: Math.round(box.bottom), screen: innerHeight }; }));
      const ends = await field(p, "평가를 마친 날").count();
      expect(seen.some(box => box.top >= 0 && box.bottom <= box.screen), `알림 자리 ${JSON.stringify(seen)}, 「평가를 마친 날」 칸 ${ends}개`).toBe(true);
    });
});

describe("휴대폰 입력칸", { timeout: 60_000 }, () => {
  const setup = workspace();
  const contexts: { close(): Promise<void> }[] = [];
  afterEach(async () => { for (const context of contexts.splice(0)) await context.close(); });
  async function phone(width: number) {
    const f = await setup([sheet("phone")]);
    const context = await f.p.context().browser()!.newContext({ viewport: { width, height: 780 }, hasTouch: true, isMobile: true,
      deviceScaleFactor: 2, locale: "ko-KR", timezoneId: "Asia/Seoul", serviceWorkers: "block" });
    contexts.push(context);
    const tab = await context.newPage();
    await f.attach(tab);
    await f.member(tab);
    expect(await tab.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    return tab;
  }
  /**
   * 글자 크기, 칸의 자리, 날짜가 다 보이는 데 드는 너비를 잰다. 너비는 「2026-12-23」과 「2026. 12. 23.」 가운데 긴 글자에
   * 안쪽 여백과 달력 그림(20px)을 더한 값이다. 그림 앞 여백은 좁은 칸에서 줄어들어 넣지 않는다.
   */
  const measure = (p: Page) => p.locator("input:visible, select:visible, textarea:visible").evaluateAll(items => items
    .filter(item => !["checkbox", "radio", "file"].includes((item as HTMLInputElement).type)).map(item => {
      const box = item.getBoundingClientRect(), style = getComputedStyle(item), pen = document.createElement("canvas").getContext("2d")!;
      pen.font = style.font;
      const need = Math.max(...["2026-12-23", "2026. 12. 23."].map(day => pen.measureText(day).width + (parseFloat(style.letterSpacing) || 0) * day.length))
        + 20 + [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce((sum, size) => sum + parseFloat(size), 0);
      return { name: item.closest("label")?.textContent?.trim().slice(0, 14) ?? "", type: (item as HTMLInputElement).type,
        font: parseFloat(getComputedStyle(item).fontSize), left: box.left, right: box.right, width: box.width, need };
    }));
  const wide = (p: Page) => p.evaluate(() => [document.documentElement.scrollWidth, document.body.scrollWidth, innerWidth]);
  async function check(p: Page, width: number, least: number) {
    const fields = await measure(p);
    expect(fields.length).toBeGreaterThanOrEqual(least);
    expect.soft(fields.filter(item => item.font < 16), "16px 보다 작은 칸").toEqual([]);
    expect.soft(fields.filter(item => item.left < 0 || item.right > width), "화면 밖으로 나간 칸").toEqual([]);
    expect.soft(fields.filter(item => item.type === "date" && item.width < item.need), "날짜 끝이 잘린 칸").toEqual([]);
    expect.soft(Math.max(...await wide(p)), "가로로 넘친 화면").toBe(width);
    if (process.env.QA_SHOT_DIR) await p.screenshot({ path: `${process.env.QA_SHOT_DIR}/${least > 1 ? "receive" : "search"}-${width}.png`, fullPage: true });
    return fields;
  }

  it.each([360, 375, 390])("7 폭 %i 업종 검색칸은 16px 이상이고 화면이 넘치지 않는다", async width => {
    const p = await phone(width);
    await button(p, /^처음 만들어요/).click();
    await search(p).fill("노래방");
    expect((await check(p, width, 1)).some(item => item.type === "search")).toBe(true);
  });

  it.each([360, 375, 390])("7 폭 %i 받기 화면의 날짜 칸은 16px 이상이고 끝까지 보인다", async width => {
    const p = await phone(width);
    const choice = p.getByRole("combobox", { name: /^(회차|평가표)$/ });
    const picker = p.locator("summary, button, a").filter({ hasText: /^저장한 평가표 열기$/ }).filter({ visible: true }).first();
    await picker.waitFor();
    if (!(await choice.isVisible())) await picker.click();
    await choice.selectOption("phone");
    await finish(p);
    await field(p, /함께 본 직원 수/).fill("3");
    await button(p, "참여 방법 바꾸기").click();
    await button(p, "평가 기록 바꾸기").click();
    await p.locator("summary").filter({ hasText: "자세히 적기" }).click();
    await field(p, "평가를 마친 날").fill(today);
    expect((await check(p, width, 6)).filter(item => item.type === "date").length).toBe(4);
    // 재는 방법 확인: 실제로 끝이 잘리는 폭으로 좁히면 잘렸다고 나와야 한다.
    await field(p, "평가를 마친 날").evaluate(item => { (item as HTMLElement).style.width = "120px"; });
    expect((await measure(p)).filter(item => item.type === "date" && item.width < item.need)).toHaveLength(1);
  });
});
