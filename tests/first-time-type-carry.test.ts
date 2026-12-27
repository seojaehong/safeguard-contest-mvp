import { describe, expect, it } from "vitest";
import { button, decide, origin, workspace } from "./acceptance/one-path-fixture";
import { firstTimeJobs } from "@/lib/risk-v0/first-time/assessment";

describe("typed guest carry", { timeout: 30_000 }, () => {
  const setup = workspace();

  it("opens the saved assessment in the later tab without asking for a kind or posting again", async () => {
    const { p, member, attach, calls, state } = await setup();
    await p.route("**/first-time-guest/jobs", async route => {
      const { business, typeId } = route.request().postDataJSON();
      await route.fulfill({ json: { jobs: await firstTimeJobs(business, undefined, typeId) } });
    });
    await p.goto(origin + "/#guest");
    await button(p, /^처음 만들어요/).click();
    await p.getByRole("searchbox", { name: "업종 검색" }).fill("건물등의종합관리사업");
    await button(p, /건물등의종합관리사업/).click();
    await button(p, "건물 경비").click();
    await button(p, "평가표 초안 보기").click();
    await Promise.all([p.waitForURL("**/login?next=/tools/risk-ledger"), button(p, "로그인하고 이어서 저장").click()]);
    const [tab] = await Promise.all([p.waitForEvent("popup"), p.evaluate(() => { window.open("about:blank"); })]);
    try {
      await attach(tab);
      await member();
      await button(p, "여기에 저장").click();
      await decide(p);
      const first = state.sheets[0].cycle.id;
      const answers = { typeId: "guard", business: "90101", jobs: ["T01061", "T07266"] };
      expect(calls("first-time")[0].body).toMatchObject({ requestId: first, answers });
      await tab.route("**/first-time-preview", route => {
        expect(route.request().postDataJSON()).toMatchObject({ requestId: first, siteId: state.siteId, answers });
        return route.fulfill({ json: { rows: [], resumedCycleId: first, hasEarlierCycles: false } });
      });
      await member(tab);
      await button(tab, "여기에 저장").click();
      await decide(tab);
      expect(await button(tab, "정기 평가").count()).toBe(0);
      expect(calls("first-time")).toHaveLength(1);
      expect(state.sheets).toHaveLength(1);
      expect(await tab.getByText("저장한 평가표를 열었어요.").count()).toBe(1);
    } finally { await tab.close(); }
  });
});
