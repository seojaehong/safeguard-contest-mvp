import { expect, it } from "vitest";
import { Workbook } from "exceljs";
import type { Locator } from "playwright";
import {
  browserTests, button, confirm, direct, draft, field, fixture, nav, openCycle, pick, proposal, restaurant,
  start, words,
} from "./helpers/delta11";
import { adHocExcel, chooseUpload, draftCycle, restoreAssessment, reviewUpload } from "./helpers/delta13-upload";

const browser = browserTests();
const listed = { ...restaurant, jobs: ["T07285"] };
const saveUpload = "연결 확인 · 평가표 저장";
const questions = "질문으로 하나씩 확인하기";
const uploadButton = /^쓰던 서식이 있어요/u;
const cycleLabel = /^(?:회차|평가표)$/u;

it.each([
  { format: "SafeClaw 표준", standard: true, notice: "「1 판단기준·허용수준」 시트에 따로 있어요. 아래 「적용할 판정 기준」이 그 시트와 같은지 확인해 주세요." },
  { format: "다른 회사", standard: false, notice: "판독되지 않음 — 적용할 척도를 확인해 주세요." },
])("delta 15 §11 · $format 서식을 올리면 원본 판정 기준 안내를 표시한다", async ({ standard, notice }) => {
  const f = await browser();
  let bytes: Buffer;
  if (standard) {
    bytes = await adHocExcel();
  } else {
    const book = new Workbook();
    const sheet = book.addWorksheet("협력사 위험성평가");
    sheet.addRow(["공정", "작업", "위험요인", "감소대책"]);
    sheet.addRow(["QA 가공", "QA 이송", "QA 손 끼임", "QA 방호판 설치"]);
    bytes = Buffer.from(await book.xlsx.writeBuffer());
  }

  await start(f.p);
  await chooseUpload(f.p, bytes);
  await reviewUpload(f.p);
  expect(f.calls("sources").map(call => [call.status, call.reply.standard])).toEqual([[201, standard ? true : undefined]]);
  const criteria = f.p.getByText(/^원본 판정 기준 ·/u);
  expect(await criteria.isVisible()).toBe(true);
  expect(await criteria.innerText()).toBe("원본 판정 기준 · " + notice);
});

it("§2 결함 · 업로드 실패와 새로고침 뒤 같은 파일의 수시가 선택되고 바꾼 종류가 저장된다", async () => {
  const f = await browser();
  const bytes = await adHocExcel();
  f.failOnce("sources");
  await start(f.p);
  await chooseUpload(f.p, bytes);
  await words(f.p, /서식을 읽지 못했습니다/u).first().waitFor();
  expect(f.calls("sources").map(call => call.status)).toEqual([503]);
  expect(f.db.tables.cycles).toHaveLength(1);
  expect(f.db.tables.assessments).toHaveLength(0);
  const [cycle] = f.db.tables.cycles;
  const chosen = cycle.assessment_type === "regular" ? "initial" : "regular";
  await f.p.reload();
  const selection = f.p.getByRole("combobox", { name: cycleLabel });
  await selection.selectOption(cycle.id);
  if (!(await button(f.p, uploadButton).isVisible())) await nav(f.p).getByRole("button", { name: "고르기", exact: true }).click();
  await chooseUpload(f.p, bytes);
  const type = await reviewUpload(f.p);
  expect.soft(await type.inputValue(), "다시 올린 표지의 평가 종류").toBe("ad_hoc");
  await type.selectOption(chosen);
  await button(f.p, saveUpload).click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
  expect(f.calls("bindings").at(-1)?.body.assessmentType).toBe(chosen);
  expect(f.calls(/^cycles\//u, "PATCH")).toEqual([]);
  expect(f.calls("sources").map(call => [call.status, call.body.cycleId, call.body.fileName])).toEqual([
    [503, cycle.id, "QA 표준 수시.xlsx"], [201, cycle.id, "QA 표준 수시.xlsx"],
  ]);
  expect(f.db.tables.cycles.map(item => [item.id, item.assessment_type])).toEqual([[cycle.id, chosen]]);
  expect((await f.rows(cycle.id)).length).toBeGreaterThan(0);
});

it("§2 정상 · 첫 업로드에서 기본 수시를 저장하면 원장에도 수시가 남는다", async () => {
  const f = await browser();
  await start(f.p);
  await chooseUpload(f.p, await adHocExcel());
  expect(await (await reviewUpload(f.p)).inputValue()).toBe("ad_hoc");
  await button(f.p, saveUpload).click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
  expect(f.db.tables.cycles).toMatchObject([{ assessment_type: "ad_hoc" }]);
});

it("§2 결함 · 이미 위험이 있는 회차는 수시 표지를 올려도 기존 정기 종류를 보존한다", async () => {
  const f = fixture();
  const cycleId = await draftCycle(f, "QA 기존 정기");
  await f.post("assessments", { cycleId, fields: { process: "QA 작업", hazard: "QA 먼저 적은 위험" } });
  expect((await f.rows(cycleId)).map(row => row.fields.hazard)).toEqual(["QA 먼저 적은 위험"]);
  const restored = await restoreAssessment(f, cycleId, await adHocExcel());
  expect(restored.rows.length).toBeGreaterThan(1);
  expect(f.db.tables.cycles).toMatchObject([{ id: cycleId, assessment_type: "regular" }]);
});

it.each([
  ["결함 · 일반 회차의 공종만", false, "QA 공종", "", false],
  ["결함 · 일반 회차의 작업만", false, "", "QA 작업", false],
  ["정상 · 처음 만들기의 공종만", true, "QA 공종", "", false],
  ["정상 · 두 칸 모두 입력", false, "QA 공종", "QA 작업", false],
  ["정상 · 두 칸 모두 비움", false, "", "", true],
] as const)("§3 %s에서 공종·작업 분류 경고를 검사한다", async (_label, fromFirstTime, process, task, warning) => {
  const f = fixture();
  const id = fromFirstTime ? await f.make({ ...direct, customJob: process }) : await draftCycle(f, "QA 분류 확인");
  if (!fromFirstTime) await f.post("assessments", { cycleId: id, fields: { process, task, hazard: "QA 손 끼임" } });
  const [row] = await f.rows(id);
  expect([row.fields.process ?? "", row.fields.task ?? ""]).toEqual([process, task]);
  const quality = await f.get("quality", id);
  expect(quality.status).toBe(200);
  const findings = (quality.body.findings as { level: string; message: string; target: { assessmentId?: string } }[])
    .filter(item => item.level === "warning" && item.target.assessmentId === row.id &&
      /(?:공종|작업)(?:·(?:공종|작업))* 칸이 비어 있습니다/u.test(item.message));
  expect(findings.map(item => item.message)).toHaveLength(warning ? 1 : 0);
});

const position = (control: Locator) => control.evaluate(button => {
  const positions: string[] = [];
  for (let item: Element | null = button; item; item = item.parentElement) positions.push(getComputedStyle(item).position);
  return positions;
});

it.each([390, 1280])("§6 결함 · %ipx 받기 단추는 확정 입력 바로 다음에 있고 이를 가리지 않는다", async width => {
  const f = await browser();
  await f.p.setViewportSize({ width, height: 700 });
  await openCycle(f.p, await f.make(listed), "받기");
  const draftButton = button(f.p, draft), confirmButton = button(f.p, confirm);
  const controls = [field(f.p, "확정한 사람"), field(f.p, "개선대책 수립 완료일")];
  for (const control of [draftButton, confirmButton]) {
    expect.soft((await position(control)).filter(item => item === "fixed" || item === "sticky")).toEqual([]);
  }
  const inputsRightBefore = await draftButton.evaluate(button => {
    const group = button.parentElement;
    const before = group?.previousElementSibling;
    return Boolean(before?.querySelector("input:not([type=date])") && before.querySelector("input[type=date]"));
  });
  expect.soft(inputsRightBefore, "확정 입력 묶음 바로 다음에 단추 줄 위치").toBe(true);
  for (const control of controls) {
    await control.scrollIntoViewIfNeeded();
    expect.soft(await control.evaluate(el => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const center = document.elementFromPoint(left + width / 2, top + height / 2);
      return center === el || Boolean(center && el.contains(center));
    }), "입력칸 가운데가 다른 요소에 가려졌는지").toBe(true);
  }
});

it.each([390, 1280])("§6 정상 · %ipx 고르기와 정하기의 진행 단추는 계속 화면에 고정된다", async width => {
  const f = await browser();
  await f.p.setViewportSize({ width, height: 700 });
  await start(f.p);
  await pick(f.p);
  const choose = button(f.p, "평가표 만들기");
  expect((await position(choose)).some(item => item === "sticky" || item === "fixed")).toBe(true);
  await choose.click();
  await button(f.p, "확인하고 받기").waitFor();
  expect((await position(button(f.p, "확인하고 받기"))).some(item => item === "sticky" || item === "fixed")).toBe(true);
});

it.each([true, false])("§7 결함 · 비회원=%s 직접 적은 일만 있으면 질문 단추 없이 초안을 이어간다", async guest => {
  const f = await browser();
  await start(f.p, guest);
  await pick(f.p);
  await button(f.p, /^(?:일 더하거나 빼기|일 고치기)$/u).click();
  const checked = f.p.getByRole("group", { name: "하는 일" }).getByRole("checkbox", { checked: true });
  await checked.first().waitFor();
  const clear = button(f.p, "선택 풀기");
  if (await clear.isVisible()) await clear.press("Enter");
  while (await checked.count()) await checked.first().uncheck();
  await button(f.p, "목록에 없는 일이 있어요").press("Enter");
  await field(f.p, "일 이름").fill(direct.customJob);
  await button(f.p, "일 추가").click();
  await button(f.p, "다음").click();
  await proposal(f.p).waitFor();
  const candidates = f.calls(guest ? "preview" : "first-time-preview").at(-1)?.reply;
  expect(candidates?.rows).toEqual([]);
  await words(f.p, /직접 적은 일 1개\(현장 확인\)/u).waitFor();
  expect.soft(await button(f.p, questions).count()).toBe(0);
  const next = button(f.p, guest ? "평가표 초안 보기" : "평가표 만들기");
  expect(await next.isEnabled()).toBe(true);
  await next.click();
  if (guest) {
    const table = f.p.getByRole("table", { name: "평가표 초안" });
    await table.getByRole("cell", { name: direct.customJob, exact: true }).waitFor();
  } else {
    await expect.poll(() => f.calls("first-time").at(-1)?.status).toBe(201);
    expect((await f.rows(f.db.tables.cycles[0].id)).map(row => row.fields.process)).toEqual([direct.customJob]);
  }
});

it("§7 정상 · 목록 일에 실제 위험이 있으면 질문을 계속 열 수 있다", async () => {
  const f = await browser();
  await start(f.p);
  await pick(f.p);
  await button(f.p, questions).click();
  await f.p.getByRole("progressbar", { name: "답한 질문", exact: true }).waitFor();
  expect(await button(f.p, questions).count()).toBe(0);
  expect(f.calls("first-time")).toHaveLength(0);
});
