import type { Page } from "playwright";
import { expect, it } from "vitest";
import { browserTests, button, confirm, day, disclosure, field, fixture, nav, openCycle, restaurant, site, start, title, workbook, type Json } from "./helpers/delta11";
import { chooseUpload, draftCycle, hazard, openGeneral, restoreAssessment, reviewUpload, standardExcel } from "./helpers/delta13-upload";
import { decide, finish, risk, sheet, workspace, button as key, nav as steps } from "./one-path-fixture";

const browser = browserTests();
const setup = workspace();
const add = (p: Page) => button(p, "사업장 추가");
const manage = (p: Page) => button(p, "관리");
async function expectLock(p: Page, locked: boolean) {
  for (const control of [add(p), manage(p)]) {
    await expect.poll(async () => await control.getAttribute("aria-disabled") === "true").toBe(locked);
  }
  expect(await site(p).isDisabled()).toBe(locked);
}

it("delta 19 §6 · 위험성을 정하지 않은 평가표의 기본 서식에 「위험성」 칸이 있고 적어 올리면 위험성으로 읽는다", async () => {
  const donor = fixture();
  const { cycle } = await donor.post("cycles", { assessmentType: "regular", cycleLabel: "QA 빈 위험성" });
  const id = (cycle as { id: string }).id;
  for (const name of [hazard, "QA 바닥 미끄러짐"]) {
    await donor.post("assessments", { cycleId: id, fields: { process: "QA 가공", task: "QA 이송", hazard: name, controlMeasure: "QA 조치" } });
  }
  const book = await workbook(await donor.exportBytes(id));
  const table = book.getWorksheet("3 위험성평가표")!;
  const headers: [string, number, number][] = [];
  table.eachRow(row => row.eachCell((cell, column) => {
    if (cell.text === "위험성" && cell.master.address === cell.address) headers.push([cell.text, row.number, column]);
  }));
  expect(headers, "「위험성」 머리글").toHaveLength(1);
  const column = headers[0][2];
  table.eachRow(row => {
    if (row.values && row.getCell(1).text === "1") row.getCell(column).value = "상";
    if (row.values && row.getCell(1).text === "2") row.getCell(column).value = "하";
  });
  const f = await browser();
  await start(f.p);
  await chooseUpload(f.p, Buffer.from(await book.xlsx.writeBuffer()));
  await reviewUpload(f.p);
  await button(f.p, "연결 확인 · 평가표 저장").click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
  await title(f.p, "점검 결과").waitFor();
  const rows = await f.rows(f.db.tables.cycles[0].id);
  expect(rows.map(row => [row.fields.hazard, (row as unknown as { scale?: { riskLevel?: string } }).scale?.riskLevel])).toEqual([[hazard, "상"], ["QA 바닥 미끄러짐", "하"]]);
});

it.each(["맡을 사람", "기한"])("delta 19 §7 · 한꺼번에 바꾸기에서 비운 %s 칸은 바꾸지 않음이라 받기를 막지 않는다", async name => {
  const s = sheet("bulk-empty", [1, 2, 3].map(number => ({ ...risk(number), defaultAssignment: true })));
  const f = await setup([s]);
  await f.open("bulk-empty");
  await steps(f.p).getByRole("button", { name: "정하기", exact: true }).click();
  await decide(f.p);
  await key(f.p, "한꺼번에 바꾸기").click();
  const apply = key(f.p, /^\d+줄 바꾸기$/u);
  const panel = apply.locator("..");
  const input = panel.getByLabel(name, { exact: true });
  const before = s.rows.map(row => ({ ...row.fields }));
  const value = name === "기한" ? "2027-01-20" : "QA 다른 담당";
  await input.fill(value);
  const next = key(f.p, "확인하고 받기");
  await next.click();
  expect(await f.p.getByRole("heading", { name: "평가표가 준비됐어요" }).isVisible(), "적은 값이 남으면 막는다").toBe(false);
  await input.fill("");
  await next.click();
  await finish(f.p);
  expect(s.rows.map(row => row.fields)).toEqual(before);
});

it("delta 19 §8 · 함께 본 직원 수에 0을 적고 확정하면 사업장 선택과 관리가 풀린다", async () => {
  const f = await browser();
  const id = await f.make({ ...restaurant, jobs: ["T07285"] });
  await openCycle(f.p, id, "받기");
  await field(f.p, "함께 본 직원 수").fill("0");
  await button(f.p, confirm).click();
  await button(f.p, "이대로 확정하고 받기").click();
  await expect.poll(() => f.calls("confirm").at(-1)?.status).toBe(200);
  expect(f.db.tables.cycles[0].status).toBe("confirmed");
  expect(f.db.tables.participation).toHaveLength(0);
  await expectLock(f.p, false);
  await site(f.p).selectOption(f.second.siteId);
  await expect.poll(() => site(f.p).inputValue()).toBe(f.second.siteId);
});

it.each([false, true])("delta 19 §9 · 작업 전 점검 기록을 적다 만 동안 사업장이 잠기고 되돌리거나 저장하면 풀린다 (확정=%s)", async confirmed => {
  const f = await browser();
  const id = await draftCycle(f, "QA 점검 기록");
  await restoreAssessment(f, id, await standardExcel());
  if (confirmed) await f.finalize(id);
  await openGeneral(f, id);
  await nav(f.p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
  const journal = disclosure(f.p, /작업 전 점검 기록/u);
  if (!(await journal.isVisible())) await disclosure(f.p, /^교육(?:\s|$)/u).click();
  await journal.click();
  await expectLock(f.p, false);
  const role = f.p.getByRole("textbox", { name: "진행 역할" });
  const owner = f.p.getByRole("spinbutton", { name: "도급인 참석 인원" });
  const partner = f.p.getByRole("spinbutton", { name: "수급인 참석 인원" });
  const picked = f.p.getByRole("combobox", { name: "공유한 작업과 위험" });
  const shared = f.p.getByRole("checkbox", { name: /표시한 위험/u });
  const work = f.p.getByRole("group", { name: "작업 전에 공유한 평가 결과" }).getByLabel("작업일", { exact: true });
  const option = (await picked.locator("option").filter({ hasText: hazard }).getAttribute("value"))!;

  // 칸마다 적으면 잠기고 처음 값으로 되돌리면 풀린다.
  const today = await work.inputValue();
  const undo: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
    ["진행 역할", () => role.fill("QA 반장"), () => role.fill("")],
    ["도급인 인원", () => owner.fill("2"), () => owner.fill("")],
    ["수급인 인원", () => partner.fill("1"), () => partner.fill("")],
    ["위험", () => picked.selectOption(option), () => picked.selectOption("")],
    ["공유 확인", () => shared.check(), () => shared.uncheck()],
    ["작업일", () => work.fill("2026-12-01"), () => work.fill(today)],
  ];
  for (const [name, change, back] of undo) {
    await change();
    await expectLock(f.p, true).catch(error => { throw Error(name + " 적는 중 잠김: " + String(error)); });
    await back();
    await expectLock(f.p, false).catch(error => { throw Error(name + " 되돌린 뒤 풀림: " + String(error)); });
  }
  await role.fill("QA 반장");
  await owner.fill("2");
  await partner.fill("1");
  await picked.selectOption(option);
  await shared.check();
  await expectLock(f.p, true);
  await button(f.p, "일지 저장").click();
  await expect.poll(() => f.calls("tbm-logs").at(-1)?.status).toBe(201);
  await expectLock(f.p, false);
  await role.fill("QA 다른 반장");
  await expectLock(f.p, true);
  const sent = f.calls("tbm-logs").at(-1)!.body as Json;
  expect(sent).toMatchObject({ facilitator: "QA 반장", principalCount: 2, contractorCount: 1 });
});
