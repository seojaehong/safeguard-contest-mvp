import { describe, expect, it } from "vitest";
import { button, card, decide, disclosure, field, finish, nav, origin, receive, risk, sheet, text, workspace } from "./acceptance/one-path-fixture";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import type { Page } from "playwright";

async function popup(p: Page) {
  const [tab] = await Promise.all([p.waitForEvent("popup"), p.evaluate(() => { window.open("about:blank"); })]);
  return tab;
}
async function seed(p: Page) {
  await p.goto(origin + "/login");
  await p.evaluate(key => sessionStorage.setItem(key, JSON.stringify({ v: 3, requestId: crypto.randomUUID(), savedAt: Date.now(),
    answers: { business: "90101", jobs: ["T00001"], rowAnswers: {} } })), CARRY_KEY);
}
describe("D11- workspace", { timeout: 30000 }, () => {
  const setup = workspace();
  it("03 waits for consent after the other tab creates the site", async () => {
    const { p, member, attach, state, calls } = await setup();
    state.hasSite = false;
    const a = await popup(p);
    await attach(a);
    await seed(p);
    await member(a);
    await member();
    const site = (tab: Page) => field(tab, "사업장(가게) 이름");
    await site(p).fill("B");
    await site(a).fill("한식당");
    await button(a, "시작하기").click();
    await expect.poll(() => state.hasSite).toBe(true);
    await p.route("**/ledger/context", r => r.request().method() === "GET" ? r.fallback() :
      r.fulfill({ status: 409, json: { code: "WORKSPACE_CHANGED", message: "변경" } }));
    await button(p, "저장하고 계속").click();
    await button(p, "여기에 만들기").waitFor({ timeout: 3000 });
    expect(await text(p)).toContain("한식당");
    expect(calls("first-time")).toHaveLength(0);
    await p.reload();
    await button(p, "여기에 만들기").waitFor({ timeout: 3000 });
    expect(calls("first-time")).toHaveLength(0);
    await button(p, "여기에 만들기").click();
    await button(p, "평가표 만들기").click();
    await decide(p);
    await a.close();
  });

  it("04 locks the site until the edited record is saved", async () => {
    const { p, open } = await setup([sheet("lock")]);
    await open("lock");
    await finish(p);
    await button(p, /바꾸기/).first().click();
    await field(p, "평가한 사람").fill("B");
    expect(await button(p, "사업장 추가").isDisabled()).toBe(true);
    await button(p, "저장").click();
    await expect.poll(() => button(p, "사업장 추가").isEnabled()).toBe(true);
  });

  for (const n of [5,9,16]) it(n+" keeps both tabs' changes", async () => {
    const s = sheet("tabs");
    if (n === 5) s.rows[0].fields.due = "";
    const { p, open, attach, member, patches, calls } = await setup([s]);
    const b = await popup(p);
    await attach(b);
    await open("tabs");
    await member(b);
    const choice = b.getByRole("combobox", { name: /^(회차|평가표)$/ });
    await disclosure(b, /^저장한 평가표 열기$/).waitFor();
    if (!await choice.isVisible()) await disclosure(b, /^저장한 평가표 열기$/).click();
    await choice.selectOption("tabs");
    if (n === 5) {
      for (const tab of [p,b]) await card(tab, "화상 01").click();
      await p.getByRole("combobox", { name: /허용 가능 여부/ }).selectOption("conditional");
      await field(p, /허용 조건/).fill("A");
      await button(p, "저장하고 다음 줄").click();
      await expect.poll(() => patches().length).toBe(1);
      await field(b, "맡을 사람").fill("B");
      await button(b, "저장하고 다음 줄").click();
      await expect.poll(() => patches().length).toBe(2);
      expect(patches()[1].body.fields).toEqual({ owner: "B" });
      expect(patches()[1].body).not.toHaveProperty("acceptable");
      expect(patches()[1].body).not.toHaveProperty("scale");
      expect(s.rows[0].fields.acceptanceCondition).toBe("A");
    } else if (n === 9) {
      for (const tab of [p,b]) await button(tab, /바꾸기/).first().click();
      await field(p, "평가한 사람").fill("A");
      await disclosure(p, /자세히 적기/).click();
      await field(p, "평가를 마친 날").fill("2026-12-25");
      await button(p, "저장").click();
      await expect.poll(() => s.cycle.person_in_charge).toBe("A");
      await field(b, "평가한 날").fill("2026-12-21");
      await receive(b, "초안 엑셀 받기");
      expect(s.cycle).toMatchObject({ person_in_charge: "A", conducted_to: "2026-12-25", conducted_from: "2026-12-21" });
    } else {
      for (const tab of [p,b]) await field(tab, "함께 본 직원 수").fill("2");
      await receive(p, "확정하고 엑셀 받기");
      await button(b, "확정하고 엑셀 받기").click();
      await expect.poll(async () => text(b)).toContain("이미 확정된 평가표예요");
      expect(calls("participation")).toHaveLength(1);
      expect(await button(b, "엑셀 받기").isVisible()).toBe(true);
    }
    await b.close();
  });

  it("08 keeps failed and collapsed edits and blocks both finish paths", async () => {
    const a = risk(1);
    a.fields.due = "";
    const { p, open, fail } = await setup([sheet("edit", [a,risk(2)])]);
    await open("edit");
    await card(p, "화상 01").click();
    await field(p, "맡을 사람").fill("B");
    fail("assessments/line-1", 503);
    await button(p, "저장하고 다음 줄").click();
    await p.getByText(/합성 오류/).first().waitFor();
    await card(p, "화상 02").click();
    await card(p, "화상 01").click();
    expect(await field(p, "맡을 사람").inputValue()).toBe("B");
    for (const target of [button(p,"확인하고 받기"),nav(p).getByRole("button",{ name: /^받기/ })]) {
      await target.click();
      await decide(p);
      expect(await text(p)).toContain("저장 안 한 줄 1개");
    }
  });

  it("08 keeps the active editor visible when another group opens", async () => {
    const a = risk(1, "중", "조리"), b = risk(2, "중", "운반");
    a.fields.due = "";
    const { p, open } = await setup([sheet("groups", [a, b])]);
    await open("groups");
    await button(p, /^조리 · 위험/).click();
    await card(p, "화상 01").click();
    await field(p, "맡을 사람").fill("B");
    await button(p, /^운반 · 위험/).click();
    expect(await field(p, "맡을 사람").count()).toBe(1);
    expect(await field(p, "맡을 사람").inputValue()).toBe("B");
  });

  it("10 keeps confirmation fields outside the record editor", async () => {
    const { p, open } = await setup([sheet("finish")]);
    await open("finish");
    await finish(p);
    expect(await field(p, "확정한 사람").count()).toBe(1);
    expect(await field(p, "개선대책 수립 완료일").count()).toBe(1);
    await button(p, /평가.*바꾸기/).click();
    const submit = await button(p, "확정하고 엑셀 받기").boundingBox();
    for (const label of ["확정한 사람", "개선대책 수립 완료일"]) {
      const input = field(p, label);
      expect((await input.boundingBox())!.y).toBeLessThan(submit!.y);
      expect(await input.locator("xpath=ancestor::fieldset").getByRole("button", { name: "저장", exact: true }).count()).toBe(0);
    }
  });

  it.each([false,true])("11 loses the reply across midnight, reload=%s", async reload => {
    const { p, proposal, member, state, calls } = await setup();
    await p.clock.setFixedTime(new Date("2026-12-23T14:59:58Z"));
    if (reload) await seed(p);
    else await proposal();
    state.holdCreation = reload;
    const sent: unknown[] = [];
    await p.route("**/ledger/first-time", async r => {
      sent.push(r.request().postDataJSON());
      if (reload) return r.fallback();
      if (sent.length > 1) {
        const id = r.request().postDataJSON().requestId;
        if (id !== state.sheets[0].cycle.id) return r.fallback();
        return r.fulfill({ json: { cycleId: id, rowCount: 1, excluded: 0 } });
      }
      const body = r.request().postDataJSON();
      state.sheets.push(sheet(body.requestId));
      return r.abort();
    });
    if (reload) { await member(); await button(p, "여기에 저장").click(); }
    else await button(p, "평가표 만들기").click();
    await expect.poll(() => state.sheets.length).toBe(1);
    const a = await popup(p);
    await a.route("**/login", r => r.fulfill({ contentType: "text/html", body: "<html></html>" }));
    await a.goto(origin + "/login");
    await a.evaluate(id => localStorage.setItem("safeclaw:first-time-owner:"+id, "B"), state.siteId);
    await a.close();
    await p.clock.setFixedTime(new Date("2026-12-23T15:00:02Z"));
    state.holdCreation = false;
    if (reload) {
      await p.reload();
      await button(p,"평가표 만들기").waitFor();
      expect(sent).toHaveLength(1);
      expect(calls("first-time")).toHaveLength(1);
      await button(p,"평가표 만들기").click();
      await expect.poll(() => sent.length).toBe(2);
      expect(calls("first-time")[1].body.requestId).toBe(state.sheets[0].cycle.id);
      await decide(p);
      expect(state.sheets).toHaveLength(1);
      return;
    }
    await button(p, "평가표 만들기").click();
    await decide(p);
    expect(sent[1]).toEqual(sent[0]);
    expect(state.sheets).toHaveLength(1);
    expect(await p.evaluate(k => sessionStorage.getItem(k), CARRY_KEY)).toBeNull();
  });

  it("13 transfers a removed answer to the remaining process", async () => {
    const { p, proposal } = await setup();
    await p.route("**/first-time-preview", r => {
      const changed = r.request().postDataJSON().answers.jobs.length === 1;
      return r.fulfill({ json: { sharedHazards: true, rows: [{ key: changed ? "T00002:C" : "T00001:C", job: changed ? "B" : "A",
        group: "C", question: "C", hazard: "shared", controlMeasure: "M", alsoIn: changed ? [] : ["T00002"] },
        { key: "T00002:D", job: "B", group: "D", question: "D", hazard: "other", controlMeasure: "M" }] } });
    });
    await p.route("**/first-time-jobs", r => r.fulfill({ json: { jobs: ["A","B"].map((label,i) => ({ label, id:"T0000"+(i+1), initial:true })) } }));
    await proposal();
    await button(p, /A · 위험/).click();
    await button(p, "빼기").first().click();
    await button(p, /일 더하거나 빼기|일 고치기/).click();
    await p.getByRole("checkbox", { name: /^A/ }).click();
    await button(p, "다음").click();
    await button(p, /B · 위험/).waitFor();
    expect(await text(p)).toContain("뺀 위험 1개");
  });

  it("17 saves identical participation after deletion", async () => {
    const s = sheet("delete");
    const { p, open, calls } = await setup([s]);
    await p.route("**/participation/*", r => { s.participation.length = 0; return r.fulfill({ json: {} }); });
    await open("delete");
    await finish(p);
    await disclosure(p, /참여·공유·교육 기록과 보존 항목/).click();
    await disclosure(p, /근로자 참여 기록하기/).click();
    const stage = p.getByRole("combobox", { name: /참여 단계/ });
    const initial = await stage.inputValue();
    await field(p, "참석 인원").fill("2");
    await button(p, "참여 기록 추가").click();
    await button(p, "지우기").click();
    await button(p, "지우기 확인").click();
    await expect.poll(() => s.participation.length).toBe(0);
    await stage.selectOption(initial);
    await field(p, "함께 본 직원 수").fill("2");
    await button(p, "확정하고 엑셀 받기").click();
    await expect.poll(() => calls("participation").length).toBe(2);
  });

  it("19 moves focus into site creation", async () => {
    const { p, member } = await setup();
    await member();
    await button(p, "사업장 추가").click();
    expect(await p.locator("form select:focus").count()).toBe(1);
  });
  it("19 summarizes a numeric scale", async () => {
    const r = risk(1,"3");
    r.scaleId = "matrix";
    r.fields.due = "";
    const { p, open } = await setup([sheet("numeric",[r])]);
    await open("numeric");
    await decide(p);
    expect(await text(p)).toContain("정할 것 0개");
  });
});
