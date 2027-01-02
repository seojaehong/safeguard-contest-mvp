import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  button, disclosure, label, member, memberBundle, openCycle, scope, site, today,
} from "./helpers/launch-ux-d-page";

const excel = "엑셀 받기";
const materials = [
  ["회의 전 검토안 PPT 받기", "meeting-exports", { kind: "pre" }, "검토안.pptx"],
  ["회의 후 확정본 받기", "meeting-exports", { kind: "final" }, "확정본.pptx"],
  ["회의 결과 전파본 받기", "meeting-exports", { kind: "broadcast" }, "전파본.pptx"],
  ["교육 교안 PPT 받기", "education-exports", { course: "regular", educationDate: today }, "교안.pptx"],
  ["작업 전 점검(TBM) 자료 받기", "tbm-exports", { workDate: today }, "작업전점검.pptx"],
] as const;
const group = (page: Page) => disclosure(page, /^회의·교육 자료/).filter({ visible: true });
const downloads = (page: Page) => {
  const main = page.getByRole("main");
  const name = /^(?!확정·내려받기).*(?:받기|다운로드)/;
  return main.getByRole("button", { name }).or(main.getByRole("link", { name })).filter({ visible: true });
};

async function checkPrimary(page: Page) {
  const water = "rgb(0, 106, 142)";
  const waterHover = "rgb(0, 83, 111)";
  const finish = page.locator("#risk-step-finish");
  const controls = downloads(page).or(group(page)).or(finish.getByRole("button")).or(finish.locator("summary:visible"));
  const fills = await controls.evaluateAll(elements => elements.map(el => {
    const { backgroundColor, color } = getComputedStyle(el);
    return { name: el.textContent?.trim(), fill: backgroundColor, text: color, hovered: el.matches(":hover") };
  }));
  const primary: (string | undefined)[] = [];
  for (const [index, { name, fill, text, hovered }] of fills.entries()) {
    if (fill === water || fill === waterHover) {
      expect(await controls.nth(index).and(button(page, excel)).count(), name).toBe(1);
      expect(fill, name).toBe(hovered ? waterHover : water);
      expect(text, name).toBe("rgb(255, 255, 255)");
      primary.push(name);
    } else {
      // Reject legacy blue and orange even on secondary controls.
      const [r, g, b, alpha = 1] = fill.match(/[\d.]+/g)?.map(Number) ?? [];
      const legacyBlue = b >= 155 && b - r >= 85 && b - g >= 45 && g > r;
      const orange = r > g && g > b && r - b >= 85;
      expect(alpha >= 0.85 && (legacyBlue || orange), name + " " + fill).toBe(false);
    }
  }
  expect(primary).toEqual([excel]);
}

async function checkScreen(page: Page, width: number) {
  const visible = page.locator('button:visible, [role="button"]:visible, input[type="button"]:visible, input[type="submit"]:visible');
  const named = page.getByRole("button", { name: /\S/ });
  expect(await visible.and(named).count(), "All visible buttons need an accessible name").toBe(await visible.count());
  expect(await page.getByRole("button", { name: /^\s*$/ }).count()).toBe(0);
  expect(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])).toEqual([width, width]);
  await checkPrimary(page);
  for (const control of await downloads(page).or(group(page)).all()) {
    const box = await control.boundingBox();
    if (!box) throw new Error("Missing visible control");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
}

async function checkCollapsed(page: Page, width: number) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await checkScreen(page, width);
  const primary = button(page, excel);
  expect(await primary.isEnabled()).toBe(true);
  expect(await downloads(page).and(primary).count()).toBe(1);
  expect.soft(await downloads(page).allInnerTexts(), "Only the workbook should be exposed").toEqual([excel]);
  const toggles = await group(page).count();
  expect.soft(toggles, "One meeting and education disclosure").toBe(1);
  const box = await primary.boundingBox();
  if (!box) throw new Error("Missing workbook button");
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  expect(box.height).toBeGreaterThanOrEqual(44);
  if (toggles === 1) {
    const toggle = await group(page).boundingBox();
    if (!toggle) throw new Error("Missing disclosure bounds");
    expect(toggle.y + toggle.height).toBeLessThanOrEqual(844);
    expect(toggle.y >= box.y + box.height || (toggle.y + toggle.height > box.y && toggle.x >= box.x + box.width)).toBe(true);
  }
}

// Keep checking the actual downloads even on the baseline with no disclosure.
async function expand(page: Page) {
  const toggle = group(page);
  const count = await toggle.count();
  expect.soft(count, "The five materials must be opened with one disclosure").toBe(1);
  if (count === 1) await toggle.click();
  for (const [name] of materials) {
    expect(await button(page, name).isVisible(), name).toBe(true);
    expect(await button(page, name).isEnabled(), name).toBe(true);
  }
}

function watchExports(page: Page) {
  const requests: { method: string; path: string; body: unknown }[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (/\/(?:[\w-]+-)?exports$/.test(url.pathname)) {
      requests.push({ method: request.method(), path: url.pathname + url.search, body: request.postDataJSON() });
    }
  });
  return async (name: string, path: string, body: Record<string, unknown>, file: string) => {
    expect(requests).toEqual([]);
    const [download] = await Promise.all([page.waitForEvent("download"), button(page, name).click()]);
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toBe("SafeClaw " + file);
    expect(requests.splice(0)).toEqual([{ method: "POST", path: "/api/risk-v0/ledger/" + path, body }]);
  };
}

let assets: Awaited<ReturnType<typeof memberBundle>>;
let browser: Browser;
beforeAll(async () => {
  assets = await memberBundle();
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => { await browser?.close(); });

describe.each([1280, 390])("U1 확정·내려받기 %ipx", width => {
  let page: Page;
  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width, height: 844 }, timezoneId: "UTC", acceptDownloads: true });
    page.setDefaultTimeout(5000);
  });
  afterEach(async () => { await page?.context().close(); });

  it.each([false, true])("짧은 현장·회차는 한 줄, 엑셀과 접힌 묶음만 표시하고 기존 서식으로 받는다 (원본 %s)", async uploaded => {
    const receive = watchExports(page);
    await openCycle(page, assets, { confirmed: true, uploaded });
    const caption = page.getByText(site + " · " + label, { exact: true });
    expect(await caption.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
    })).toBe(1);
    await checkCollapsed(page, width);
    if (uploaded) {
      await receive(excel, "exports", scope, "원본.xlsx");
      await button(page, "건너뛰기").click();
      await page.getByRole("combobox", { name: "엑셀 서식" }).selectOption({ label: "기본 서식" });
    }
    await receive(excel, "standard-exports", { ...scope, siteName: site }, "기본.xlsx");
  }, 20_000);

  it("한 번 펼치면 기존 자료를 모두 받고 각 요청 본문과 파일명이 유지된다", async () => {
    const receive = watchExports(page);
    await openCycle(page, assets, { confirmed: true });
    await expand(page);
    await checkScreen(page, width);
    expect(await downloads(page).count()).toBe(materials.length + 1);
    for (const [name, path, extra, file] of materials) {
      await receive(name, path, { ...scope, siteName: site, ...extra }, file);
    }
  }, 25_000);

  it("꺼진 두 버튼에 이름과 사유가 있고, 확정 직후 접혔다가 펼치면 모두 활성화된다", async () => {
    await openCycle(page, assets, { uploaded: true });
    if (await group(page).isVisible() && !await button(page, /회의 후 확정본/).isVisible()) await group(page).click();
    await checkScreen(page, width);
    for (const name of [/회의 후 확정본/, /회의 결과 전파본/]) {
      const control = button(page, name);
      expect(await control.isDisabled()).toBe(true);
      const reason = /확정\s*(?:하면|한 뒤|한 후|해야|후|뒤|필요|전|이 필요)/;
      const explained = await control.and(page.getByRole("button", { name: reason })).count();
      const nearby = control.locator("xpath=ancestor::*[self::article or self::section or @role='group'][1]");
      expect(explained || await nearby.getByText(reason).filter({ visible: true }).count(), String(name)).toBeGreaterThan(0);
    }
    if (!await page.getByLabel(/완료일/).isVisible()) await disclosure(page, /^평가 확정(?!하기)/).click();
    await page.getByLabel(/완료일/).fill(today);
    await page.getByRole("textbox", { name: /확정자|확정한 사람/ }).fill(member);
    await button(page, "평가 확정하기").click();
    await page.getByRole("status").filter({ hasText: "평가를 확정했어요" }).waitFor();
    await checkCollapsed(page, width);
    await expand(page);
    await checkScreen(page, width);
    if (await group(page).count() === 1) {
      await group(page).click();
      await checkCollapsed(page, width);
    }
  }, 20_000);
});
