// @vitest-environment node
// delta_21 120·121항. 두 탭에서 사업장을 만들어도 화면에 적힌 곳, 고른 곳에만 저장한다. 원장은 실제 서비스를 쓴다.
import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, field, fixture, oldKey, pick, start, title, words } from "./helpers/delta11";

const browser = browserTests();
const S1 = "합성 첫 매장", S2 = "합성 둘째 매장", C2 = "합성 다른 회사";
const label1 = `${S1} · ${S1}`, label2 = `${C2} · ${S2}`;
const picker = (p: Page) => p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
const setup = (p: Page) => title(p, "내 사업장 만들기");
const here = (p: Page) => button(p, "여기에 만들기");
const create = (p: Page) => button(p, /^평가표 만들기$|^다시 저장$/u);
const body = (p: Page) => p.locator("body").innerText();
/** 안내 문구에 적힌 「회사 이름 · 사업장 이름」. 문구가 없으면 빈 배열이다. */
const told = async (p: Page, kind: "있어요" | "열었어요") =>
  (await body(p)).split("\n").flatMap(line => line.split(kind === "있어요" ? "이미 만든 사업장이 있어요. " : "이미 만든 사업장을 열었어요. ").slice(1));

/** 첫 탭에는 비회원으로 고른 답과 빈 「내 사업장 만들기」가 있다. */
async function open() {
  const f = await browser(fixture(undefined, true)), { p } = f;
  await start(p, true);
  await pick(p);
  await button(p, "평가표 초안 보기").click();
  await title(p, "평가표 초안").waitFor();
  await Promise.all([p.waitForURL(url => url.pathname === "/login"), button(p, "로그인하고 이어서 저장").click()]);
  await start(p);
  await setup(p).waitFor();
  const other = await f.tab();
  const asked = () => [f.calls("first-time-preview").length, f.calls("first-time").length];
  const id = (name: string) => f.sites.find(item => item.name === name)!.id;
  const siteOf = (cycle: object) => (cycle as { site_id: string }).site_id;
  /** 원장에 생긴 평가표는 하나이고 그 사업장 것이다. 화면의 「지금 사업장」도 같다. */
  const savedOnly = async (name: string, shown: string) => {
    await title(p, "정하기").waitFor();
    expect(f.db.tables.cycles.map(siteOf)).toEqual([id(name)]);
    expect(f.calls("first-time").filter(call => call.status === 201).map(call => call.body.siteId)).toEqual([id(name)]);
    const now = p.getByRole("combobox", { name: "지금 사업장" });
    if (f.sites.length > 1) expect(await now.locator("option:checked").innerText()).toBe(shown);
    else expect(await body(p)).toContain(shown);
    expect(await p.evaluate(key => sessionStorage.getItem(key), oldKey)).toBeNull();
  };
  /** 저장된 평가표의 회사와 사업장을 원장에서 읽어 「회사 이름 · 사업장 이름」으로 적는다. */
  const savedAt = () => f.db.tables.cycles.map(cycle => {
    const at = f.sites.find(item => item.id === siteOf(cycle))!;
    return `${f.organizations.find(org => org.id === at.organization_id)!.name} · ${at.name}`;
  });
  return { ...f, other, asked, id, savedOnly, savedAt };
}
async function type(p: Page, name = S1) { await field(p, /사업장\(가게\) 이름/u).fill(name); }
const save = (p: Page) => button(p, "저장하고 계속").click();
/** 둘째 탭에서 첫 사업장을 만든다. */
async function first(p: Page, name = S1) {
  await start(p);
  await setup(p).waitFor();
  await type(p, name);
  await button(p, "시작하기").click();
  await button(p, /^처음 만들어요/).waitFor();
}
/** 둘째 탭에서 다른 회사의 사업장을 더한다. 그 사업장이 마지막에 연 곳이 된다. */
async function more(p: Page, company = C2, name = S2) {
  await button(p, "사업장 추가").click();
  await field(p, "회사(고객사) 이름").fill(company);
  await field(p, "사업장 이름").fill(name);
  await button(p, "추가하기").click();
  await expect.poll(() => p.getByRole("combobox", { name: "지금 사업장" }).locator("option:checked").innerText()).toBe(`${company} · ${name}`);
}
const quiet = async (f: Awaited<ReturnType<typeof open>>) => {
  await f.p.waitForTimeout(500);
  expect(f.asked()).toEqual([0, 0]);
  expect(f.db.tables.cycles).toEqual([]);
};
const drop = (f: Awaited<ReturnType<typeof open>>) => {
  let done = false;
  f.options.drop = call => !done && call.tab === f.p && call.action === "context" && call.method === "POST" && (done = true);
};

it.each([{ name: S1, label: label1 }, { name: S2, label: label2 }].flatMap(site => [false, true].map(reload => ({ ...site, reload }))))(
  "delta 21 §120 · 첫 탭이 S1 을 적는 사이 둘째 탭이 S1 과 S2 를 만들면 묻고, 고른 「$label」에만 저장한다 (새로고침 $reload)", async ({ name, label, reload }) => {
    const f = await open(), { p } = f;
    await type(p);
    await first(f.other);
    await more(f.other);
    await save(p);
    await picker(p).waitFor();
    await quiet(f);
    expect(await picker(p).locator("option").allInnerTexts()).toEqual(["사업장을 골라 주세요", label1, label2]);
    expect(await body(p)).toContain("직접 고른 내용이 아니면 「처음 화면으로」를 눌러 주세요. 고른 내용은 지워져요.");
    if (reload) {
      await p.reload();
      await picker(p).waitFor();
      await quiet(f);
    }
    await picker(p).selectOption({ label });
    if (reload) await create(p).click();
    await f.savedOnly(name, label);
    expect(f.organizations.map(org => org.name)).toEqual([S1, C2]);
    expect(f.sites).toHaveLength(2);
  });

it("delta 21 §120 · 고르는 화면에서 「처음 화면으로」를 누르면 답이 지워지고 아무 데도 저장하지 않는다", async () => {
  const f = await open(), { p } = f;
  await type(p);
  await first(f.other);
  await more(f.other);
  await save(p);
  await picker(p).waitFor();
  await button(p, "처음 화면으로").click();
  await button(p, /^처음 만들어요/).waitFor();
  expect(await p.evaluate(key => sessionStorage.getItem(key), oldKey)).toBeNull();
  await p.reload();
  await button(p, /^처음 만들어요/).waitFor();
  await quiet(f);
});

it.each([false, true])("delta 21 §120 · 돌아온 사업장이 하나뿐이면 묻지 않고 바로 만든다 (둘째 탭이 먼저 만듦 %s)", async already => {
  const f = await open(), { p } = f;
  await type(p);
  if (already) await first(f.other);
  await save(p);
  await f.savedOnly(S1, label1);
  expect(f.asked()[1]).toBe(1);
  expect(f.sites).toHaveLength(1);
});

it.each([false, true].flatMap(more => ["다시 누름", "새로고침하고 다시 누름"].map(then => ({ more, then }))))(
  "delta 21 §120 · 첫 사업장 만들기의 응답이 끊긴 뒤 $then, 그 사이 다른 탭이 S2 를 더함 $more", async ({ more: added, then }) => {
    const f = await open(), { p } = f, reload = then !== "다시 누름";
    drop(f);
    await type(p);
    await save(p);
    await p.getByRole("alert").waitFor();
    expect(f.sites.map(item => item.name)).toEqual([S1]);
    await quiet(f);
    if (added) {
      await start(f.other);
      await more(f.other);
    }
    if (reload) await p.reload();
    else await save(p);
    // 새로고침하면 이미 생긴 사업장이 보인다. 어디인지 적고 다시 묻는다.
    if (added) {
      await picker(p).waitFor();
      await quiet(f);
      await picker(p).selectOption({ label: label1 });
    } else if (reload) {
      await here(p).waitFor();
      await quiet(f);
      expect(await told(p, "있어요")).toEqual([label1]);
      await here(p).click();
    }
    if (reload) await create(p).click();
    await f.savedOnly(S1, label1);
    expect(f.sites).toHaveLength(added ? 2 : 1);
  });

it("delta 21 §121 · 다른 이름으로 이미 만든 사업장이 둘이면 「여기에 만들기」 위에 적힌 곳에 저장하고, 그 뒤 안내도 같은 회사와 사업장을 적는다", async () => {
  const f = await open(), { p } = f;
  await type(p, "합성 적어 둔 이름");
  await first(f.other);
  await more(f.other);
  await save(p);
  await here(p).waitFor();
  await quiet(f);
  expect(await told(p, "있어요")).toEqual([label2]);
  f.failOnce("first-time");
  await here(p).click();
  await create(p).click();
  await words(p, /QA 일시 저장 장애/u).first().waitFor();
  expect(f.calls("first-time").map(call => call.body.siteId)).toEqual([f.id(S2)]);
  const opened = await told(p, "열었어요");
  await create(p).click();
  await f.savedOnly(S2, label2);
  expect(f.savedAt()).toEqual([label2]);
  for (const shown of opened) expect(shown).toBe(label2);
});

it.each([S1, S2])("delta 21 §120 · 「%s」에 저장하다 실패한 뒤 둘째 탭이 다른 사업장을 열고 새로고침해도 화면에 적힌 곳에 저장한다", async name => {
  const f = await open(), { p } = f, [label, away] = name === S1 ? [label1, label2] : [label2, label1];
  await type(p);
  await first(f.other);
  await more(f.other);
  await save(p);
  f.failOnce("first-time");
  await picker(p).selectOption({ label });
  await words(p, /QA 일시 저장 장애/u).first().waitFor();
  await f.other.getByRole("combobox", { name: "지금 사업장" }).selectOption({ label: away });
  // 새로고침하지 않은 화면은 고른 곳을 그대로 쓴다.
  await create(p).waitFor();
  await p.reload();
  await here(p).waitFor();
  const shown = away === label1 ? S1 : S2;
  expect(await told(p, "있어요")).toEqual([away]);
  await here(p).click();
  await create(p).click();
  await f.savedOnly(shown, away);
  expect(f.savedAt()).toEqual([away]);
});

it("delta 21 §120 · 저장에 실패한 채 둘째 탭이 다른 사업장을 열어도 새로고침하지 않은 화면은 고른 곳에 다시 저장한다", async () => {
  const f = await open(), { p } = f;
  await type(p);
  await first(f.other);
  await more(f.other);
  await save(p);
  f.failOnce("first-time");
  await picker(p).selectOption({ label: label1 });
  await words(p, /QA 일시 저장 장애/u).first().waitFor();
  await f.other.getByRole("combobox", { name: "지금 사업장" }).selectOption({ label: label1 });
  await f.other.getByRole("combobox", { name: "지금 사업장" }).selectOption({ label: label2 });
  await create(p).click();
  await f.savedOnly(S1, label1);
});

it("delta 21 §120 · 「S1에 저장할까요?」를 띄운 사이 둘째 탭이 S2 를 더해 열어도 S1 에 저장한다", async () => {
  const f = await open(), { p } = f;
  await first(f.other);
  await p.reload();
  await title(p, S1 + "에 저장할까요?").waitFor();
  await more(f.other);
  await button(p, "여기에 저장").click();
  await title(p, "정하기").waitFor();
  expect(f.calls("first-time").map(call => [call.status, call.body.siteId])).toEqual([[201, f.id(S1)]]);
  expect(await body(p)).toContain(label1);
});

it("delta 21 §120 · 사업장 이름이 같은 두 회사는 회사 이름으로 가려 고르고, 새로고침해도 고른 회사에만 저장한다", async () => {
  const f = await open(), { p } = f;
  await type(p);
  await first(f.other);
  await more(f.other, C2, S1);
  await save(p);
  await picker(p).waitFor();
  expect(await picker(p).locator("option").allInnerTexts()).toEqual(["사업장을 골라 주세요", label1, `${C2} · ${S1}`]);
  await p.reload();
  await here(p).waitFor();
  await picker(p).selectOption({ label: label1 });
  await create(p).click();
  await title(p, "정하기").waitFor();
  const organizationId = f.organizations.find(org => org.name === S1)!.id;
  expect(f.calls("first-time").map(call => [call.status, call.body.organizationId])).toEqual([[201, organizationId]]);
});

it.each([
  { how: "사업장 이름이 같은 두 회사", company: C2, name: S1 },
  { how: "회사가 같은 두 사업장", company: S1, name: S2 },
].flatMap(more => [true, false].map(last => ({ ...more, last }))))(
  "delta 21 §121 · $how 가운데 문구에 적힌 회사와 사업장에 저장한다 (둘째 탭이 마지막에 연 곳이 더한 사업장 $last)", async ({ company, name, last }) => {
    const f = await open(), { p, other } = f, added = `${company} · ${name}`, expected = last ? added : label1;
    await type(p, "합성 적어 둔 이름");
    await first(other);
    if (company === S1) {
      await button(other, "사업장 추가").click();
      await other.getByRole("combobox", { name: /회사/u }).selectOption({ label: S1 });
      await field(other, "사업장 이름").fill(name);
      await button(other, "추가하기").click();
      await expect.poll(() => f.sites.length).toBe(2);
    } else await more(other, company, name);
    const now = other.getByRole("combobox", { name: "지금 사업장" });
    await expect.poll(() => now.locator("option:checked").innerText()).toBe(added);
    if (!last) await now.selectOption({ label: label1 });
    await save(p);
    await here(p).waitFor();
    await quiet(f);
    expect(await told(p, "있어요")).toEqual([expected]);
    await p.reload();
    await here(p).waitFor();
    await quiet(f);
    expect(await told(p, "있어요")).toEqual([expected]);
    await here(p).click();
    await create(p).waitFor();
    for (const shown of await told(p, "열었어요")) expect(shown).toBe(expected);
    await create(p).click();
    await title(p, "정하기").waitFor();
    expect(f.savedAt()).toEqual([expected]);
  });

/** 이어 쓸 답이 없는 첫 탭과 둘째 탭을 연다. */
async function bare() {
  const f = await browser(fixture(undefined, true)), { p } = f;
  await start(p);
  await setup(p).waitFor();
  const other = await f.tab();
  /** 첫 탭에서 한식당 평가표를 만들고, 저장된 곳을 「회사 이름 · 사업장 이름」으로 돌려준다. */
  const make = async () => {
    await pick(p);
    await button(p, /^평가표 만들기$|^평가표 초안 보기$/u).click();
    await title(p, "정하기").waitFor();
    return f.calls("first-time").map(call => {
      const at = f.sites.find(item => item.id === call.body.siteId)!;
      expect(call.body.organizationId).toBe(at.organization_id);
      return [call.status, `${f.organizations.find(org => org.id === at.organization_id)!.name} · ${at.name}`];
    });
  };
  return { ...f, other, make };
}
const now = (p: Page) => p.getByRole("combobox", { name: "지금 사업장" }).locator("option:checked").innerText();

it.each([
  { how: "그대로", company: C2, name: S2, cut: false },
  { how: "더한 사업장도 이름이 같음", company: C2, name: S1, cut: false },
  { how: "첫 응답이 끊겨 다시 누름", company: C2, name: S2, cut: true },
])("delta 21 §121 · 이어 쓸 답이 없을 때 S1 을 적고 「시작하기」를 누르면 S1 이 열리고 S1 에 저장한다 ($how)", async ({ company, name, cut }) => {
  const f = await bare(), { p, other } = f;
  await type(p);
  if (cut) {
    let done = false;
    f.options.drop = call => !done && call.tab === p && call.action === "context" && call.method === "POST" && (done = true);
    await button(p, "시작하기").click();
    await p.getByRole("alert").waitFor();
    await start(other);
  } else await first(other);
  await more(other, company, name);
  await button(p, "시작하기").click();
  await button(p, /^처음 만들어요/).waitFor();
  expect(await now(p)).toBe(label1);
  expect(await f.make()).toEqual([[201, label1]]);
  expect(f.sites).toHaveLength(2);
});

it("delta 21 §121 · 이어 쓸 답이 없고 적은 이름이 이미 있는 사업장과 다르면, 안내에 적힌 회사와 사업장이 열리고 그곳에 저장한다", async () => {
  const f = await bare(), { p, other } = f;
  await type(p, "합성 적어 둔 이름");
  await first(other);
  await more(other, C2, S1);
  await button(p, "시작하기").click();
  await button(p, /^처음 만들어요/).waitFor();
  const expected = `${C2} · ${S1}`;
  expect(await told(p, "열었어요")).toEqual([expected]);
  expect(await now(p)).toBe(expected);
  expect(await f.make()).toEqual([[201, expected]]);
});

it("delta 21 §121 · 「이미 만든 사업장을 열었어요」가 보이는 채 사업장 이름을 바꿔도 안내는 지금 저장할 곳의 이름을 적는다", async () => {
  const f = await bare(), { p, other } = f;
  await type(p, "합성 적어 둔 이름");
  await first(other);
  await more(other);
  await button(p, "시작하기").click();
  await button(p, /^처음 만들어요/).waitFor();
  expect(await told(p, "열었어요")).toEqual([label2]);
  await button(p, "관리").click();
  await field(p, "사업장 이름").fill("합성 새 이름");
  await button(p, "이름 저장").click();
  const renamed = `${C2} · 합성 새 이름`;
  await expect.poll(() => now(p)).toBe(renamed);
  for (const shown of await told(p, "열었어요")) expect(shown).toBe(renamed);
});
