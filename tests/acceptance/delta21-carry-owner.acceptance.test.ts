// @vitest-environment node
// delta_21 117·118항. 비회원으로 고른 답은 저장하겠다고 누른 계정에만 이어진다.
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import { button, decide, field, heading, text, workspace } from "./one-path-fixture";

const job = "옥상 물탱크 사다리 점검";
const every = /옥상 물탱크|건물등의종합관리사업|조리대 화상|비회원으로 고른 내용/;
/** 업종 고르기에는 누구에게나 「자주 쓰는 업종」으로 이 업종이 보인다. */
const picked = /옥상 물탱크|조리대 화상|비회원으로 고른 내용/;
const packet = (p: Page) => p.evaluate(key => sessionStorage.getItem(key), CARRY_KEY);
const start = (p: Page) => button(p, /^처음 만들어요/);
const question = (p: Page) => heading(p, "한식당에 저장할까요?");
const picker = (p: Page) => p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
const setupForm = (p: Page) => heading(p, "내 사업장 만들기");
type Count = 0 | 1 | 2;

describe("이어쓰기 답의 주인", { timeout: 60_000 }, () => {
  const setup = workspace();

  /** 비회원 A가 업종과 일을 고르고, 일 이름을 직접 적고, 위험 하나를 뺀 뒤 로그인하러 간다. */
  async function guest(sites: Count = 1) {
    const f = await setup(), { p, state, calls } = f;
    const own = (count: Count, id: string) => {
      state.hasSite = count > 0;
      state.siteId = id;
      state.moreSites = count === 2 ? [{ id: id + "-2", name: "둘째 매장" }] : [];
    };
    own(sites, "site-a");
    await f.proposal(true);
    await button(p, "일 더하거나 빼기").click();
    await button(p, "목록에 없는 일이 있어요").click();
    await field(p, "일 이름").fill(job);
    await button(p, "일 추가").click();
    await button(p, "다음").click();
    await p.getByRole("article").filter({ hasText: "조리대 화상 01" }).getByRole("button", { name: "빼기", exact: true }).click();
    await button(p, "평가표 초안 보기").click();
    await p.getByRole("table", { name: "평가표 초안" }).waitFor();
    await Promise.all([p.waitForURL("**/login?next=/tools/risk-ledger"), button(p, "로그인하고 이어서 저장").click()]);
    const saved = (await packet(p))!;
    expect(saved).toContain(job);
    expect(JSON.parse(saved).owner).toBeUndefined();
    const count = () => [calls("first-time-preview").length, calls("first-time").length];
    /** 로그아웃 신호 없이 같은 탭의 계정만 바뀐다. */
    const switchTo = (sites: Count) => { state.user = "member-b"; state.name = "박점장"; own(sites, "site-b"); };
    return { ...f, count, switchTo, requestId: JSON.parse(saved).requestId as string };
  }
  type Flow = Awaited<ReturnType<typeof guest>>;

  /** 화면 글자, 입력칸, 브라우저 저장소 어디에도 앞사람의 답이 없다. */
  async function unseen(p: Page, secret = every) {
    expect(await text(p)).not.toMatch(secret);
    const rest = await p.evaluate(() => [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map(x => x.value).join("\n")
      + JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }) + document.body.innerHTML);
    expect(rest).not.toMatch(secret);
  }
  const landing = (p: Page, sites: Count) => (sites ? start(p) : setupForm(p)).waitFor();

  /** 앞사람의 답이 지워진 화면에서 끝까지 가 본다. */
  async function clean({ p, count, state }: Flow, sites: Count, before: number[]) {
    await landing(p, sites);
    await p.waitForTimeout(500);
    expect(await packet(p)).toBeNull();
    await unseen(p);
    expect(await question(p).or(picker(p)).or(button(p, "고른 내용 지우기")).count()).toBe(0);
    if (!sites) {
      await p.getByLabel("사업장(가게) 이름").fill("새 매장");
      await button(p, "시작하기").click();
      await start(p).waitFor();
      await unseen(p);
    }
    await start(p).click();
    await p.getByRole("searchbox", { name: "업종 검색" }).waitFor();
    await unseen(p, picked);
    expect(await p.getByRole("button", { pressed: true }).count()).toBe(0);
    await p.reload();
    await start(p).waitFor();
    await p.waitForTimeout(300);
    await unseen(p);
    expect(count()).toEqual(before);
    expect(state.sheets).toEqual([]);
  }

  /** A가 저장하겠다고 누르지만 만들기가 실패한다. */
  async function failed(f: Flow, code: number) {
    f.fail("first-time", code, code, code, code);
    await f.member();
    await question(f.p).waitFor();
    await button(f.p, "여기에 저장").click();
    await button(f.p, "다시 저장").waitFor();
    f.fail("first-time");
    expect(f.calls("first-time").length).toBeGreaterThan(0);
    expect(f.state.sheets).toEqual([]);
    expect(JSON.parse((await packet(f.p))!)).toMatchObject({ owner: f.state.user, attempted: true });
  }

  /** 다른 탭에서 로그인하면 supabase 가 이 탭에 보내는 신호. */
  const signedInElsewhere = (p: Page) => p.evaluate(async () => {
    const session = await (await fetch("/fixture-session")).json(), key = Object.keys(localStorage).find(name => name.endsWith("-auth-token"))!;
    localStorage.setItem(key, JSON.stringify(session));
    const channel = new BroadcastChannel(key);
    channel.postMessage({ event: "SIGNED_IN", session });
    channel.close();
  });

  const outcomes = { "서버 오류(503)": 503, 오프라인: 0, "입력 오류(422)": 422 };
  it.each(Object.keys(outcomes).flatMap(name => ([0, 1, 2] as const).map(sites => ({ name: name as keyof typeof outcomes, sites }))))(
    "delta 21 §117 · A의 저장이 $name로 실패한 탭에 사업장 $sites개인 B가 로그인하면 요청 없이 지워진다", async ({ name, sites }) => {
      const f = await guest();
      await failed(f, outcomes[name]);
      const before = f.count();
      f.switchTo(sites);
      await f.p.reload();
      await clean(f, sites, before);
    });

  it.each([0, 1, 2] as const)("delta 21 §117 · 사업장을 만들거나 고르다 실패한 A의 답도 사업장 %s개인 B에게 이어지지 않는다", async sites => {
    const f = await guest(0);
    await f.member();
    await setupForm(f.p).waitFor();
    f.fail("context", 503, 503, 503);
    await f.p.getByLabel("사업장(가게) 이름").fill("가 매장");
    await button(f.p, "저장하고 계속").click();
    await f.p.getByText("합성 오류 context").waitFor();
    f.fail("context");
    f.switchTo(sites);
    await f.p.reload();
    await clean(f, sites, [0, 0]);
  });

  it("delta 21 §117 · 사업장이 둘인 A가 하나를 고른 뒤 실패해도 B에게 이어지지 않고, A에게는 이어진다", async () => {
    const f = await guest(2), { p } = f;
    f.fail("first-time", 422);
    await f.member();
    await picker(p).selectOption({ label: "한식당 · 둘째 매장" });
    await button(p, "다시 저장").waitFor();
    const mine = (await packet(p))!;
    expect(JSON.parse(mine).owner).toBe(f.state.user);
    const before = f.count(), a = f.state.user;
    f.switchTo(2);
    await p.reload();
    await clean(f, 2, before);
    // A가 다시 열면 고른 내용이 남아 있다.
    await p.evaluate(([key, value]) => sessionStorage.setItem(key, value), [CARRY_KEY, mine]);
    f.state.user = a;
    f.state.siteId = "site-a";
    f.state.moreSites = [{ id: "site-a-2", name: "둘째 매장" }];
    await p.reload();
    await picker(p).waitFor();
    await picker(p).selectOption({ label: "한식당 · 둘째 매장" });
    await button(p, "평가표 만들기").click();
    await decide(p);
    expect(f.state.sheets).toHaveLength(1);
    expect(f.calls("first-time").at(-1)!.body.siteId).toBe("site-a-2");
  });

  const erase = (p: Page, sites: Count) => button(p, sites ? "처음 화면으로" : "고른 내용 지우기");
  const asked = (p: Page, sites: Count) => (sites === 0 ? erase(p, 0) : sites === 1 ? question(p) : picker(p)).waitFor();
  it.each(([0, 1, 2] as const).flatMap(sites => [390, 1280].map(width => ({ sites, width }))))(
    "delta 21 §117·118 · $width px 아무도 누르지 않은 답은 사업장 $sites개인 B가 누르기 전에 요청하지 않고, 지우는 단추로 지워진다", async ({ sites, width }) => {
      const f = await guest(), { p } = f;
      await p.setViewportSize({ width, height: 844 });
      await f.member();
      await question(p).waitFor(); // A는 보기만 하고 떠난다.
      f.switchTo(sites);
      await p.reload();
      await asked(p, sites);
      await p.waitForTimeout(500);
      expect(f.count()).toEqual([0, 0]);
      expect(await text(p)).not.toMatch(every);
      expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const box = (await erase(p, sites).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await p.reload();
      await asked(p, sites);
      expect(f.count()).toEqual([0, 0]);
      await erase(p, sites).click();
      await clean(f, sites, [0, 0]);
    });

  it.each([0, 1, 2] as const)("delta 21 §117·118 · 사업장 %s개인 계정이 지우지 않고 저장하면 고른 내용으로 한 번만 만든다", async sites => {
    const f = await guest(sites), { p } = f;
    await f.member();
    await asked(p, sites);
    if (sites === 0) {
      await p.getByLabel("사업장(가게) 이름").fill("새 매장");
      await button(p, "저장하고 계속").click();
    } else if (sites === 1) await button(p, "여기에 저장").click();
    else await picker(p).selectOption({ label: "한식당 · 둘째 매장" });
    await decide(p);
    expect(f.calls("first-time")).toHaveLength(1);
    expect(f.calls("first-time")[0].body).toMatchObject({ requestId: f.requestId, siteId: sites === 2 ? "site-a-2" : "site-a",
      answers: { customJob: job, presence: { "T00001:C-0": "no" } } });
    expect(f.state.sheets).toHaveLength(1);
    expect(await packet(p)).toBeNull();
  });

  /** 답이 그대로 이어졌는지 화면에서 보고 저장한다. */
  async function carried({ p, calls }: Flow, tab = p) {
    await button(tab, "평가표 만들기").waitFor();
    expect(await question(tab).count()).toBe(0);
    expect(await tab.getByRole("article").filter({ hasText: "조리대 화상 01" }).getByRole("button", { name: "빼기", pressed: true }).count()).toBe(1);
    await button(tab, "평가표 만들기").click();
    await decide(tab);
    expect(calls("first-time").at(-1)!.body.answers).toMatchObject({ customJob: job, presence: { "T00001:C-0": "no" } });
  }
  it.each(Object.entries(outcomes))("delta 21 §117 · 저장이 %s로 실패한 A가 새로고침하면 묻지 않고 이어지고 평가표는 하나다", async (_, code) => {
    const f = await guest();
    await failed(f, code);
    await f.p.reload();
    await carried(f);
    expect(new Set(f.calls("first-time").map(call => call.body.requestId))).toEqual(new Set([f.requestId]));
    expect(f.state.sheets).toHaveLength(1);
  });

  it("delta 21 §117 · 실패한 A가 두 탭에서 이어도 묻지 않고 평가표는 하나다", async () => {
    const f = await guest(), { p } = f;
    await failed(f, 503);
    const [tab] = await Promise.all([p.waitForEvent("popup"), p.evaluate(() => { window.open("about:blank"); })]);
    try {
      await f.attach(tab);
      await Promise.all([p.reload(), f.member(tab)]);
      await button(tab, "평가표 만들기").waitFor();
      await carried(f);
      expect(await question(tab).count()).toBe(0);
      await button(tab, "평가표 만들기").click();
      await decide(tab);
      expect(new Set(f.calls("first-time").map(call => call.body.requestId))).toEqual(new Set([f.requestId]));
      expect(f.state.sheets).toHaveLength(1);
    } finally { await tab.close(); }
  });

  it.each(["그대로 다시", "새로고침하고 다시"])("delta 21 §117 · 사업장 만들기가 실패한 A가 %s 눌러도 답이 이어진다", async mode => {
    const f = await guest(0), { p } = f;
    await f.member();
    const press = async () => {
      await p.getByLabel("사업장(가게) 이름").fill("가 매장");
      await button(p, "저장하고 계속").click();
    };
    await setupForm(p).waitFor();
    f.fail("context", 503, 503, 503);
    await press();
    await p.getByText("합성 오류 context").waitFor();
    f.fail("context");
    if (mode === "그대로 다시") {
      await press();
      await decide(p);
    } else {
      await p.reload();
      await setupForm(p).waitFor();
      await press();
      // 120항: 사업장이 하나뿐이면 「이미 만든 사업장이 있어요」 없이 이어진다.
      await button(p, "평가표 만들기").waitFor();
      expect(await button(p, "여기에 만들기").count()).toBe(0);
      await carried(f);
    }
    expect(f.calls("first-time").at(-1)!.body.answers).toMatchObject({ customJob: job, presence: { "T00001:C-0": "no" } });
    expect(f.state.sheets).toHaveLength(1);
  });

  it.each([1, 2] as const)("delta 21 §117 · 다른 탭이 사업장 %s개를 먼저 만들었어도(WORKSPACE_CHANGED) A의 답이 이어진다", async sites => {
    const f = await guest(0), { p } = f;
    await f.member();
    await setupForm(p).waitFor();
    f.state.siteTaken = true;
    if (sites === 2) f.state.moreSites = [{ id: "site-a-2", name: "둘째 매장" }];
    await p.getByLabel("사업장(가게) 이름").fill("가 매장");
    await button(p, "저장하고 계속").click();
    await button(p, "여기에 만들기").waitFor();
    await p.waitForTimeout(300);
    expect(f.count()).toEqual([0, 0]);
    await p.reload();
    await button(p, "여기에 만들기").click();
    await carried(f);
    expect(f.state.sheets).toHaveLength(1);
  });

  it.each([0, 1, 2] as const)("delta 21 §117 · 화면을 닫지 않은 채 다른 탭에서 사업장 %s개인 B로 바뀌어도 A의 답이 사라진다", async sites => {
    const f = await guest(), { p } = f;
    await failed(f, 503);
    expect(await text(p)).toMatch(/조리대 화상/);
    const before = f.count();
    f.switchTo(sites);
    await signedInElsewhere(p);
    await landing(p, sites);
    await clean(f, sites, before);
  });

  it.each(["first-time-preview", "first-time"])("delta 21 §117 · A의 %s 요청이 걸려 있는 동안 B로 바뀌면 뒤늦은 응답이 B에게 이어지지 않는다", async path => {
    const f = await guest(), { p } = f;
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    await p.route("**/api/risk-v0/ledger/" + path, async route => { await gate; await route.fallback(); });
    await f.member();
    await question(p).waitFor();
    await Promise.all([p.waitForRequest("**/api/risk-v0/ledger/" + path), button(p, "여기에 저장").click()]);
    f.switchTo(1);
    await signedInElsewhere(p);
    await start(p).waitFor();
    release();
    await p.waitForTimeout(1000);
    // 이미 나간 요청 하나만 남고, B의 사업장으로는 나가지 않는다.
    expect(f.count()).toEqual(path === "first-time" ? [1, 1] : [1, 0]);
    expect(f.log.filter(call => !call.path.startsWith("first-time-guest") && JSON.stringify(call.body).includes(job)).map(call => call.body.siteId)).toEqual(Array(path === "first-time" ? 2 : 1).fill("site-a"));
    expect(await packet(p)).toBeNull();
    await unseen(p);
  });
});
