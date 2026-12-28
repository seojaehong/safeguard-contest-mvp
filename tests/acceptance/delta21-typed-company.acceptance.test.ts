// @vitest-environment node
// delta_21 122항. 적은 회사·사업장과 다른 곳이면 하나뿐이어도 묻는다. 원장은 실제 서비스를 쓴다.
import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, field, fixture, oldKey, pick, start, title } from "./helpers/delta11";
import { takeTurns } from "./helpers/turns";

const browser = browserTests();
const A = "합성 가 회사", B = "합성 나 회사", site = "본사";
const setup = (p: Page) => title(p, "내 사업장 만들기");
const create = (p: Page) => button(p, /^평가표 만들기$|^다시 저장$/u);
const here = (p: Page) => button(p, /^여기에 (저장|만들기)$/u);
const save = (p: Page) => button(p, "저장하고 계속").click();
const body = (p: Page) => p.locator("body").innerText();
const kept = (p: Page) => p.evaluate(key => sessionStorage.getItem(key), oldKey);
/** 「지금 사업장」에 적힌 곳. 사업장이 하나면 고르는 칸 없이 글자로 나온다. */
const now = async (p: Page) => {
  const select = p.getByRole("combobox", { name: "지금 사업장" });
  return await select.count() ? select.locator("option:checked").innerText() : p.locator("strong").filter({ hasText: " · " }).first().innerText();
};

async function type(p: Page, company: string, name = site) {
  const other = field(p, "회사 이름");
  if (!(await other.isVisible())) await button(p, "본사와 사업장 이름이 달라요").click();
  await other.fill(company);
  await field(p, /사업장\(가게\) 이름/u).fill(name);
}
/** 비회원으로 고른 답을 안고 사업장이 없는 계정으로 들어온다. 로그인은 창 전체에 걸리므로 두 탭 모두 먼저 답을 고른다. */
async function enter(p: Page) {
  await start(p, true);
  await pick(p);
  await button(p, "평가표 초안 보기").click();
  await title(p, "평가표 초안").waitFor();
  await Promise.all([p.waitForURL(url => url.pathname === "/login"), button(p, "로그인하고 이어서 저장").click()]);
}
async function login(p: Page) {
  await start(p);
  await setup(p).waitFor();
}
async function open(carry = true, tabs = 1) {
  const base = fixture(undefined, true), f = await browser(base), { p } = f;
  const label = (id: unknown) => {
    const at = f.sites.find(item => item.id === id)!;
    return `${f.organizations.find(org => org.id === at.organization_id)!.name} · ${at.name}`;
  };
  const other = tabs > 1 ? await f.tab() : p, both = [...new Set([p, other])];
  if (carry) for (const tab of both) await enter(tab);
  for (const tab of both) await login(tab);
  return { ...f, base, other,
    /** 그 탭이 만든 평가표가 저장된 곳. 원장에서 읽는다. */
    made: (tab = p) => f.calls("first-time", "POST", tab).filter(call => call.status === 201).map(call => label(call.body.siteId)),
    ledger: () => f.db.tables.cycles.map(cycle => label((cycle as { site_id: string }).site_id)),
    /** 누르기 전에는 미리보기도 만들기도 보내지 않는다. */
    quiet: async (tab = p) => {
      await tab.waitForTimeout(500);
      expect([f.calls("first-time-preview", "POST", tab).length, f.calls("first-time", "POST", tab).length]).toEqual([0, 0]);
    },
    /** 사업장 만들기만 한 번 실패한다. */
    failSite: () => {
      const real = f.workspace.createSite;
      f.workspace.createSite = async () => { f.workspace.createSite = real; throw Error("QA 사업장 만들기 실패"); };
    },
  };
}
type Flow = Awaited<ReturnType<typeof open>>;

/** 물어보는 화면이다. 실제 회사와 사업장 이름이 보이고 아무것도 보내지 않았다. */
async function asked(f: Flow, tab: Page, company: string, name = site) {
  await here(tab).waitFor();
  await f.quiet(tab);
  const text = await body(tab);
  expect(text).toContain(company);
  expect(text).toContain(name);
}
/** 저장을 마칠 때까지 간다. 같은 사업장에 먼저 만든 평가표가 있으면 평가 종류를 묻는다. */
async function finish(tab: Page) {
  const done = title(tab, "정하기");
  await expect.poll(async () => {
    if (await done.isVisible()) return true;
    const make = create(tab);
    if (await make.isVisible() && await make.isEnabled()) await make.click();
    return false;
  }, { timeout: 15_000, interval: 300 }).toBe(true);
}

/** A회사는 만들어지고 사업장은 실패한 화면에서 새로고침하지 않고 B회사로 고쳐 다시 누른다. */
async function halfMade(f: Flow, press = save) {
  f.failSite();
  await type(f.p, A);
  await press(f.p);
  await f.p.getByRole("alert").waitFor();
  expect(f.organizations.map(org => org.name)).toEqual([A]);
  expect(f.sites).toEqual([]);
  await type(f.p, B);
  await press(f.p);
}

it.each([false, true].flatMap(reload => ["여기에 저장", "처음 화면으로"].map(then => ({ reload, then }))))(
  "delta 21 §122 · A회사만 만들어진 뒤 B회사로 고쳐 누르면 A회사라고 적고 묻는다 (새로고침 $reload, $then)", async ({ reload, then }) => {
    const f = await open(), { p } = f;
    await halfMade(f);
    await title(p, site + "에 저장할까요?").waitFor();
    expect(await body(p)).toContain("회사 이름 " + A);
    await asked(f, p, A);
    if (reload) {
      await p.reload();
      await asked(f, p, A);
    }
    if (then === "여기에 저장") {
      await here(p).click();
      await finish(p);
      expect(f.made()).toEqual([`${A} · ${site}`]);
      expect(f.ledger()).toEqual([`${A} · ${site}`]);
      expect(await body(p)).toContain(`${A} · ${site}`);
      expect(await kept(p)).toBeNull();
    } else {
      await button(p, "처음 화면으로").click();
      await button(p, /^처음 만들어요/).waitFor();
      expect(await kept(p)).toBeNull();
      await p.reload();
      await button(p, /^처음 만들어요/).waitFor();
      await f.quiet();
      expect(f.ledger()).toEqual([]);
    }
  });

/**
 * 한 걸음씩 엇갈린 252가지 순서를 서비스에 돌려 나온 네 가지 결과에서 두셋씩 고른 순서다.
 * 둘 다 200 이면서 한쪽 회사로 모이는 순서가 188가지다. 나머지는 한쪽이 409 다.
 */
const orders = ["AAAAABBBBB", "ABABAABABB", "AAABAABBBB", "AABBBBAABA", "BAABBBBAAA", "ABBAAAABBB", "BBAAAABBBA", "BBBABBAAAA", "ABBABBAAAB", "BBBBBAAAAA"];
const cases = orders.flatMap(order => ["여기에 저장", "새로고침하고 여기에 저장", "처음 화면으로"]
  .filter((_, i) => i === 0 || ["AAABAABBBB", "BBAAAABBBA"].includes(order)).map(then => ({ order, then })));

it.each(cases)("delta 21 §122 · 두 탭이 A회사·본사와 B회사·본사를 엇갈려 내도 적지 않은 회사에는 묻고 저장한다 ($order, $then)", async ({ order, then }) => {
  const f = await open(true, 2), { other } = f;
  await type(f.p, A);
  await type(other, B);
  const steps = takeTurns(f.base, [...order].map(who => who === "A" ? A : B));
  await Promise.all([save(f.p), save(other)]);
  await expect.poll(() => [f.p, other].map(tab => f.calls("context", "POST", tab).length)).toEqual([1, 1]);
  expect(new Set(steps.map(step => step.split(":")[0]))).toEqual(new Set([A, B]));
  // 회사는 한 계정에 하나만 생긴다. 어느 쪽이 이겼는지는 원장에서 읽는다.
  expect(f.organizations).toHaveLength(1);
  const real = f.organizations[0].name, [winner, loser] = real === A ? [f.p, other] : [other, f.p];
  await asked(f, loser, real);
  // 이긴 쪽은 적은 이름 그대로라 묻지 않고 이어진다.
  await finish(winner);
  expect(f.made(winner)).toEqual([`${real} · ${site}`]);
  if (then.startsWith("새로고침")) {
    await loser.reload();
    await asked(f, loser, real);
  }
  if (then === "처음 화면으로") {
    await button(loser, "처음 화면으로").click();
    await button(loser, /^처음 만들어요/).waitFor();
    expect(await kept(loser)).toBeNull();
    await f.quiet(loser);
    expect(f.ledger()).toHaveLength(1);
  } else {
    await here(loser).click();
    await finish(loser);
    expect(f.made(loser)).toEqual([`${real} · ${site}`]);
    expect(f.ledger()).toHaveLength(2);
  }
});

it.each([
  { how: "회사 이름을 따로 적음", company: A, name: site },
  { how: "앞뒤 빈칸", company: `  ${A} `, name: `  ${site}  ` },
  { how: "사업장 이름만 적고 앞뒤 빈칸", company: "", name: `  ${A} ` },
].flatMap(item => ["바로", "응답이 끊긴 뒤 다시 누름", "사업장 만들기가 실패한 뒤 다시 누름"].map(then => ({ ...item, then }))))(
  "delta 21 §122 · 적은 이름과 같은 곳이면 묻지 않고 이어진다 ($how, $then)", async ({ company, name, then }) => {
    const f = await open(), { p } = f;
    if (company) await type(p, company, name);
    else await field(p, /사업장\(가게\) 이름/u).fill(name);
    if (then.startsWith("응답")) {
      let done = false;
      f.options.drop = call => !done && call.action === "context" && call.method === "POST" && (done = true);
    }
    if (then.startsWith("사업장")) f.failSite();
    await save(p);
    if (then !== "바로") {
      await p.getByRole("alert").waitFor();
      await f.quiet();
      await save(p);
    }
    await title(p, "정하기").waitFor();
    const expected = `${company.trim() || name.trim()} · ${name.trim()}`;
    expect(f.made()).toEqual([expected]);
    expect(f.ledger()).toEqual([expected]);
    expect(await now(p)).toBe(expected);
  });

it("delta 21 §122 · B회사로 고쳐 누른 응답이 끊긴 뒤 다시 눌러도 A회사라고 적고 묻는다", async () => {
  const f = await open(), { p } = f;
  let seen = 0;
  f.options.drop = call => call.action === "context" && call.method === "POST" && call.status === 200 && ++seen === 1;
  await halfMade(f);
  await p.getByRole("alert").waitFor();
  expect(f.sites).toHaveLength(1);
  await f.quiet();
  await save(p);
  await asked(f, p, A);
  await here(p).click();
  await finish(p);
  expect(f.made()).toEqual([`${A} · ${site}`]);
});

it("delta 21 §122 · 이름이 달라 다시 읽은 목록이 끊겨도 묻지 않고 저장하지 않는다", async () => {
  const f = await open(), { p } = f, other = await f.tab();
  await start(other);
  await setup(other).waitFor();
  await type(other, A);
  await button(other, "시작하기").click();
  await button(other, /^처음 만들어요/).waitFor();
  await type(p, B);
  f.failOnce("context", "GET");
  await save(p);
  await p.getByRole("alert").waitFor();
  await f.quiet();
  await save(p);
  await asked(f, p, A);
});

const status = async (p: Page) => (await p.getByRole("status").filter({ visible: true }).allInnerTexts()).filter(text => text.includes(" · "));
const begin = (p: Page) => button(p, "시작하기").click();
/** 이어 쓸 답이 없는 탭에서 한식당 평가표를 만든다. */
async function makeNew(tab: Page) {
  await pick(tab);
  await finish(tab);
}

it("delta 21 §122 · 이어 쓸 답이 없고 A회사만 만들어진 뒤 B회사로 고쳐 누르면, 안내에 적힌 A회사가 열리고 그곳에 저장한다", async () => {
  const f = await open(false), { p } = f;
  await halfMade(f, begin);
  await button(p, /^처음 만들어요/).waitFor();
  const expected = `${A} · ${site}`;
  const shown = await status(p);
  expect(shown).toHaveLength(1);
  expect(shown[0]).toContain(expected);
  expect(await now(p)).toBe(expected);
  await makeNew(p);
  expect(f.made()).toEqual([expected]);
});

it.each(orders)("delta 21 §122 · 이어 쓸 답이 없는 두 탭이 다른 회사를 엇갈려 내도 안내, 열린 곳, 저장한 곳이 같다 (%s)", async order => {
  const f = await open(false, 2), { other } = f;
  await type(f.p, A);
  await type(other, B);
  const steps = takeTurns(f.base, [...order].map(who => who === "A" ? A : B));
  await Promise.all([begin(f.p), begin(other)]);
  await Promise.all([f.p, other].map(tab => button(tab, /^처음 만들어요/).waitFor()));
  expect(new Set(steps.map(step => step.split(":")[0]))).toEqual(new Set([A, B]));
  const real = f.organizations[0].name, loser = real === A ? other : f.p, expected = `${real} · ${site}`;
  for (const tab of [f.p, other]) {
    expect(await now(tab)).toBe(expected);
    for (const text of await status(tab)) expect(text).toContain(expected);
  }
  // 적은 회사와 다른 곳이 열린 탭은 안내를 꼭 보인다.
  expect(await status(loser)).toHaveLength(1);
  await makeNew(loser);
  expect(f.made(loser)).toEqual([expected]);
});

const long = { 한글: (n: number, c: string) => c.repeat(n), 영문: (n: number, c: string) => (c === "가" ? "W" : "M").repeat(n) };
it.each(Object.entries(long))("delta 21 §122 · 390px 에서 회사 이름 100자와 사업장 이름 60자가 가로로 넘치지 않는다 (%s)", async (_, text) => {
  const f = await open(), { p } = f, company = text(100, "가"), name = text(60, "나");
  await p.setViewportSize({ width: 390, height: 844 });
  const fits = async (where: string) => {
    const wide = await p.evaluate(() => ({ page: document.documentElement.scrollWidth,
      out: [...document.querySelectorAll<HTMLElement>("#root *")].filter(el => el.checkVisibility() && el.getBoundingClientRect().right > 391)
        .map(el => `${el.tagName} ${Math.round(el.getBoundingClientRect().right)} ${el.textContent?.slice(0, 12)}`).slice(0, 5) }));
    expect.soft(wide, where).toEqual({ page: 390, out: [] });
  };
  f.failSite();
  await type(p, company, name);
  await save(p);
  await p.getByRole("alert").waitFor();
  await type(p, B, name);
  await save(p);
  await title(p, name + "에 저장할까요?").waitFor();
  expect(await body(p)).toContain("회사 이름 " + company);
  await fits("저장할까요");
  await p.reload();
  await here(p).waitFor();
  await fits("이미 만든 사업장");
  const other = await f.tab();
  await start(other);
  await button(other, "사업장 추가").click();
  await field(other, "회사(고객사) 이름").fill(text(99, "가"));
  await field(other, "사업장 이름").fill(name);
  await button(other, "추가하기").click();
  await expect.poll(() => f.sites.length).toBe(2);
  await p.reload();
  await p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).waitFor();
  await fits("어느 사업장에 저장할까요");
  await p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).selectOption({ label: `${company} · ${name}` });
  await create(p).waitFor();
  await fits("이어 연 초안");
  await finish(p);
  await fits("정하기");
  expect(f.made()).toEqual([`${company} · ${name}`]);
});

it.each(Object.entries(long))("delta 21 §122 · 390px 에서 회사만 만들어진 뒤 새로고침한 화면과 이어 쓸 답이 없는 안내도 가로로 넘치지 않는다 (%s)", async (_, text) => {
  const f = await open(false), { p } = f, company = text(100, "가"), name = text(60, "나");
  await p.setViewportSize({ width: 390, height: 844 });
  const width = () => p.evaluate(() => document.documentElement.scrollWidth);
  f.failSite();
  await type(p, company, name);
  await begin(p);
  await p.getByRole("alert").waitFor();
  await p.reload();
  await setup(p).waitFor();
  expect(await body(p)).toContain("회사 이름 " + company);
  expect.soft(await width(), "회사만 있는 사업장 만들기").toBe(390);
  await field(p, /사업장\(가게\) 이름/u).fill(name);
  await begin(p);
  await button(p, /^처음 만들어요/).waitFor();
  expect((await status(p))[0]).toContain(`${company} · ${name}`);
  expect.soft(await width(), "시작 화면 안내").toBe(390);
});
