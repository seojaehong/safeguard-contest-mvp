import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { browserTests, button, pick, restaurant, start, words } from "./helpers/delta11";
import { chooseCarrySite, installCarryPacket, makeAssessment } from "./helpers/delta15-carry";
import { expandAll, mark, preview, saveVisibleRows, startProposal, toggleJob, type Risk } from "./helpers/delta17-proposal";
import { sameName } from "./helpers/delta18-marks";

const browser = browserTests();
const empty = "담을 위험이 없어요. 위험을 하나 이상 남기거나 다른 일을 골라 주세요.";
const belt = "C-CAUGHT_IN-MACHINE-GENERAL";
const dust = "T06700:C-DUST-DUST_SRC-GENERAL";
const sewing = "봉제 공장 · 봉제";
const cutting = "봉제 공장 · 재단";

it("delta 17 §1 · 20204/sew 재단 끄기 → 봉제 끄기 → 생성", async () => {
  const f = await startProposal(await browser(), "20204", "sew");
  // delta_19 3항: 「재단」을 두 일이 나눠 쓰므로 고르기 화면의 온전한 이름으로 나온다.
  expect(preview(f).some(row => row.job === cutting)).toBe(true);
  await toggleJob(f, cutting, false);
  const last = await toggleJob(f, sewing, false);
  expect(last.filter(row => [cutting, sewing, "재단", "봉제"].includes(row.job))).toEqual([]);
  expect(last.some(row => row.key === "T01523:" + belt)).toBe(false);
  const { saved, jobs } = await saveVisibleRows(f);
  // delta_21 93항에서 줄이 빠지고 더해져 개수는 박지 않는다. 화면에 남은 줄이 그대로 저장된다.
  expect(saved.map(row => row.fields.hazard)).toEqual(last.map(row => row.hazard));
  expect(jobs.filter(job => ["T01522", "T01523", "T01533", "T01534"].includes(job))).toEqual([]);
});

it("delta 17 §1 · 20204/sew 봉제 끄기 → 재단 벨트에 있어요 → 재단 끄기 → 봉제·재단 순서로 켜기", async () => {
  const f = await startProposal(await browser(), "20204", "sew");
  const afterSew = await toggleJob(f, sewing, false);
  const shared = afterSew.find(row => row.key === "T01523:" + belt);
  expect(shared).toMatchObject({ job: cutting });
  await mark(f, shared!, "있어요");
  await toggleJob(f, cutting, false);
  await toggleJob(f, sewing, true);
  const final = await toggleJob(f, cutting, true);
  expect(final.some(row => row.key === "T01522:" + belt)).toBe(true);
  const { saved } = await saveVisibleRows(f);
  expect(saved.filter(row => row.fields.hazard === shared!.hazard)).toHaveLength(1);
});

it("delta 17 §1 · 21816/melt 단일 빼기 → 일 끄기 → 있어요 → 일 켜기 → 묶음 내 모두 빼기", async () => {
  const f = await startProposal(await browser(), "21816", "melt");
  const initial = preview(f);
  const grouped = [...new Set(initial.map(row => row.job))];
  const option = f.jobOptions.find(item => item.initial && grouped.includes(item.label))!;
  expect(option).toBeDefined();
  const unrelated = initial.find(row => row.job !== option.label)!;
  await mark(f, unrelated, "빼기");
  const without = await toggleJob(f, option.label, false);
  expect(without.some(row => row.job === option.label)).toBe(false);
  const retained = without.find(row => row.hazard !== unrelated.hazard)!;
  await mark(f, retained, "있어요");
  await toggleJob(f, option.label, true);
  await expandAll(f.p);
  await f.p.getByRole("group", { name: option.label + " 묶음 표시", exact: true })
    .getByRole("button", { name: "모두 빼기", exact: true }).click();
  const { saved } = await saveVisibleRows(f);
  expect(saved.some(row => row.fields.process === option.label || row.fields.hazard === unrelated.hazard)).toBe(false);
});

it("delta 17 §1 · 21847 옛 all 이어쓰기 → 종류에서 이전 → 제안에 보인 이름의 일 끄기 → 생성", async () => {
  const f = await startProposal(await browser(), "21847", "all");
  const row = preview(f).find(item => item.key === dust);
  expect(row).toBeDefined();
  // delta_18 2항: 위험이 다른 일의 이름(「부품 교환과 정비」) 아래 보이지 않는다.
  const option = f.jobOptions.find(item => item.label === row!.job) ?? f.jobOptions.find(item => sameName(item.label, row!.job));
  expect(option?.codes ?? [option?.id]).toContain("T06700");
  const final = await toggleJob(f, option!.label, false);
  expect(final.some(item => item.key === dust || item.hazard === row!.hazard)).toBe(false);
  const { saved, jobs } = await saveVisibleRows(f);
  expect(jobs).not.toContain("T06700");
  expect(saved.some(item => item.fields.hazard === row!.hazard)).toBe(false);
});

it.each([true, false])("delta 16 §5 / delta 17 §9 · 비회원=%s 제안에서 모두 빼기 → 질문 요약 → 생성 차단", async guest => {
  const f = await browser();
  await start(f.p, guest);
  await pick(f.p);
  const response = f.calls(guest ? "preview" : "first-time-preview").at(-1)?.reply;
  expect(response?.fieldJobs).toBe(0);
  expect(response).not.toHaveProperty("jobNames");
  await expandAll(f.p);
  const groupMarks = f.p.getByRole("group", { name: /묶음 표시$/u }).getByRole("button", { name: "모두 빼기", exact: true });
  expect(await groupMarks.count()).toBeGreaterThan(0);
  for (const drop of await groupMarks.all()) await drop.click();
  await words(f.p, empty).waitFor();
  const createLabel = guest ? "평가표 초안 보기" : "평가표 만들기";
  expect(await button(f.p, createLabel).isDisabled()).toBe(true);
  await button(f.p, "질문으로 하나씩 확인하기").click();
  await f.p.getByTestId("first-time-review").waitFor();
  await button(f.p, createLabel).click();
  await words(f.p, empty).waitFor();
  expect(f.calls("draft")).toEqual([]);
  expect(f.calls("first-time")).toEqual([]);
  expect(f.db.tables.cycles).toEqual([]);
});

it("delta 16 §5 / delta 17 §9 · 로그인 자동 저장도 모두 뺀 답은 생성 요청 없이 차단", async () => {
  const f = await browser();
  const selection = { ...restaurant, jobs: ["T07285"] };
  const offered = await f.post("first-time-preview", { answers: selection }, 200);
  expect(offered.fieldJobs).toBe(0);
  const risks = offered.rows as Risk[];
  expect(risks.length).toBeGreaterThan(0);
  await f.p.goto("http://127.0.0.1/login");
  const savedAt = await f.p.evaluate(() => Date.now());
  await installCarryPacket(f.p, JSON.stringify({ v: 3, requestId: randomUUID(), savedAt, attempted: false,
    answers: { ...selection, rowAnswers: Object.fromEntries(risks.map(({ key }) => [key, { value: "no", source: "proposal" }])) },
  }));
  await chooseCarrySite(f.p, f.scope.siteId);
  await f.p.getByTestId("risk-first-time").locator(':scope > [role="status"]').filter({ hasText: empty }).waitFor();
  expect(await makeAssessment(f.p).isDisabled()).toBe(true);
  expect(f.calls("first-time")).toEqual([]);
  expect(f.db.tables.cycles).toEqual([]);
});
