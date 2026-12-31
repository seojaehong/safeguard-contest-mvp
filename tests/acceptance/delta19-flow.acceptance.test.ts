import { expect, it } from "vitest";
import { browserTests, button, columns, direct, field, pick, proposal, start, title, words, workbook, type Json } from "./helpers/delta11";
import { chooseCarrySite, installCarryPacket, makeAssessment, readCarryPacket, seedCarry } from "./helpers/delta15-carry";
import { choices, expandAll, openJobs, preview, setJobs, startProposal, type BrowserFixture, type Risk } from "./helpers/delta17-proposal";
import { codesOf, ledger, nameOf, typed, untyped, type Mark, type Selection } from "./helpers/delta18-marks";

const browser = browserTests();
const belt = "C-CAUGHT_IN-MACHINE-GENERAL";
const sewing = "봉제 공장 · 봉제";
const cutting = "봉제 공장 · 재단";

async function resume(answers: Json) {
  const f = await browser();
  await seedCarry(f.p, answers);
  await chooseCarrySite(f.p, f.scope.siteId);
  await proposal(f.p).waitFor();
  return f;
}
const card = (f: BrowserFixture, row: Pick<Risk, "job" | "hazard">) => f.p.getByRole("article")
  .filter({ has: words(f.p, row.hazard) }).filter({ has: f.p.locator("small").filter({ hasText: row.job + " · " }) });
async function press(f: BrowserFixture, row: Pick<Risk, "job" | "hazard">, name: "있어요" | "빼기") {
  await expandAll(f.p);
  await card(f, row).getByRole("button", { name, exact: true }).click();
  expect(await shown(f, row)).toBe(name);
}
async function shown(f: BrowserFixture, row: Pick<Risk, "job" | "hazard">): Promise<Mark> {
  await expandAll(f.p);
  expect(await card(f, row).count(), row.job + " / " + row.hazard).toBe(1);
  for (const name of ["빼기", "있어요"] as const) {
    if (await card(f, row).getByRole("button", { name, exact: true }).getAttribute("aria-pressed") === "true") return name;
  }
  return "제안";
}
const labels = (f: BrowserFixture) => choices(f.p).locator("label").evaluateAll(items => items.map(item => ({
  name: item.querySelector("span")?.firstChild?.textContent ?? "", checked: item.querySelector("input")!.checked,
})));

/** 유형 없는 옛 답에서 두 일에 함께 걸린 문장과, 그 문장이 없는 일 하나를 찾는다. */
async function sharedLine(selection: Selection) {
  const f = ledger(), menu = (await f.menu(selection))!;
  const owners = [] as { option: (typeof menu)[number]; hazards: string[] }[];
  for (const option of menu) owners.push({ option, hazards: (await f.preview(selection, [option])).map(row => row.hazard) });
  for (const { option: first, hazards } of owners) for (const hazard of hazards) {
    const second = owners.find(item => item.option !== first && item.hazards.includes(hazard));
    // 두 일을 끄고도 제안이 비지 않게 하나를 더 켠다. 같은 문장이 없는 일이어야 한다.
    const rest = owners.find(item => item.hazards.length && !item.hazards.includes(hazard));
    if (second && rest) return { hazard, first, second: second.option, rest: rest.option };
  }
  throw Error("두 일에 함께 걸린 위험이 없습니다: " + selection.business);
}
const plain = [{ business: "20204", typeId: "all" }, { business: "20204" }] as const;

// delta_21 92항: 유형 없는 답도 같은 문장을 한 줄로 합치고, 표시는 문장에 붙는다(종전에는 일마다 따로였다).
it.each(plain)("delta 19 §1 · 유형 없는 답 %j 도 같은 문장은 한 줄이고, 그 일을 끄면 표시를 지닌 채 다른 일로 옮겨 간다", async selection => {
  const { hazard, first, second, rest } = await sharedLine(selection);
  const f = await resume({ ...selection, jobs: [first, second, rest].flatMap(codesOf) });
  expect(f.calls("first-time-preview").at(-1)!.reply.sharedHazards).toBe(true);
  const line = () => {
    const rows = preview(f).filter(row => row.hazard === hazard);
    expect(rows).toHaveLength(1);
    return rows[0];
  };
  const under = (option: typeof first) => codesOf(option).includes(line().key.split(":")[0]);
  await press(f, line(), "빼기");
  await setJobs(f, { [nameOf(first)]: false });
  expect(under(second)).toBe(true);
  expect(await shown(f, line())).toBe("빼기");
  await setJobs(f, { [nameOf(first)]: true, [nameOf(second)]: false });
  expect(under(first)).toBe(true);
  expect(await shown(f, line())).toBe("빼기");
  await press(f, line(), "있어요");
  await setJobs(f, { [nameOf(second)]: true });
  expect(await shown(f, line())).toBe("있어요");
});

it("delta 19 §1 · 유형을 고른 업종은 합쳐 보인다고 알리고, 같은 문장을 두 줄로 내지 않는다", async () => {
  const f = ledger();
  const wrong: string[] = [];
  for (const selection of typed) {
    const options = (await f.menu(selection))!;
    const { body } = await f.previewResponse({ ...selection, jobs: options.filter(option => option.initial).flatMap(codesOf) });
    const hazards = (body.rows as Risk[]).map(row => row.hazard);
    if (body.sharedHazards !== true || new Set(hazards).size !== hazards.length) wrong.push(selection.business + "/" + selection.typeId);
  }
  expect(wrong).toEqual([]);
}, 120_000);

it.each(["새로고침", "로그인 이어쓰기"])("delta 19 §2 · 화면에 없는 위험의 마지막 표시가 %s 뒤에도 남는다", async way => {
  const guest = way === "로그인 이어쓰기";
  const f = guest ? await browser() : await startProposal(await browser(), "20204", "sew");
  const rows = () => f.calls(guest ? "preview" : "first-time-preview").at(-1)!.reply.rows as Risk[];
  const next = async (changes: Record<string, boolean>, action: string) => {
    const count = f.calls(action).length;
    const picker = await openJobs(f);
    for (const [name, on] of Object.entries(changes)) await picker.getByRole("checkbox", { name, exact: true }).setChecked(on);
    await button(f.p, "다음").click();
    await expect.poll(() => f.calls(action).length).toBe(count + 1);
    await proposal(f.p).waitFor();
  };
  if (guest) {
    await start(f.p, true);
    await pick(f.p, "봉제 공장");
  }
  const action = guest ? "preview" : "first-time-preview";
  const gone = rows().find(row => row.key.endsWith(":" + belt) && row.job === sewing)!;
  expect(gone).toBeDefined();
  const kept = rows().find(row => ![sewing, cutting].includes(row.job))!;
  await press(f, gone, "빼기");
  await press(f, kept, "있어요");
  await next({ [sewing]: false, [cutting]: false }, action);
  expect(rows().some(row => row.hazard === gone.hazard)).toBe(false);
  if (guest) {
    await button(f.p, "평가표 초안 보기").click();
    await title(f.p, "평가표 초안").waitFor();
    await Promise.all([f.p.waitForURL(url => url.pathname === "/login", { timeout: 5000 }),
      button(f.p, "로그인하고 이어서 저장").click()]);
    await f.make(direct);
    await start(f.p);
    const site = f.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
    await site.selectOption(f.scope.siteId);
    await button(f.p, "정기 평가").waitFor();
    await button(f.p, "이전").click();
  } else {
    await f.p.reload();
    await f.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).selectOption(f.scope.siteId);
    await proposal(f.p).or(button(f.p, "정기 평가")).first().waitFor();
    if (!(await proposal(f.p).isVisible())) await button(f.p, "이전").click();
  }
  await proposal(f.p).waitFor();
  const again = preview(f).find(row => row.hazard === kept.hazard)!;
  expect(await shown(f, again)).toBe("있어요");
  // 전에 켠 적 없던 차례로 재단만 켠다. 문장은 재단 아래에서 나온다.
  await setJobs(f, { [cutting]: true });
  expect(await shown(f, preview(f).find(row => row.hazard === gone.hazard)!)).toBe("빼기");
  await setJobs(f, { [sewing]: true });
  expect(await shown(f, preview(f).find(row => row.hazard === gone.hazard)!)).toBe("빼기");
});

it("delta 19 §2 · 유형 없는 답도 끈 일의 표시가 새로고침 뒤에 그 문장으로 돌아온다", async () => {
  const selection = plain[0];
  const { hazard, first, second, rest } = await sharedLine(selection);
  const f = await resume({ ...selection, jobs: [first, second, rest].flatMap(codesOf) });
  const line = () => preview(f).find(row => row.hazard === hazard)!;
  await press(f, line(), "빼기");
  await setJobs(f, { [nameOf(first)]: false, [nameOf(second)]: false });
  expect(line()).toBeUndefined();
  await f.p.reload();
  await f.p.getByRole("combobox", { name: "어느 사업장에 저장할까요?" }).selectOption(f.scope.siteId);
  await proposal(f.p).waitFor();
  await setJobs(f, { [nameOf(second)]: true });
  expect(await shown(f, line())).toBe("빼기");
  await setJobs(f, { [nameOf(first)]: true });
  expect(await shown(f, line())).toBe("빼기");
});

it("delta 19 §2 · 화면 밖 표시가 없는 옛 보관본은 화면에 있던 표시만 잇는다", async () => {
  const f = await startProposal(await browser(), "20204", "sew");
  const gone = preview(f).find(row => row.key.endsWith(":" + belt) && row.job === sewing)!;
  const kept = preview(f).find(row => ![sewing, cutting].includes(row.job))!;
  await press(f, gone, "빼기");
  await press(f, kept, "있어요");
  await setJobs(f, { [sewing]: false, [cutting]: false });
  const packet = JSON.parse((await readCarryPacket(f.p))!) as { answers: { rowAnswers: Json } & Json };
  // 옛 판이 보관하던 칸만 남긴다.
  for (const key of Object.keys(packet.answers)) {
    if (!["business", "typeId", "jobs", "customJob", "customJobs", "customOnly", "rowAnswers"].includes(key)) delete packet.answers[key];
  }
  expect(JSON.stringify(packet)).not.toContain(gone.key);
  await installCarryPacket(f.p, JSON.stringify(packet));
  await chooseCarrySite(f.p, f.scope.siteId);
  await proposal(f.p).or(button(f.p, "정기 평가")).first().waitFor();
  if (!(await proposal(f.p).isVisible())) await button(f.p, "이전").click();
  await proposal(f.p).waitFor();
  expect(await shown(f, preview(f).find(row => row.hazard === kept.hazard)!)).toBe("있어요");
  await setJobs(f, { [sewing]: true });
  expect(await shown(f, preview(f).find(row => row.hazard === gone.hazard)!)).toBe("제안");
});

it.each<Selection>([{ business: "20204", typeId: "sew" }, { business: "20401", typeId: "furniture" }, { business: "22909" }])(
  "delta 19 §3 · %j 제안·정하기·평가표·엑셀의 일 이름이 같다", async selection => {
    const menu = (await ledger().menu(selection))!;
    const f = await resume({ ...selection, jobs: menu.filter(option => option.initial ?? !selection.typeId).flatMap(codesOf) });
    await expandAll(f.p);
    const offered = [...new Set(await f.p.getByRole("article").locator("small").evaluateAll(items =>
      items.map(item => (item.textContent ?? "").replace(/ · (?:뺌|있어요|현장 확인|제안)$/u, ""))))].sort();
    expect(offered.length).toBeGreaterThan(1);
    await makeAssessment(f.p).click();
    await title(f.p, "정하기").waitFor({ timeout: 10_000 });
    const id = String(f.calls("first-time").at(-1)!.reply.cycleId);
    const rows = await f.rows(id);
    const field = Number(f.calls("first-time-preview").at(-1)!.reply.fieldJobs ?? 0);
    const saved = [...new Set(rows.map(row => row.fields.process))].sort();
    expect(saved.filter(name => !offered.includes(name)).length, saved.join(" / ")).toBeLessThanOrEqual(field);
    expect(offered.filter(name => !saved.includes(name)), "제안에만 있는 이름").toEqual([]);
    const headings = await f.p.getByRole("button", { name: / · 위험 \d+개/u }).evaluateAll(items =>
      items.map(item => /^(.*?) · 위험 \d+개/u.exec((item.textContent ?? "").trim())?.[1] ?? ""));
    if (headings.length) expect([...new Set(headings)].sort(), "정하기의 묶음 이름").toEqual(saved);
    else expect(saved.filter(async name => !(await f.p.locator("body").innerText()).includes(name))).toEqual([]);
    const sheet = columns(await workbook(await f.exportBytes(id)));
    const text = sheet.rows.map(row => Object.values(row));
    expect(text).toHaveLength(rows.length);
    for (const name of saved) {
      expect(text.filter(cells => cells.some(cell => cell === name || cell.startsWith(name + " / "))).length, "엑셀의 「" + name + "」 줄")
        .toBe(rows.filter(row => row.fields.process === name).length);
    }
  }, 60_000);

it("delta 19 §4 · 처음 켜진 일과 이름이 같은 추가 일이 든 옛 답은 켜진 한 칸으로 보이고 끄면 둘 다 빠진다", async () => {
  // 같은 이름의 추가 일은 검수 자료에서 찾는다. 처음 켜진 일은 고르기 자료의 처음 목록 그대로여야 한다.
  const plain = ledger();
  let found: { selection: Selection; name: string; first: string[]; extra: string[]; other: string[] } | undefined;
  for (const selection of typed) {
    const options = (await plain.menu(selection))!;
    const option = options.find(item => item.initial && item.twins?.length);
    const other = options.find(item => item !== option && item.initial);
    if (option && other) { found = { selection, name: nameOf(option), first: codesOf(option), extra: option.twins!, other: codesOf(other) }; break; }
  }
  expect(found, "같은 이름의 추가 일이 있는 유형").toBeDefined();
  const { selection, name, first, extra, other } = found!;
  expect(first.some(code => extra.includes(code))).toBe(false);
  for (const jobs of [[...extra, ...other], [...first, ...extra, ...other]]) {
    const f = await resume({ ...selection, jobs });
    await openJobs(f);
    expect((await labels(f)).filter(item => item.name === name)).toEqual([{ name, checked: true }]);
    await choices(f.p).getByRole("checkbox", { name, exact: true }).setChecked(false);
    const count = f.calls("first-time-preview").length;
    await button(f.p, "다음").click();
    await expect.poll(() => f.calls("first-time-preview").length).toBe(count + 1);
    const sent = (f.calls("first-time-preview").at(-1)!.body.answers as { jobs: string[] }).jobs;
    expect([...sent].sort()).toEqual([...other].sort());
    await proposal(f.p).waitFor();
    await setJobs(f, { [name]: true });
    const again = (f.calls("first-time-preview").at(-1)!.body.answers as { jobs: string[] }).jobs;
    expect([...again].sort(), "다시 켜면 처음 켜져 있는 일만").toEqual([...other, ...first].sort());
  }
}, 60_000);

it("delta 19 §4 · 모든 유형과 옛 답에서 고르기 화면의 이름은 한 번씩만 나온다", async () => {
  const f = ledger();
  const repeated: string[] = [];
  for (const selection of [...typed, ...untyped]) {
    const names = ((await f.menu(selection)) ?? []).map(nameOf);
    for (const name of new Set(names.filter((item, index) => names.indexOf(item) !== index))) {
      repeated.push(selection.business + "/" + (selection.typeId ?? "유형 없음") + " " + name);
    }
  }
  expect(repeated).toEqual([]);
}, 120_000);

it.each([true, false])("delta 19 §5 · 비회원=%s 적다 만 일 이름은 접으면 비고 다음에서 담기지 않는다", async guest => {
  const f = await browser();
  await start(f.p, guest);
  await pick(f.p);
  await openJobs(f);
  const toggle = button(f.p, "목록에 없는 일이 있어요");
  const input = field(f.p, "일 이름");
  if (!(await input.isVisible())) await toggle.click();
  await input.fill("QA 적다 만 일");
  await toggle.click();
  expect(await input.count()).toBe(0);
  await toggle.click();
  expect(await input.inputValue()).toBe("");
  await input.fill("QA 다시 적다 만 일");
  await toggle.click();
  await button(f.p, "다음").click();
  await proposal(f.p).waitFor();
  const answers = f.calls(guest ? "preview" : "first-time-preview").at(-1)!.body.answers as Json;
  expect(JSON.stringify(answers)).not.toContain("적다 만 일");
  expect(await f.p.getByText(/직접 적은 일 \d+개/u).count()).toBe(0);
  // 접지 않고 적은 이름은 지금처럼 담긴다.
  await openJobs(f);
  if (!(await input.isVisible())) await toggle.click();
  await input.fill("QA 보이는 일");
  await button(f.p, "일 추가").click();
  await toggle.click();
  await button(f.p, "다음").click();
  await proposal(f.p).waitFor();
  expect(JSON.stringify(f.calls(guest ? "preview" : "first-time-preview").at(-1)!.body.answers)).toContain("QA 보이는 일");
});
