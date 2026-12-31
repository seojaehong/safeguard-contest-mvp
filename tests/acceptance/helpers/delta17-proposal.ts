import type { Page } from "playwright";
import { expect } from "vitest";
import { button, direct, proposal, words, type browserTests, type Json, type Preview } from "./delta11";
import { chooseCarrySite, makeAssessment, seedCarry } from "./delta15-carry";

const editJobs = /^(?:일 더하거나 빼기|일 고치기)$/u;
export type Option = { id: string; label: string; initial?: boolean; codes?: string[] };
export type Risk = Preview & { alsoIn?: string[] };
export type BrowserFixture = Awaited<ReturnType<ReturnType<typeof browserTests>>>;

export function preview(f: BrowserFixture): Risk[] {
  const call = f.calls("first-time-preview").at(-1);
  expect(call?.status, JSON.stringify(call?.reply)).toBe(200);
  expect(call?.reply).not.toHaveProperty("jobNames");
  return call!.reply.rows as Risk[];
}

export async function startProposal(f: BrowserFixture, business: string, typeId: string) {
  const selection = { business, typeId };
  const options = (await f.post("first-time-jobs", selection, 200)).jobs as Option[];
  const jobs = options.filter(option => typeId === "all" || option.initial)
    .flatMap(option => option.codes ?? [option.id]);
  expect(jobs.length).toBeGreaterThan(1);
  await f.make(direct);
  await seedCarry(f.p, { ...selection, jobs }, false);
  await chooseCarrySite(f.p, f.scope.siteId);
  await button(f.p, "정기 평가").waitFor();
  await button(f.p, "이전").click();
  await proposal(f.p).waitFor();
  expect(preview(f).length).toBeGreaterThan(0);
  expect(await button(f.p, /이 일은 안 해요|되돌리기/u).count()).toBe(0);
  for (const heading of await f.p.getByRole("button", { name: / · 위험 \d+개/u }).all()) {
    expect(await heading.locator("..").getByRole("button").count()).toBe(1);
  }
  return { ...f, jobOptions: options };
}

export const choices = (page: Page) => page.getByRole("group", { name: "하는 일", exact: true });
export async function openJobs(f: BrowserFixture) {
  await button(f.p, editJobs).click();
  const picker = choices(f.p);
  await picker.waitFor();
  return picker;
}
/** 고르기 화면에서 여러 일을 켜고 끈 뒤 「다음」을 한 번 누른다. */
export async function setJobs(f: BrowserFixture, changes: Record<string, boolean>) {
  const count = f.calls("first-time-preview").length;
  const picker = await openJobs(f);
  for (const [label, checked] of Object.entries(changes)) {
    const boxes = picker.getByRole("checkbox", { name: label, exact: true });
    expect(await boxes.count(), (await picker.locator("label").allTextContents()).join(" / ")).toBeGreaterThan(0);
    for (const box of await boxes.all()) await box.setChecked(checked);
  }
  await button(f.p, "다음").click();
  await expect.poll(() => f.calls("first-time-preview").length).toBe(count + 1);
  await proposal(f.p).waitFor();
  return preview(f);
}
export const toggleJob = (f: BrowserFixture, label: string, checked: boolean) => setJobs(f, { [label]: checked });

export async function expandAll(page: Page) {
  const all = button(page, "모두 펼치기");
  if (await all.isVisible()) await all.click();
  else {
    const collapsed = page.getByRole("button", { name: / · 위험 \d+개/u, expanded: false });
    if (await collapsed.count() === 1) await collapsed.click();
    const more = button(page, /^나머지 \d+줄 보기$/u);
    if (await more.isVisible()) await more.click();
  }
}

export async function mark(f: BrowserFixture, row: Risk, name: "있어요" | "빼기") {
  await expandAll(f.p);
  const card = f.p.getByRole("article").filter({ has: words(f.p, row.hazard) })
    .filter({ hasText: row.job + " · " });
  const control = card.getByRole("button", { name, exact: true });
  await control.click();
  expect(await control.getAttribute("aria-pressed")).toBe("true");
}

/** 위험 문장이 한 줄로 보이는지와 그 줄의 표시. */
export async function shownMark(f: BrowserFixture, hazard: string) {
  await expandAll(f.p);
  const card = f.p.getByRole("article").filter({ has: words(f.p, hazard) });
  expect(await card.count(), hazard).toBe(1);
  const pressed = async (name: string) => await card.getByRole("button", { name, exact: true }).getAttribute("aria-pressed") === "true";
  return await pressed("빼기") ? "빼기" : await pressed("있어요") ? "있어요" : "제안";
}

export async function saveVisibleRows(f: BrowserFixture) {
  const rows = preview(f);
  await expandAll(f.p);
  const articles = f.p.getByRole("article").filter({ has: button(f.p, "빼기") });
  expect(await articles.count()).toBe(rows.length);
  const visible = await articles.evaluateAll(elements => elements.map(element => ({
    job: (element.querySelector("small")?.textContent ?? "").replace(/ · (?:뺌|있어요|현장 확인|제안)$/u, ""),
    hazard: element.querySelector("p")?.textContent ?? "",
    removed: [...element.querySelectorAll("button")].some(button =>
      button.textContent === "빼기" && button.getAttribute("aria-pressed") === "true"),
    present: [...element.querySelectorAll("button")].some(button =>
      button.textContent === "있어요" && button.getAttribute("aria-pressed") === "true"),
  })));
  const pair = (job: string, hazard: string) => JSON.stringify([job, hazard]);
  const kept = visible.filter(row => !row.removed).map(row => pair(row.job, row.hazard)).sort();
  expect(kept.length).toBeGreaterThan(0);
  await makeAssessment(f.p).click();
  await button(f.p, "정기 평가").waitFor();
  await makeAssessment(f.p).click();
  await expect.poll(() => f.calls("first-time").length).toBe(1);
  const [created] = f.calls("first-time");
  expect(created.status, JSON.stringify(created.reply)).toBe(201);
  expect(f.traffic.filter(call => call.status === 400)).toEqual([]);
  expect(created.reply.rowCount).toBe(kept.length);
  const answers = created.body.answers as { presence: Json; jobs: string[] };
  const expectedMarks = Object.fromEntries(visible.flatMap(row => {
    if (!row.present && !row.removed) return [];
    const corresponding = rows.find(candidate => candidate.job === row.job && candidate.hazard === row.hazard);
    if (!corresponding) throw Error("Visible row missing from preview: " + row.hazard);
    return [[corresponding.key, row.removed ? "no" : "yes"]];
  }));
  expect(answers.presence).toEqual(expectedMarks);
  const saved = await f.rows(String(created.reply.cycleId));
  // delta_19 3항: 제안과 평가표의 일 이름은 글자까지 같다.
  const left = visible.filter(row => !row.removed);
  for (const { fields } of saved) {
    const index = left.findIndex(row => row.hazard === fields.hazard && row.job === fields.process);
    expect(index, "화면에 없는 줄이 평가표에 있음: " + pair(fields.process, fields.hazard)).toBeGreaterThanOrEqual(0);
    left.splice(index, 1);
  }
  expect(left).toEqual([]);
  return { saved, jobs: answers.jobs };
}
