import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { riskWorkflowSteps } from "@/components/RiskWorkflowMenu";
import { button, memberBundle, openCycle } from "./acceptance/helpers/launch-ux-d-page";

// 261223 드랍 뒤 — 「그래도 지금 확정」으로 확정한 뒤에도 「정할 것 2행」이 그대로 보였다(확정한 회차는 고칠 수 없다).
describe("확정 뒤 단계 안내", () => {
  it("확정한 회차는 남은 수를 「남긴 것」으로, 마지막 단계는 「확정함」으로 알린다", () => {
    const base = { hasSource: true, hasRows: true, remaining: 2, confirmed: false, downloadReady: false };
    const tail = (input: typeof base) => riskWorkflowSteps(input).map(step => step.status).slice(3);
    expect(tail(base)).toEqual(["고칠 것 2", "아직"]);
    expect(tail({ ...base, confirmed: true })).toEqual(["남긴 것 2행", "확정함"]);
    expect(tail({ ...base, remaining: 0, confirmed: true })).toEqual(["끝남", "확정함"]);
    expect(tail({ ...base, remaining: 0, confirmed: true, downloadReady: true })).toEqual(["끝남", "끝남"]);
  });

  describe("확정 화면", { timeout: 60_000 }, () => {
    let browser: Browser;
    let assets: Awaited<ReturnType<typeof memberBundle>>;
    beforeAll(async () => {
      assets = await memberBundle();
      browser = await chromium.launch();
    }, 60_000);
    afterAll(async () => { await browser?.close(); }, 60_000);

    it.each([1280, 390])("%ipx 사유를 적고 확정하면 미완료 안내가 확정 뒤 상태에 맞게 바뀐다", async width => {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      page.setDefaultTimeout(10_000);
      try {
        const posts = await openCycle(page, assets, { required: 2, policy: "reason" });
        const nav = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
        await nav.getByRole("button", { name: "고치기 정할 것 2행", exact: true }).waitFor();

        await page.locator("summary").filter({ hasText: /^평가 확정/ }).click();
        await button(page, "그래도 지금 확정할래요").click();
        await page.getByRole("textbox", { name: "정할 것 2행이 남은 이유" }).fill("담당 지정은 다음 회의에서 합니다.");
        await button(page, "평가 확정하기").click();
        await expect.poll(() => posts("confirm").length).toBe(1);

        await nav.getByRole("button", { name: "고치기 남긴 것 2행", exact: true }).waitFor();
        await nav.getByRole("button", { name: "확정·내려받기 확정함", exact: true }).waitFor();
        const finish = page.locator("#risk-step-finish");
        expect(await finish.locator("summary").filter({ hasText: /^평가 확정/ }).innerText()).toBe("평가 확정 완료");
        expect(await finish.getByText("2행은 정하지 않고 확정했어요.", { exact: false }).isVisible()).toBe(true);
        // 확정한 회차는 고칠 수 없으니 「정할 것」「고칠 것」으로 부르지 않는다
        expect(await page.locator("body").innerText()).not.toMatch(/정할 것\s*\d+행|고칠 것\s*\d+/);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

        // Two required rows are grouped into one card, even after confirmation.
        for (const step of ["고치기", "점검 결과", "평가표 확인", "시작하기", "확정·내려받기"]) {
          const target = nav.getByRole("button", { name: new RegExp("^" + step + " ") });
          await target.click();
          await expect.poll(() => target.getAttribute("aria-current")).toBe("step");
          expect(await nav.getByRole("button", { name: "고치기 남긴 것 2행", exact: true }).count()).toBe(1);
          expect(await nav.innerText()).not.toMatch(/고칠 것|정할 것/);
        }
      } finally {
        await page.close();
      }
    });

    it("확정 전에는 고치기 카드 수와 확정 화면의 미결 행 수를 구분한다", async () => {
      const page = await browser.newPage();
      try {
        await openCycle(page, assets, { required: 2 });
        const nav = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
        await nav.getByRole("button", { name: "고치기 정할 것 2행", exact: true }).click();
        await expect.poll(() => nav.getByRole("button", { name: "고치기 고칠 것 1", exact: true }).count()).toBe(1);
      } finally {
        await page.close();
      }
    });

    it("공유 기록만 미결이면 확정 뒤에도 끝났다고 하지 않는다", async () => {
      const page = await browser.newPage();
      try {
        await openCycle(page, assets, {
          confirmed: true,
          connectLedger: async page => {
            await page.route("**/api/risk-v0/ledger/quality**", route => route.fulfill({ json: {
              policy: "reason", summary: { required: 0, warning: 1 },
              findings: [{ ruleId: "RQ-S02", level: "warning", message: "공유 기록을 확인해 주세요.", basis: [], target: { kind: "cycle" } }],
            } }));
          },
        });
        const nav = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
        await nav.getByRole("button", { name: "고치기 기록 확인", exact: true }).click();
        await page.getByRole("heading", { name: "고치기", exact: true }).waitFor();
        expect(await nav.getByRole("button", { name: "고치기 기록 확인", exact: true }).count()).toBe(1);
      } finally {
        await page.close();
      }
    });

    it("확정 뒤 점검 결과를 다시 읽지 못하면 옛 결과로 「정하지 않았다」고 하지 않는다", async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(10_000);
      try {
        await openCycle(page, assets, { required: 2, policy: "reason" });
        await page.route("**/api/risk-v0/ledger/quality**", route => route.fulfill({ status: 503, json: { message: "잠시 뒤 다시 해 주세요." } }));
        await page.locator("summary").filter({ hasText: /^평가 확정/ }).click();
        await button(page, "그래도 지금 확정할래요").click();
        await page.getByRole("textbox", { name: "정할 것 2행이 남은 이유" }).fill("다음 회의에서 합니다.");
        await button(page, "평가 확정하기").click();
        const finish = page.locator("#risk-step-finish");
        await finish.getByText("평가를 확정했어요.", { exact: false }).waitFor();
        expect(await page.locator("body").innerText()).not.toMatch(/정하지 않고 확정|남긴 것/);
        expect(await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name: "고치기 기록 확인", exact: true }).count()).toBe(1);
      } finally {
        await page.close();
      }
    });

    it("남은 것 없이 확정한 회차는 「평가를 확정했어요.」만 보인다", async () => {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(10_000);
      try {
        await openCycle(page, assets, { confirmed: true });
        const nav = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
        await nav.getByRole("button", { name: "확정·내려받기 확정함", exact: true }).waitFor();
        await nav.getByRole("button", { name: "고치기 끝남", exact: true }).waitFor();
        await page.locator("summary").filter({ hasText: /^평가 확정/ }).click();
        expect(await page.locator("#risk-step-finish").getByText("평가를 확정했어요.", { exact: true }).isVisible()).toBe(true);
        expect(await page.locator("body").innerText()).not.toMatch(/정하지 않고 확정/);
      } finally {
        await page.close();
      }
    });
  });
});
