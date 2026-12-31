import { describe, expect, it } from "vitest";
import { button, card, decide, disclosure, field, finish, origin, receive, risk, sheet, text, workspace } from "./acceptance/one-path-fixture";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import { finishSteps } from "@/lib/risk-v0/first-time/finish";
import type { Page } from "playwright";

async function seed(p: Page) {
  await p.goto(origin + "/login");
  await p.evaluate(key => sessionStorage.setItem(key, JSON.stringify({ v: 3, requestId: crypto.randomUUID(), savedAt: Date.now(),
    answers: { business: "90101", jobs: ["T00001"], rowAnswers: {} } })), CARRY_KEY);
}

it("D12-10 never credits an earlier participation on failed confirmation", async () => {
  const noop = async () => {};
  await expect(finishSteps({ joined: true, confirmed: false }, { record: noop, join: noop, download: noop,
    confirm: async () => { throw new Error("offline"); } })).rejects.not.toThrow("참여 기록까지");
});

describe("D12", () => {
  const setup = workspace();
  it("04 releases site changes when a criterion or sharing input is restored", async () => {
    const r = risk(1);
    r.fields.due = "";
    const { p, open } = await setup([sheet("criteria", [r])]);
    await open("criteria");
    await decide(p);
    const locked = () => button(p,"사업장 추가").isDisabled();
    for (const [panel,label] of [["회의에서 정한 것 적기","결정 내용"],["위험성 기준 바꾸기","상 조치 기한"]]) {
      await disclosure(p,new RegExp("^"+panel+"$")).click();
      await field(p,label).fill("A");
      await expect.poll(locked).toBe(true);
      await field(p,label).fill("");
      await expect.poll(locked).toBe(false);
    }
    await button(p,"확인하고 받기").click();
    await disclosure(p,/참여·공유·교육 기록과 보존 항목/).click();
    await disclosure(p,/결과 공유 기록하기/).click();
    await field(p,"대상(직무·부서)").fill("주방");
    await expect.poll(locked).toBe(true);
    await field(p,"대상(직무·부서)").fill("");
    await expect.poll(locked).toBe(false);
  });

  it("01 retries the same auto request only on explicit creation after reload", async () => {
    const { p, member, fail, calls } = await setup();
    await seed(p);
    fail("first-time",503);
    await member();
    await button(p, "여기에 저장").click();
    await p.getByText(/합성 오류/).first().waitFor();
    await p.reload();
    await button(p, "평가표 만들기").waitFor();
    expect(calls("first-time")).toHaveLength(1);
    await button(p, "평가표 만들기").click();
    await decide(p);
    expect(calls("first-time")[1].body.requestId).toBe(calls("first-time")[0].body.requestId);
  });

  const packet = (p: Page) => p.evaluate(k => JSON.parse(sessionStorage.getItem(k) ?? "null"), CARRY_KEY);
  it("01 opens a matching cycle from an unattempted duplicate tab even with an older preview", async () => {
    const { p, member, calls } = await setup();
    await seed(p);
    const original = await packet(p);
    await member();
    await button(p, "여기에 저장").click();
    await decide(p);
    await p.evaluate(({ key, original }) => sessionStorage.setItem(key, JSON.stringify(original)), { key: CARRY_KEY, original });
    await p.reload();
    await button(p, "여기에 저장").click();
    await p.getByText("이번에는 어떤 평가인가요?").or(p.getByRole("heading", { name: "정하기", exact: true })).first().waitFor();
    expect(await p.getByText("이번에는 어떤 평가인가요?").count()).toBe(0);
    await decide(p);
    expect(calls("first-time")).toHaveLength(1);
  });
  it("01 remembers the first explicit request number without restoring its type", async () => {
    const { p, member, fail, calls } = await setup([sheet("before")]);
    await seed(p);
    const original = await packet(p);
    fail("first-time",503);
    await member();
    await button(p, "여기에 저장").click();
    await button(p,/^수시 평가/).click();
    await button(p,"평가표 만들기").click();
    await p.getByText(/합성 오류/).first().waitFor();
    const first = calls("first-time")[0].body;
    expect(first.requestId).not.toBe(original.requestId);
    await p.reload();
    await button(p,"평가표 만들기").click();
    expect(await button(p,"정기 평가").getAttribute("aria-pressed")).toBe("true");
    await button(p,/^수시 평가/).click();
    await button(p,"평가표 만들기").click();
    await decide(p);
    expect(calls("first-time")[1].body.requestId).toBe(first.requestId);
  });

  it("01 marks before dispatch, keeps edits on reload and never resubmits them", async () => {
    const { p, member, calls, fail } = await setup();
    await seed(p);
    const original = await packet(p);
    fail("first-time",503,503);
    await member();
    await button(p, "여기에 저장").click();
    await p.getByText(/합성 오류/).first().waitFor();
    expect((await packet(p)).attempted).toBe(true);
    expect(await packet(p)).not.toHaveProperty("attempt");
    expect(calls("first-time")[0].body.requestId).toBe(original.requestId);
    const group = button(p,/조리 · 위험/);
    if (await group.getAttribute("aria-expanded") === "false") await group.click();
    await button(p,"빼기").first().click();
    await expect.poll(async () => (await packet(p)).answers.rowAnswers["T00001:C-0"]?.value).toBe("no");
    await p.reload();
    await button(p,"평가표 만들기").waitFor();
    expect(await text(p)).toContain("뺀 위험 1개");
    expect(calls("first-time")).toHaveLength(1);
    await button(p,"평가표 만들기").click();
    await expect.poll(() => calls("first-time").length).toBe(2);
    expect(calls("first-time")[1].body.requestId).not.toBe(original.requestId);
  });

  it.each([1,2])("02 removes v%i with a notice", async v => {
    const { p, member, calls } = await setup();
    await seed(p);
    await p.evaluate(({key,v}) => sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(sessionStorage.getItem(key)!), v })), { key:CARRY_KEY, v });
    await member();
    await p.getByText("사이트가 새로 바뀌어 고른 내용을 이어 쓰지 못했어요. 다시 골라 주세요.").waitFor({timeout:4000});
    expect(await packet(p)).toBeNull();
    expect(calls("first-time")).toHaveLength(0);
  });

  it("03 sends only the edited end date for an empty record", async () => {
    const s = sheet("empty");
    s.cycle.person_in_charge = null;
    s.cycle.conducted_from = "";
    const { p, open, calls } = await setup([s]);
    await open("empty");
    await finish(p);
    await button(p,"평가 기록 바꾸기").click();
    expect.soft(await field(p,"평가한 사람").inputValue()).toBe("");
    expect.soft(await field(p,"평가한 날").inputValue()).toBe("");
    await disclosure(p,/자세히 적기/).click();
    await field(p,"평가를 마친 날").fill("2026-12-24");
    await receive(p, "초안 엑셀 받기");
    const patch = calls("cycles/empty","PATCH")[0].body;
    expect(patch).not.toHaveProperty("conductedFrom");
    expect(patch).not.toHaveProperty("personInCharge");
  });

  it("04 protects every open form and discards collapsed bulk changes", async () => {
    const r = Object.assign(risk(1), { defaultAssignment: true }); // 직접 고친 줄만 있으면 바꿀 것이 없어 잠기지 않는다
    r.fields.due = "";
    const { p, open } = await setup([sheet("inputs",[r])]);
    await open("inputs");
    await decide(p);
    const locked = () => button(p,"사업장 추가").isDisabled();
    for (const [title,label] of [["위험 더하기","위험"],["조치 진행 적기","감소대책"]]) {
      await disclosure(p,new RegExp("^"+title+"$")).click();
      await field(p,label).fill("A");
      await expect.poll(locked).toBe(true);
      await field(p,label).fill("");
      await expect.poll(locked).toBe(false);
    }
    const bulk = button(p,"한꺼번에 바꾸기");
    await bulk.click();
    await field(p,"맡을 사람").fill("B");
    await expect.poll(locked).toBe(true);
    await bulk.click();
    await expect.poll(locked).toBe(false);
    await bulk.click();
    expect(await field(p,"맡을 사람").inputValue()).not.toBe("B");
  });

  it("06 keeps the user's reason when participation and record change", async () => {
    const s = sheet("reason");
    s.cycle.person_in_charge = "";
    const { p, open } = await setup([s]);
    await open("reason");
    await finish(p);
    await button(p,"확정하고 엑셀 받기").click();
    const reason = field(p,/남은 것을 채우지 못한 이유/);
    await reason.fill("담당자 확인 중");
    await field(p,"함께 본 직원 수").fill("2");
    await button(p,"평가 기록 바꾸기").click();
    await field(p,"평가한 날").fill("2026-12-24");
    expect(await reason.inputValue({timeout:2000})).toBe("담당자 확인 중");
  });

  it("07 blocks scale changes with unsaved rows", async () => {
    const r = risk(1);
    r.fields.due = "";
    const { p, open } = await setup([sheet("scale",[r])]);
    await open("scale");
    await card(p,"화상 01").click();
    await field(p,"맡을 사람").fill("B");
    await disclosure(p,/위험성 기준 바꾸기/).click();
    expect(await text(p)).toContain("먼저 저장");
    expect(await p.locator('[data-testid="cycle-scale"]:visible :enabled').count()).toBe(0);
  });

  it("09 freezes the detailed participation fields during save", async () => {
    const { p, open } = await setup([sheet("join")]);
    await open("join");
    await finish(p);
    await disclosure(p,/참여·공유·교육 기록과 보존 항목/).click();
    await disclosure(p,/근로자 참여 기록하기/).click();
    await field(p,"참석 인원").fill("2");
    await field(p,"참석 역할").fill("매장");
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await p.route("**/ledger/participation",async r => { await held; await r.fallback(); });
    await button(p,"참여 기록 추가").click();
    try { expect(await field(p,"참석 역할").isDisabled()).toBe(true); }
    finally { release(); }
    await button(p,"지우기").waitFor();
    expect(await field(p,"참석 역할").inputValue()).toBe("매장");
  });

  it("10 refreshes participation before confirming", async () => {
    const s = sheet("deleted");
    s.participation.push({ id:"old", participant_count:2, held_at:"2026-12-23" });
    const { p, open, calls } = await setup([s]);
    await open("deleted");
    await finish(p);
    s.participation.length = 0;
    await button(p,"확정하고 엑셀 받기").click();
    await expect.poll(() => calls("records","GET").length).toBeGreaterThan(1);
    await field(p,/남은 것을 채우지 못한 이유/).waitFor();
    expect(calls("confirm")).toHaveLength(0);
    expect(await text(p)).not.toContain("참여 기록까지 저장했어요");
  });
});
