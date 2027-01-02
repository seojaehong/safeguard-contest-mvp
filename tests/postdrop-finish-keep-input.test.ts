import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { button, memberBundle, openCycle, scope } from "./acceptance/helpers/launch-ux-d-page";

// 자료를 받거나 확정하는 동안 적던 내용이 사라지거나 옛 값이 나가지 않아야 한다.
describe("받기 화면은 적던 내용을 지키고, 저장 안 한 고침이 있으면 확정하지 않는다", { timeout: 60_000 }, () => {
  let browser: Browser;
  let assets: Awaited<ReturnType<typeof memberBundle>>;
  beforeAll(async () => {
    assets = await memberBundle();
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 60_000);

  // 받을 때마다 다른 자료 번호를 준다
  async function newFiles(page: Page) {
    let n = 0;
    await page.route(/\/ledger\/(?:education|tbm)-exports$/u, route => {
      n += 1;
      const fileName = "자료" + n + ".pptx";
      return route.fulfill({ status: 201, json: { download: { url: "http://127.0.0.1/file?name=" + encodeURIComponent(fileName), fileName, expiresInSeconds: 600 },
        artifact: { id: "file-" + n, edition: "1판 TBM 카드 " + route.request().postDataJSON().workDate, issued_at: "2026-12-13T00:00:0" + n + "Z" }, shownRisks: [], slides: [], omitted: [], overflowEstimates: [] } });
    });
  }

  it("교육 기록과 작업 전 점검 일지를 적다가 자료를 다시 받아도 적은 내용이 남는다", async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    try {
      await openCycle(page, assets, { confirmed: true, connectLedger: newFiles });
      const finish = page.locator("#risk-step-finish");
      await finish.locator("summary").filter({ hasText: /^회의·교육 자료/ }).click();
      await button(page, "교육 교안 PPT 받기").click();
      const role = finish.getByLabel("교육자 역할").first();
      await role.fill("작업반장");
      await button(page, "교육 교안 PPT 받기").click();
      await finish.getByText("자료2.pptx", { exact: false }).first().waitFor({ state: "attached" });
      expect(await role.inputValue()).toBe("작업반장");
      // 작업 전 점검 일지도 같다
      await finish.locator("summary").filter({ hasText: /^작업 전 점검 기록/ }).click();
      // 카드를 받기 전에 적기 시작한 일지에 나중 카드가 저절로 붙지 않는다
      const card = finish.getByLabel("사용한 카드");
      const leader = finish.getByLabel("진행 역할").first();
      await leader.fill("현장 반장");
      const chosen = await card.inputValue();
      await button(page, "작업 전 점검(TBM) 자료 받기").click();
      await page.waitForFunction(() => JSON.stringify({ ...sessionStorage }).includes("자료3.pptx"));
      expect(await leader.inputValue()).toBe("현장 반장");
      expect(await card.locator("option").count()).toBeGreaterThan(1);
      expect(await card.inputValue()).toBe(chosen);
      // 작업일을 바꾼 뒤 그날의 카드를 받아도 같다. 직접 고른 카드만 붙는다
      await finish.locator("details", { has: page.getByText(/^작업 전 점검 기록/) }).last().getByLabel("작업일").fill("2026-11-20");
      const exportDay = button(page, "작업 전 점검(TBM) 자료 받기").locator("xpath=preceding-sibling::label[1]").getByLabel("작업일");
      await exportDay.fill("2026-11-20");
      await button(page, "작업 전 점검(TBM) 자료 받기").click();
      await expect.poll(() => card.locator("option").count()).toBe(2);
      expect(await card.inputValue()).toBe("");
      expect(await leader.inputValue()).toBe("현장 반장");
    } finally {
      await page.close();
    }
  });

  it("처음 만들어요에서 교안을 받으면 묶음이 열려 교육 기록 양식이 보인다", async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(5_000);
    try {
      // 도우미의 마지막 단계 이름은 처음 만들어요 회차와 다르다. 아래 기다림이 실제 확인이다.
      await openCycle(page, assets, { confirmed: true, connectLedger: async p => {
        await newFiles(p);
        await p.route("**/ledger/assessments?**", route => route.fulfill({ json: {
          cycle: { id: scope.cycleId, cycle_label: "합성 회차", assessment_type: "initial", status: "confirmed" }, bindings: [], scales: [],
          assessments: [{ id: "row0", firstTime: true, fields: { process: "정리", hazard: "선반 낙하", controlMeasure: "통로 확보", owner: "반장" }, scale: { riskLevel: "낮음" }, acceptable: "yes" }]
        } }));
      } }).catch(() => undefined);
      const finish = page.locator("#risk-step-finish");
      const form = finish.getByText("교육 기록하기", { exact: true });
      await finish.locator("summary").filter({ hasText: /^회의·교육 자료/ }).click();
      expect(await form.isVisible()).toBe(false);
      await button(page, "교육 교안 PPT 받기").click();
      await form.waitFor();
    } finally {
      await page.close();
    }
  });

  it("허용 조건을 적고 저장하지 않았으면 확정하지 않고, 엑셀에 이전 내용이 나간다고 알린다", async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    try {
      await openCycle(page, assets, {});
      const nav = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
      await nav.getByRole("button", { name: /^고치기/ }).click();
      await page.getByLabel(/허용 가능 여부$/).filter({ visible: true }).first().selectOption("conditional");
      await page.getByLabel("허용 조건").filter({ visible: true }).first().fill("안전모 착용");
      await nav.getByRole("button", { name: /^확정·내려받기/ }).click();
      await page.getByText("저장하지 않은 줄 1개는 엑셀에 이전 내용으로 나가요.").waitFor();
      await page.locator("summary").filter({ hasText: /^평가 확정/ }).click();
      await page.getByRole("alert").filter({ hasText: "저장하지 않은 줄이 1개" }).waitFor();
      expect(await button(page, "평가 확정하기").isDisabled()).toBe(true);
    } finally {
      await page.close();
    }
  });

  it("행을 고치고 저장하지 않았으면 확정하지 않고 고치던 곳으로 보낸다", async () => {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    try {
      const posts = await openCycle(page, assets, {});
      const nav = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
      await nav.getByRole("button", { name: /^고치기/ }).click();
      const row = page.locator("[id^=risk-edit-]").first();
      await row.locator("summary").first().click();
      const owner = row.getByLabel(/담당/).first();
      await owner.fill("이반장");
      await nav.getByRole("button", { name: /^확정·내려받기/ }).click();
      await page.locator("summary").filter({ hasText: /^평가 확정/ }).click();
      expect(await button(page, "평가 확정하기").isDisabled()).toBe(true);
      await page.getByRole("alert").filter({ hasText: "저장하지 않은 줄이 1개" }).getByRole("button", { name: "저장하러 가기" }).click();
      expect(await owner.inputValue()).toBe("이반장");
      expect(posts("confirm")).toHaveLength(0);
    } finally {
      await page.close();
    }
  });
});
