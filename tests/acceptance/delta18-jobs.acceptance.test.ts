import { expect, it } from "vitest";
import { browserTests, button, field, pick, proposal, start, words, type Json } from "./helpers/delta11";
import { chooseCarrySite, seedCarry } from "./helpers/delta15-carry";
import { choices, expandAll, openJobs, preview, type BrowserFixture } from "./helpers/delta17-proposal";
import { codesOf, ledger, nameOf, sameName } from "./helpers/delta18-marks";

const browser = browserTests();
const dust = "T06700:C-DUST-DUST_SRC-GENERAL";

async function resume(answers: Json) {
  const f = await browser();
  await seedCarry(f.p, answers);
  await chooseCarrySite(f.p, f.scope.siteId);
  await proposal(f.p).waitFor();
  return f;
}
async function edit(f: BrowserFixture) {
  await button(f.p, /^(?:일 더하거나 빼기|일 고치기)$/u).click();
  await choices(f.p).waitFor();
}
const labels = (f: BrowserFixture) => choices(f.p).locator("label").evaluateAll(items => items.map(item => ({
  name: item.querySelector("span")?.firstChild?.textContent ?? "",
  checked: item.querySelector("input")!.checked,
})));

// 솔 7차 2번. 제안 화면에 보인 이름만 보고 끈다.
it.each([{ typeId: "all" }, {}])("delta 18 §2 · 21847 옛 답 %j 제안에 보인 이름의 일을 끄면 분진 위험이 초안에서 빠진다", async type => {
  const selection = { business: "21847", ...type };
  const menu = await ledger().menu(selection);
  expect(menu).not.toBeNull();
  const f = await resume({ ...selection, jobs: menu!.flatMap(codesOf) });
  const row = preview(f).find(item => item.key === dust)!;
  expect(row).toBeDefined();
  await expandAll(f.p);
  const card = f.p.getByRole("article").filter({ has: words(f.p, row.hazard) });
  const shown = (await card.first().locator("small").innerText()).replace(/ · (?:뺌|있어요|현장 확인|제안)$/u, "");
  await edit(f);
  const names = await labels(f);
  const exact = names.flatMap(({ name }, index) => name === shown ? [index] : []);
  const matching = exact.length ? exact : names.flatMap(({ name }, index) => sameName(name, shown) ? [index] : []);
  expect(matching, shown + " ← " + names.map(item => item.name).join(" / ")).toHaveLength(1);
  const count = f.calls("first-time-preview").length;
  await choices(f.p).getByRole("checkbox").nth(matching[0]).setChecked(false);
  await button(f.p, "다음").click();
  await expect.poll(() => f.calls("first-time-preview").length).toBe(count + 1);
  await proposal(f.p).waitFor();
  expect(preview(f).filter(item => item.key === dust || (item.hazard === row.hazard && item.job === shown))).toEqual([]);
  const remains = preview(f).some(item => item.hazard === row.hazard);
  await button(f.p, "평가표 만들기").click();
  await expect.poll(() => f.calls("first-time").at(-1)?.status).toBe(201);
  const created = f.calls("first-time").at(-1)!;
  const saved = await f.rows(String(created.reply.cycleId));
  expect(saved.some(item => item.fields.hazard === row.hazard)).toBe(remains);
  expect((created.body.answers as { jobs: string[] }).jobs).not.toContain("T06700");
});

// 아스트라 7차 3-3. 묶음의 코드 하나만 담긴 옛 답.
it.each([
  { business: "20204", typeId: "sew", code: "T01522", absent: "T01533" },
  { business: "21847", typeId: "all", code: "T06700", absent: undefined },
])("delta 18 §3 · $business/$typeId 에 $code 만 있는 옛 답은 켜진 일로 보이고 끄면 묶음 코드가 모두 빠진다", async ({ business, typeId, code, absent }) => {
  const menu = (await ledger().menu({ business, typeId }))!;
  const option = menu.find(item => codesOf(item).includes(code))!;
  expect(option).toBeDefined();
  expect(codesOf(option).length, "여러 코드가 한 묶음이어야 한다").toBeGreaterThan(1);
  if (absent) expect(codesOf(option)).toContain(absent);
  const others = menu.filter(item => item !== option).slice(0, 2);
  const f = await resume({ business, typeId, jobs: [code, ...others.flatMap(codesOf)] });
  expect(preview(f).some(row => row.key.startsWith(code + ":"))).toBe(true);
  await edit(f);
  const names = await labels(f);
  expect(names.map(item => item.name)).toEqual(menu.map(nameOf));
  expect(names.map(item => item.checked)).toEqual(menu.map(item => item === option || others.includes(item)));
  await choices(f.p).getByRole("checkbox").nth(menu.indexOf(option)).setChecked(false);
  const count = f.calls("first-time-preview").length;
  await button(f.p, "다음").click();
  await expect.poll(() => f.calls("first-time-preview").length).toBe(count + 1);
  const sent = (f.calls("first-time-preview").at(-1)!.body.answers as { jobs: string[] }).jobs;
  expect([...sent].sort()).toEqual(others.flatMap(codesOf).sort());
  expect(preview(f).filter(row => codesOf(option).includes(row.key.split(":")[0]))).toEqual([]);
});

// 아스트라 7차 3-2.
it.each([true, false])("delta 18 §6 · 비회원=%s 같은 이름이 입력칸에 남은 직접 적은 일을 빼면 다음을 눌러도 돌아오지 않는다", async guest => {
  const f = await browser();
  await start(f.p, guest);
  await pick(f.p);
  await openJobs(f);
  const custom = "별도 검수";
  const toggle = button(f.p, "목록에 없는 일이 있어요");
  await toggle.click();
  const input = field(f.p, "일 이름");
  await input.fill(custom);
  await button(f.p, "일 추가").click();
  await input.fill(custom);
  await words(f.p, "이미 더한 일이에요.").waitFor();
  await toggle.click();
  expect(await input.count()).toBe(0);
  await button(f.p, custom + " 빼기").click();
  await button(f.p, "다음").click();
  await proposal(f.p).waitFor();
  const answers = f.calls(guest ? "preview" : "first-time-preview").at(-1)!.body.answers as Json;
  expect(answers).not.toHaveProperty("customJob");
  expect(answers).not.toHaveProperty("customJobs");
  expect(await f.p.getByText(/직접 적은 일 \d+개/u).count()).toBe(0);
  await openJobs(f);
  if (!(await input.isVisible())) await toggle.click();
  expect(await input.inputValue()).toBe("");
  expect(await button(f.p, custom + " 빼기").count()).toBe(0);
  // 다른 이름을 적어 둔 입력은 지우지 않는다.
  await input.fill("QA 도장 작업");
  await button(f.p, "일 추가").click();
  await input.fill("QA 적다 만 작업");
  await button(f.p, "QA 도장 작업 빼기").click();
  expect(await input.inputValue()).toBe("QA 적다 만 작업");
});

// 화면에 보인 묶음 이름마다 고르기 화면에 같은 이름의 켜진 일이 하나 있고, 그 일을 끄면 묶음이 사라진다.
it.each([
  { name: "20204 봉제 공장(처음 켜진 일 그대로)", selection: { business: "20204", typeId: "sew" }, all: false, code: "T01536" },
  { name: "20401 목가구 공장(처음 켜진 일 그대로)", selection: { business: "20401", typeId: "furniture" }, all: false, code: "T06216" },
  { name: "22909 유형 없는 옛 답", selection: { business: "22909" }, all: true, code: "T07104" },
])("delta 18 §2 / delta 19 §3 · $name 화면의 묶음 이름을 고르기 화면의 같은 이름으로 끈다", async ({ selection, all, code }) => {
  const menu = (await ledger().menu(selection))!;
  const f = await resume({ ...selection, jobs: menu.filter(option => all || option.initial).flatMap(codesOf) });
  const heading = (name: string) => f.p.getByRole("button").filter({ hasText: name + " · 위험 " }).filter({ visible: true });
  const codes = codesOf(menu.find(option => codesOf(option).includes(code))!);
  const target = preview(f).find(row => codes.includes(row.key.split(":")[0]))!;
  expect(target).toBeDefined();
  const shown = await f.p.getByRole("button", { name: / · 위험 \d+개/u }).evaluateAll(items =>
    items.map(item => /^(.*?) · 위험 \d+개/u.exec((item.textContent ?? "").trim())?.[1] ?? ""));
  expect(shown).toContain(target.job);
  await edit(f);
  const names = await labels(f);
  const find = (group: string) => {
    const exact = names.flatMap(({ name }, index) => name === group ? [index] : []);
    return exact.length ? exact : names.flatMap(({ name }, index) => sameName(name, group) ? [index] : []);
  };
  const wrong = shown.filter(group => find(group).length !== 1 || !names[find(group)[0]].checked);
  expect.soft(wrong, "고르기 화면에 같은 이름의 켜진 일이 하나가 아님 ← " + names.map(item => (item.checked ? "[켬] " : "[끔] ") + item.name).join(" / ")).toEqual([]);
  for (const index of find(target.job)) await choices(f.p).getByRole("checkbox").nth(index).setChecked(false);
  const count = f.calls("first-time-preview").length;
  await button(f.p, "다음").click();
  await expect.poll(() => f.calls("first-time-preview").length).toBe(count + 1);
  await proposal(f.p).waitFor();
  expect(preview(f).filter(row => row.job === target.job || codes.includes(row.key.split(":")[0]))).toEqual([]);
  expect(await heading(target.job).count()).toBe(0);
});
