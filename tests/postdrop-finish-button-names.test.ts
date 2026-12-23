import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberBundle, openCycle, type Options } from "./acceptance/helpers/launch-ux-d-page";

// 261223 점검 — 「확정 화면 이름 없는 꺼진 버튼 2개」의 정체는 접힌 묶음 안의 「참여 기록 추가」·「일지 저장」이다.
// 둘 다 글자 이름과 꺼진 이유(aria-describedby)가 있고, 접혀 있는 동안은 접근성 트리에 나오지 않는다.
// 접힌 묶음 안은 그려지지 않아 화면 글자만 읽는 점검 도구에는 빈 이름으로 보인다. 고칠 결함이 없어 이 상태를 고정만 한다.
describe("확정 화면 버튼의 접근성 이름", { timeout: 60_000 }, () => {
  let browser: Browser;
  let assets: Awaited<ReturnType<typeof memberBundle>>;
  beforeAll(async () => {
    assets = await memberBundle();
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 60_000);

  const finish = (page: Page) => page.locator("#risk-step-finish");
  const nameless = (page: Page) => finish(page).getByRole("button", { name: /^\s*$/, includeHidden: true });
  const disabledNames = (page: Page) => finish(page).locator("button:disabled").evaluateAll(buttons => buttons.map(button => button.textContent));
  async function openAll(page: Page) {
    await finish(page).locator("details").evaluateAll(all => all.forEach(item => { (item as HTMLDetailsElement).open = true; }));
  }

  const cases: [string, Options, string[]][] = [
    ["확정 전", {}, ["회의 후 확정본 받기", "참여 기록 추가", "회의 결과 전파본 받기", "일지 저장"]],
    ["확정 뒤", { confirmed: true }, ["참여 기록 추가", "일지 저장"]],
    ["올린 서식을 확정한 뒤", { confirmed: true, uploaded: true }, ["참여 기록 추가", "일지 저장"]],
  ];
  it.each(cases)("%s — 접힌 묶음 안까지 이름 없는 버튼이 없다", async (_label, options, disabled) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(10_000);
    try {
      await openCycle(page, assets, options);
      expect(await finish(page).getByRole("button", { includeHidden: true }).count()).toBeGreaterThan(5);
      expect(await nameless(page).count()).toBe(0);
      expect(await disabledNames(page)).toEqual(disabled);

      await openAll(page);
      expect(await nameless(page).count()).toBe(0);
      // 꺼진 버튼은 왜 꺼졌는지 읽어 준다
      for (const name of disabled) {
        const button = finish(page).getByRole("button", { name, exact: true, disabled: true });
        const hint = await button.getAttribute("aria-describedby");
        expect(hint, name).toBeTruthy();
        expect((await page.locator("#" + hint).innerText()).trim(), name).not.toBe("");
      }

      // 자기시험 — 이름 없는 꺼진 버튼이 생기면 이 검사가 잡는다
      await finish(page).evaluate(root => {
        const button = document.createElement("button");
        button.disabled = true;
        root.querySelector("details")!.append(button);
      });
      expect(await nameless(page).count()).toBe(1);
    } finally {
      await page.close();
    }
  });
});
