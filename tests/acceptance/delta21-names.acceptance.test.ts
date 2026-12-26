import { afterEach, expect, it, vi } from "vitest";
import industryOptions from "@/lib/risk-v0/first-time/industry-options.json";
import { browserTests, button, columns, openCycle, proposal, workbook, type Json } from "./helpers/delta11";
import { chooseCarrySite, makeAssessment, seedCarry } from "./helpers/delta15-carry";
import { choices, openJobs, preview } from "./helpers/delta17-proposal";
import { codesOf, ledger, sameName, title, typed, untyped, type Option, type Selection } from "./helpers/delta18-marks";

const renamed = vi.hoisted(() => ({ code: "", name: "이용자의 신청을 접수하고 처리 결과를 전달하는 일" }));
vi.mock("@/lib/risk-v0/first-time/industries", async original => {
  const actual = await original<typeof import("@/lib/risk-v0/first-time/industries")>();
  return { ...actual, krasIndustryDefinition: (code: string, rows: never, processes: { proc_cd: string; name: string }[]) =>
    actual.krasIndustryDefinition(code, rows, processes.map(item => item.proc_cd === renamed.code ? { ...item, name: renamed.name } : item) as never) };
});
afterEach(() => { renamed.code = ""; });
const browser = browserTests();
const long = (option: Option) => Array.from(option.label).length > 20;

it("delta 21 §7 · 모든 유형에서 20자를 넘는 일은 고르기에서만 줄고 제안과 저장한 평가표에는 온전한 이름이 나온다", async () => {
  const f = ledger();
  const wrong: string[] = [];
  let seen = 0;
  for (const selection of [...typed, ...untyped]) {
    const options = (await f.menu(selection)) ?? [];
    const where = title(selection) + " ";
    for (const option of options) {
      if (option.label.includes("…")) wrong.push(where + "온전한 이름에 줄임표: " + option.label);
      if (option.displayLabel && option.displayLabel !== option.label
        && !(long(option) && option.displayLabel.endsWith("…") && option.label.startsWith(option.displayLabel.slice(0, -1)))) {
        wrong.push(where + "고르기 이름: " + option.displayLabel + " / " + option.label);
      }
    }
    const shown = options.map(option => option.displayLabel ?? option.label);
    if (new Set(shown).size !== shown.length) wrong.push(where + "고르기에 똑같이 보이는 이름: " + shown.filter((name, i) => shown.indexOf(name) !== i).join(" / "));
    for (const option of options.filter(long)) {
      seen++;
      for (const row of await f.preview(selection, [option])) {
        if (!sameName(option.label, row.job)) wrong.push(where + option.label + " ← " + row.job);
      }
    }
  }
  expect(seen, "20자를 넘는 일").toBeGreaterThan(0);
  expect([...new Set(wrong)]).toEqual([]);
}, 240_000);

it("delta 21 §7 · 긴 이름의 일을 화면에서 골라 만들면 제안·정하기·평가표·엑셀에 줄임표가 없다", async () => {
  // 지금 자료에는 줄여 보일 만큼 긴 이름이 없다. 유형을 따로 짜지 않은 업종의 공정 이름 하나를 길게 바꾼다.
  const planned = new Set([...typed, ...untyped].map(item => item.business));
  const plain = ledger();
  let found: { selection: Selection; other: Option } | undefined;
  for (const { id: business } of industryOptions.filter(item => /^\d{5}$/u.test(item.id) && !planned.has(item.id))) {
    const menu = (await plain.menu({ business })) ?? [];
    const usable: Option[] = [];
    for (const option of menu) if (/^T\d/u.test(option.id) && !option.codes && (await plain.preview({ business }, [option])).length) usable.push(option);
    if (usable.length > 1) { renamed.code = usable[0].id; found = { selection: { business }, other: usable[1] }; break; }
  }
  expect(found, "일이 둘 이상인 업종").toBeDefined();
  const { selection, other } = found!;
  const option = (await ledger().menu(selection))!.find(item => item.id === renamed.code)!;
  expect(option.label).toBe(renamed.name);
  expect(option.displayLabel).toMatch(/^.{1,20}…$/u);
  const f = await browser();
  await seedCarry(f.p, { ...selection, jobs: codesOf(other) } as Json);
  await chooseCarrySite(f.p, f.scope.siteId);
  await proposal(f.p).waitFor();
  await openJobs(f);
  const box = choices(f.p).locator("label").filter({ hasText: option.displayLabel! });
  expect(await box.count()).toBe(1);
  await box.getByRole("checkbox").setChecked(true);
  const count = f.calls("first-time-preview").length;
  await button(f.p, "다음").click();
  await expect.poll(() => f.calls("first-time-preview").length).toBe(count + 1);
  await proposal(f.p).waitFor();
  const mine = preview(f).filter(row => codesOf(option).includes(row.key.split(":")[0]));
  expect(mine.length).toBeGreaterThan(0);
  const names = [...new Set(mine.map(row => row.job))];
  expect(names).toHaveLength(1);
  expect(sameName(option.label, names[0]), names[0]).toBe(true);
  expect(await f.p.locator("body").innerText()).toContain(names[0]);
  expect(await f.p.locator("body").innerText()).not.toContain(option.displayLabel!);

  await makeAssessment(f.p).click();
  await expect.poll(() => f.calls("first-time").at(-1)?.status).toBe(201);
  const id = f.db.tables.cycles.at(-1)!.id;
  const processes = (await f.rows(id)).map(row => row.fields.process);
  expect(processes).toContain(names[0]);
  expect(processes.filter(name => name.includes("…"))).toEqual([]);
  await openCycle(f.p, id);
  expect(await f.p.locator("body").innerText()).toContain(names[0]);
  expect(await f.p.locator("body").innerText()).not.toContain(option.displayLabel!);
  const sheet = columns(await workbook(await f.exportBytes(id))).rows as Record<string, string>[];
  expect(sheet.map(row => row["공정"])).toContain(names[0]);
  expect(sheet.filter(row => row["공정"].includes("…"))).toEqual([]);
}, 120_000);
