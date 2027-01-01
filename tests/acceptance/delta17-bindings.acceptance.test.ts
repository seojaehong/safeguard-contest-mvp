import { Workbook } from "exceljs";
import { expect, it, vi } from "vitest";
import { browserTests, button, columns, cover, disclosure, download, field, fixture, nav, start, title, words, workbook } from "./helpers/delta11";
import { chooseUpload, coverFields, draftCycle, hazard, openGeneral, sameFormatNotice as notice, standardExcel, restoreAssessment, reviewUpload, sourcedAssessment } from "./helpers/delta13-upload";

const browser = browserTests();
const save = "연결 확인 · 평가표 저장";
const failure = "위험은 저장했어요. 평가 종류, 담당자, 날짜는 옮기지 못했어요. 확인해서 적어 주세요.";
const checker = "QA 파일에만 적은 확인자";
type Ledger = ReturnType<typeof fixture>;

function actionTexts(book: Workbook) {
  const sheet = book.getWorksheet("4 개선대책 실행");
  if (!sheet) throw Error("개선대책 실행 시트가 없습니다.");
  const values: string[] = [];
  sheet.eachRow(row => row.eachCell(cell => values.push(cell.text)));
  return values;
}

async function addFileOnlyChecker(bytes: Buffer) {
  const book = await workbook(bytes);
  const sheet = book.getWorksheet("4 개선대책 실행")!;
  let checkerColumn = 0;
  let dataRow = 0;
  sheet.eachRow(row => {
    row.eachCell((cell, column) => { if (cell.text === "확인자") checkerColumn = column; });
    if (row.getCell(1).text === "1") dataRow = row.number;
  });
  expect(dataRow).toBeGreaterThan(0);
  // 값이 없는 칸은 받은 파일에서 빠진다. 사용자가 열을 더해 적은 것과 같게 만든다.
  if (!checkerColumn) {
    checkerColumn = sheet.columnCount + 1;
    sheet.eachRow(row => { if (row.getCell(1).text === "번호") row.getCell(checkerColumn).value = "확인자"; });
  }
  sheet.getCell(dataRow, checkerColumn).value = checker;
  return Buffer.from(await book.xlsx.writeBuffer());
}

async function earlierCycle(f: Ledger) {
  const id = await draftCycle(f, "QA 선행 일반 평가표");
  await f.post("assessments", { cycleId: id, fields: {
    process: "QA 이전 공정", task: "QA 선행 작업", hazard: "QA 앞서 평가한 위험", controlMeasure: "QA 안전 덮개",
  } });
  await f.finalize(id);
  return id;
}

async function bindingInput(f: Ledger, id: string, bytes: Buffer) {
  const { source, binding } = await sourcedAssessment(f, id, bytes);
  return { ...binding, columns: binding.columns.map(({ col, target }) => ({ col, target })),
    sourceFileId: (source.sourceFile as { id: string }).id, sheetDecisions: source.sheetDecisions };
}

it.each([
  { startType: "ad_hoc", fileType: "initial", previous: true, invalidReason: true },
  { startType: "initial", fileType: "ad_hoc", previous: false, invalidReason: false },
])("delta 17 §3 · $startType 빈 회차에 $fileType 표준 파일 업로드 → 연결 거절 → 원래 회차 보존", async data => {
  const f = await browser();
  const previousCycleId = data.previous ? await earlierCycle(f) : undefined;
  let id: string;
  if (previousCycleId) {
    await openGeneral(f, previousCycleId);
    await nav(f.p).getByRole("button", { name: /^고치기(?:\s|$)/u }).click();
    await disclosure(f.p, "회차 설정").click();
    await f.p.getByTestId("cycle-type").selectOption(data.startType);
    await field(f.p, "새 회차 이름").fill("QA 빈 회차");
    await button(f.p, "회차 만들기").click();
    await expect.poll(() => f.calls("cycles").at(-1)?.status).toBe(201);
    id = (f.calls("cycles").at(-1)!.reply.cycle as { id: string }).id;
    expect(f.calls("cycles").at(-1)?.body.previousCycleId).toBe(previousCycleId);
    // 회차를 만들면 시작 화면이 저절로 열린다. 아래에서 그 화면이 뜰 때까지 기다린다.
  } else {
    const { cycle } = await f.post("cycles", { assessmentType: data.startType, cycleLabel: "QA 빈 회차" });
    id = (cycle as { id: string }).id;
    await openGeneral(f, id);
  }
  const before = structuredClone(f.db.tables.cycles);
  if (!data.invalidReason) f.failOnce("bindings", "POST", 400);
  await button(f.p, /^쓰던 서식이 있어요/u).waitFor();
  await chooseUpload(f.p, await standardExcel(data.fileType));
  expect(await (await reviewUpload(f.p)).inputValue()).toBe(data.fileType);
  if (data.invalidReason) {
    await disclosure(f.p, /^참고 시트 \d+개는 평가표가 아니라 뺐어요$/u).click();
    await field(f.p, /제외 사유$/u).first().fill("");
  }
  await button(f.p, save).click();
  await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(400);
  expect(f.calls("bindings")[0].body.assessmentType).toBe(data.fileType);
  expect(f.calls(/^cycles\//u, "PATCH")).toEqual([]);
  if (data.invalidReason) expect(f.calls("bindings")[0].reply.message).toMatch(/제외.*사유/u);
  expect(f.db.tables.cycles).toEqual(before);
  expect(await f.rows(id)).toEqual([]);
  expect(f.db.tables.bindings).toEqual([]);
});

it.each([{ type: "unknown", carried: false }, { type: "initial", carried: true }])(
  "delta 17 §3 · $type 요청을 400으로 거절하고 회차·연결·평가 행을 보존한다", async ({ type, carried }) => {
    const f = fixture();
    const previousCycleId = carried ? await earlierCycle(f) : undefined;
    const { cycle } = await f.post("cycles", { assessmentType: "regular", cycleLabel: "QA 연결 금지", previousCycleId });
    const id = (cycle as { id: string }).id;
    if (carried) await f.post("carryover", { cycleId: id });
    const body = await bindingInput(f, id, await standardExcel());
    if (carried) expect(await f.rows(id)).not.toEqual([]);
    const before = structuredClone(f.db.tables);
    const result = await f.write("bindings", { ...body, assessmentType: type });
    expect(result).toMatchObject({ status: 400, body: { code: "BAD_INPUT",
      message: carried ? "평가 행이 있는 이월 회차는 최초 평가로 바꿀 수 없습니다." : "평가 종류를 확인해 주세요.",
    } });
    expect(f.db.tables).toEqual(before);
  },
);

it.each([true, false])("delta 16 §6 · 행 저장 성공=%s 때만 표지 종류·담당자·날짜를 원장에 쓰기", async succeeds => {
  const f = fixture();
  const id = await draftCycle(f, "QA 표지 쓰기 순서");
  const body = await bindingInput(f, id, await standardExcel("ad_hoc"));
  const before = structuredClone(f.db.tables.cycles);
  const update = f.db.store.updateCycle.bind(f.db.store);
  let rowsAtCoverWrite = -1;
  const coverWrite = vi.spyOn(f.db.store, "updateCycle").mockImplementation(async (...args) => {
    rowsAtCoverWrite = (await f.rows(id)).length;
    return update(...args);
  });
  if (!succeeds) vi.spyOn(f.db.store, "insertAssessments").mockRejectedValueOnce(Error("QA 위험 행 저장 실패"));
  const result = await f.write("bindings", { ...body, assessmentType: "ad_hoc" });
  if (!succeeds) {
    expect(result.status).toBe(500);
    expect(coverWrite).not.toHaveBeenCalled();
    expect(f.db.tables.cycles).toEqual(before);
    expect(await f.rows(id)).toEqual([]);
    return;
  }
  expect(result).toMatchObject({ status: 201, body: { saved: 1 } });
  expect(coverWrite).toHaveBeenCalledTimes(1);
  expect(rowsAtCoverWrite).toBe(1);
  expect(f.db.tables.cycles).toMatchObject([{ id, assessment_type: "ad_hoc", person_in_charge: coverFields.personInCharge,
    conducted_from: coverFields.conductedFrom, conducted_to: coverFields.conductedTo }]);
});

it("delta 16 §6 / delta 17 §4 · 행 저장 뒤 표지만 실패하면 점검 결과 화면 위에 안내", async () => {
  const f = await browser();
  const bytes = await standardExcel("ad_hoc");
  vi.spyOn(f.db.store, "updateCycle").mockRejectedValueOnce(Error("QA 표지만 쓰기 실패"));
  await start(f.p);
  await chooseUpload(f.p, bytes);
  await reviewUpload(f.p);
  await button(f.p, save).click();
  await expect.poll(() => f.calls("bindings").at(-1)).toMatchObject({ status: 201, reply: { saved: 1, coverFailed: true } });
  const results = title(f.p, "점검 결과");
  await results.waitFor();
  const alert = words(f.p, failure);
  await alert.waitFor();
  expect(await alert.evaluate(element => !element.closest("[hidden]"))).toBe(true);
  const heading = await results.elementHandle();
  expect(await alert.evaluate((element, heading) =>
    Boolean(heading && element.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING), heading)).toBe(true);
  expect(f.calls(/^cycles\//u, "PATCH")).toEqual([]);
  const [cycle] = f.db.tables.cycles;
  expect(cycle.person_in_charge).toBeNull();
  expect((await f.rows(cycle.id)).map(row => row.fields.hazard)).toEqual([hazard]);
});

it.each(["수정한 기본 서식", "그대로인 기본 서식", "수정한 다른 회사 서식"])(
  "delta 18 §4 · %s에서 같은 서식 다운로드 안내", async (kind) => {
    const f = await browser();
    const standard = kind !== "수정한 다른 회사 서식";
    const changed = kind !== "그대로인 기본 서식";
    let bytes: Buffer;
    if (standard) bytes = await addFileOnlyChecker(await standardExcel());
    else {
      const book = new Workbook();
      const sheet = book.addWorksheet("협력사 위험성평가");
      sheet.addRow(["공정", "작업", "위험요인", "감소대책", "담당", "기한"]);
      sheet.addRow(["QA 가공", "QA 이송", hazard, "QA 방호판", "QA 원래 담당", "2027-01-10"]);
      bytes = Buffer.from(await book.xlsx.writeBuffer());
    }
    await start(f.p);
    await chooseUpload(f.p, bytes);
    await reviewUpload(f.p);
    await button(f.p, save).click();
    await expect.poll(() => f.calls("bindings").at(-1)?.status).toBe(201);
    await title(f.p, "점검 결과").waitFor();
    const id = f.db.tables.cycles[0].id;
    const data = await f.get("assessments", id);
    expect(data.body.bindings).toMatchObject([standard ? { standard: true } : { sheet: "협력사 위험성평가" }]);
    if (!standard) expect((data.body.bindings as { standard?: boolean }[])[0].standard).not.toBe(true);
    if (changed) {
      const [row] = await f.rows(id);
      await nav(f.p).getByRole("button", { name: /^고치기(?:\s|$)/u }).click();
      const editor = f.p.getByTestId("risk-row-editor").filter({ hasText: hazard });
      await editor.locator("summary").click();
      if (standard) {
        const level = editor.getByLabel(/개선 전 위험성$/u);
        if (await level.evaluate(element => element instanceof HTMLSelectElement)) await level.selectOption("상");
        else await level.fill("상");
      }
      await editor.getByLabel(/담당자$/u).fill("QA 고친 담당");
      await editor.getByLabel(/개선 예정일$/u).fill("2027-02-01");
      await editor.getByRole("button", { name: /저장$/u }).click();
      await expect.poll(() => f.calls("assessments/" + row.id, "PATCH").at(-1)?.status).toBe(200);
      expect(await f.rows(id)).toMatchObject([{ fields: { owner: "QA 고친 담당", due: "2027-02-01" },
        ...(standard ? { scale: { riskLevel: "상" } } : {}) }]);
    }
    await nav(f.p).getByRole("button", { name: /^확정·내려받기(?:\s|$)/u }).click();
    const receive = button(f.p, "엑셀 받기");
    await expect.poll(() => receive.isEnabled()).toBe(true);
    expect(await field(f.p, /^엑셀 서식/u).inputValue()).toBe("source");
    const beside = receive.locator("xpath=ancestor::header[1]").getByText(notice);
    // delta_18 4항: 우리 기본 서식이면 바꾼 것이 없어도 안내를 보인다.
    expect(await beside.isVisible()).toBe(standard);
    if (standard && changed) {
      const original = await workbook(bytes);
      const same = await download(f.p, "엑셀 받기");
      expect(cover(same, "위험 수").text).toBe(cover(original, "위험 수").text);
      expect(columns(same).rows[0]).toMatchObject({ 담당: "QA 고친 담당" });
      expect(actionTexts(same)).toEqual(actionTexts(original));
    }
    await field(f.p, /^엑셀 서식/u).selectOption("standard");
    expect(await beside.isVisible()).toBe(false);
    if (standard && changed) {
      const rebuilt = await download(f.p, "엑셀 받기");
      expect(cover(rebuilt, "위험 수").text).toContain("상 1");
      expect(columns(rebuilt).rows[0]).toMatchObject({ 담당: "QA 고친 담당" });
      expect(actionTexts(rebuilt)).toContain("QA 고친 담당");
      expect(actionTexts(rebuilt)).not.toContain(checker);
    }
  },
);

it.each([{ width: 390, single: false }, { width: 1280, single: false }, { width: 1280, single: true }])(
  "delta 17 §6 · $width px 사업장 한 곳=$single 허용 조건 저장 전 전환·추가 차단", async ({ width, single }) => {
  const ledger = fixture();
  if (single) ledger.sites.pop();
  const f = await browser(ledger);
  const id = await draftCycle(f, "QA 엑셀로 만든 일반 초안");
  await restoreAssessment(f, id, await standardExcel());
  await f.p.setViewportSize({ width, height: 844 });
  await openGeneral(f, id);
  await nav(f.p).getByRole("button", { name: /^고치기(?:\s|$)/u }).click();
  const row = f.p.getByRole("row").filter({ hasText: hazard }).filter({ visible: true });
  const card = f.p.getByTestId("fix-cards").getByRole("listitem").filter({ hasText: hazard });
  const container = width === 390 ? card : row;
  await container.getByLabel(/허용 가능 여부/u).selectOption("conditional");
  const condition = container.getByLabel("허용 조건", { exact: true });
  await condition.fill("QA 가림판을 닫을 때만");
  const site = f.p.getByRole("combobox", { name: "지금 사업장" });
  const add = button(f.p, "사업장 추가");
  if (!single) await expect.poll(() => site.isDisabled()).toBe(true);
  await expect.poll(() => add.getAttribute("aria-disabled")).toBe("true");
  await add.focus();
  await f.p.keyboard.press("Enter");
  expect(await field(f.p, "사업장 이름").count()).toBe(0);
  expect(await condition.inputValue()).toBe("QA 가림판을 닫을 때만");
  if (!single) expect(await site.inputValue()).toBe(f.scope.siteId);
  expect(f.calls("workspaces")).toEqual([]);
  expect(f.sites).toHaveLength(single ? 1 : 2);
});
