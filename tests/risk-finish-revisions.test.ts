import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { beforeAll, afterAll, beforeEach, afterEach, expect, it } from "vitest";
import { SharingRecord } from "@/components/risk-finish/SharingForm";
import { date, issue, ledgerFixture } from "./acceptance/helpers/launch-ux-d2-ledger";
import { button, memberBundle, openCycle, today } from "./acceptance/helpers/launch-ux-d-page";

it("shows KST issue times and selects the newest revision of a named file", () => {
  const materials = ["00:10", "02:15"].map((time, i) => ({ id: String(i), fileName: "발행본", date: today, issuedAt: today + "T" + time + ":00Z" }));
  const html = renderToStaticMarkup(createElement(SharingRecord, { materials, today, busy: false, onSave: async () => true }));
  expect(html).toContain("09:10");
  expect(html).toContain("11:15");
  expect(html).toMatch(/<option value="1" selected/);
});

let browser: Browser;
let assets: Awaited<ReturnType<typeof memberBundle>>;
let page: Page;
beforeAll(async () => { assets = await memberBundle(); browser = await chromium.launch(); }, 90_000);
afterAll(async () => { await browser?.close(); });
beforeEach(async () => { page = await browser.newPage({ acceptDownloads: true }); page.setDefaultTimeout(4000); });
afterEach(async () => { await page?.close(); });

it("records each submitted walkthrough even after a lost response", async () => {
  const f = ledgerFixture();
  const scope = await f.seed();
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  const toggle = page.locator("summary").filter({ hasText: "근로자 참여 기록하기" });
  await toggle.click();
  expect(await page.locator("#part-save-hint").innerText()).not.toContain("닫았다가 다시 열어");
  await page.getByRole("textbox", { name: /^(참석\s*)?역할/ }).fill("운전원");
  await page.getByRole("spinbutton", { name: /^(참석\s*)?인원/ }).fill("3");
  const save = button(page, "참여 기록 추가");
  const path = "**/api/risk-v0/ledger/participation";
  let originalKey: unknown;
  await page.route(path, async route => {
    const body = route.request().postDataJSON();
    const response = await f.api("POST", "participation", body);
    expect(response.status).toBe(201);
    originalKey = body.requestId;
    await route.abort();
  }, { times: 1 });
  await save.click();
  await expect.poll(() => f.tables.participation.length).toBe(1);
  await save.click();
  await expect.poll(() => f.posts.filter(p => p.path === "participation").length).toBe(1);
  expect(originalKey).toBeUndefined();
  expect(f.posts[0].body).not.toHaveProperty("requestId");
  expect(f.tables.participation).toHaveLength(2);
}, 30_000);

it("opens a previous handout and card in a fresh tab using only issuance history", async () => {
  const f = ledgerFixture();
  const scope = await f.seed();
  const issued = await f.api("POST", "education-exports", { ...scope, course: "hire", educationDate: date });
  expect(issued.status).toBe(201);
  const handout = (issued.body.artifact as { id: string }).id;
  const { fileName } = issued.body.download as { fileName: string };
  const card = await issue(f, scope, "tbm");
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  await page.locator("summary").filter({ hasText: "교육 기록하기" }).click();
  expect(await page.getByLabel("기록에 쓸 자료").inputValue()).toBe(handout);
  const education = page.getByRole("heading", { name: "이 교안으로 교육했어요" }).locator("..");
  expect(await education.getByLabel("증빙 위치(한 줄에 하나)").inputValue()).toBe(fileName);
  await page.locator("summary").filter({ hasText: "작업 전 점검 기록" }).click();
  await page.getByLabel("작업일", { exact: true }).last().fill(date);
  expect(await page.getByLabel("사용한 카드").inputValue()).toBe(card);
  const choices = await page.getByLabel("공유한 작업과 위험").locator("option").allTextContents();
  expect(choices).toHaveLength(4);
  expect(choices.join(" ")).not.toContain(f.tables.assessments[0].hazard_text);
}, 30_000);

it("removes the previous workbook link and retains the last format and KST time", async () => {
  await openCycle(page, assets, { uploaded: true });
  await Promise.all([page.waitForEvent("download"), button(page, "엑셀 받기").click()]);
  await page.getByLabel("엑셀 서식").selectOption("standard");
  expect(await page.getByRole("link", { name: "엑셀 다시 받기" }).count()).toBe(0);
  expect(await page.getByText(/마지막으로 받은 파일.*같은 서식.*01:30/).isVisible()).toBe(true);
}, 30_000);

it("names evidence disclosures by record and exposes the confirmation prerequisite", async () => {
  await openCycle(page, assets);
  await page.locator("summary").filter({ hasText: "근로자 참여 기록하기" }).click();
  expect(await page.locator('summary[aria-label*="참여"][aria-label*="증빙 위치 바꾸기"]').count()).toBe(1);
  for (const label of ["회의 후 확정본 받기", "회의 결과 전파본 받기"]) {
    const id = await button(page, label).getAttribute("aria-describedby");
    expect(id).toBeTruthy();
    expect(await page.locator("#" + id).textContent()).toContain("확정");
  }
}, 30_000);

it("explains preserved formulas and the column linking each hazard to its row", async () => {
  await openCycle(page, assets, { uploaded: true });
  await page.getByText(/C6.*계산식이 들어 있는 칸이라 그대로 둬요/).waitFor();
  expect(await page.getByText(/J열.*위험요인.*번호/).count()).toBe(1);
}, 30_000);

it("downloads the review deck with an unsaved attendance draft", async () => {
  const writes = await openCycle(page, assets);
  await page.locator("summary").filter({ hasText: "근로자 참여 기록하기" }).click();
  const role = page.getByRole("textbox", { name: /^(참석\s*)?역할/ });
  await role.fill("운전원");
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 4000 }), button(page, "회의 전 검토안 PPT 받기").click()]);
  expect(await download.failure()).toBeNull();
  expect(writes("participation")).toHaveLength(0);
  expect(await role.inputValue()).toBe("운전원");
}, 30_000);

it("asks users to check the original legacy card and shows all current hazards", async () => {
  const f = ledgerFixture();
  const scope = await f.seed();
  await issue(f, scope, "tbm");
  f.tables.artifacts[0].template_version = null;
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  await page.locator("summary").filter({ hasText: "작업 전 점검 기록" }).click();
  await page.getByLabel("작업일", { exact: true }).last().fill(date);
  expect(await page.getByText(/원본 카드를 열어 실제로 함께 본 위험/).isVisible()).toBe(true);
  expect(await page.getByLabel("공유한 작업과 위험").locator("option").count()).toBe(f.tables.assessments.length + 1);
}, 30_000);

it.each([390, 1280])("안내서 61쪽 %i 화면은 일부 단계·교육 이력을 보존 완료로 표시하지 않는다", async width => {
  await page.setViewportSize({ width, height: 844 });
  const f = ledgerFixture();
  const scope = await f.seed();
  for (const row of f.tables.assessments) {
    expect((await f.api("PATCH", "assessments/" + row.id, { ...scope, scale: { riskLevel: "상" } })).status).toBe(200);
  }
  for (const stage of ["hazard_identification", "risk_determination"]) {
    expect((await f.api("POST", "participation", { ...scope, stage, heldAt: date, method: "site_walkthrough",
      participantCount: 2, participantRoles: "반장", workerRepRequested: false })).status).toBe(201);
  }
  expect((await f.api("POST", "sharing", { ...scope, timing: "after", method: "safety_education", course: "hire",
    instructorRole: "관리자", audience: "생산팀", audienceCount: 3, sharedAt: date, resultConfirmed: true })).status).toBe(201);
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  const text = await page.getByRole("region", { name: "기록 진행" }).innerText();
  for (const label of ["실시 시기·담당자", "참여 노동자·노동자대표", "개선대책 수립 내용·이행 결과"]) {
    expect(text).toContain(label + " · 확인 필요");
  }
  expect(text).toContain("유해·위험 요인 · 입력됨");
  expect(text).toContain("위험성 수준 결정 결과 · 입력됨");
  expect(text).not.toContain("교육");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}, 30_000);

it("안내서 27·58~60쪽 일정 저장과 네 항목 확인, 자료의 제외·넘침 경고 표시", async () => {
  const posts = await openCycle(page, assets);
  await page.locator("summary").filter({ hasText: "결과 공유 기록하기" }).click();
  const timing = page.getByRole("combobox", { name: "공유 시점" });
  await timing.selectOption("before");
  expect(await page.getByRole("checkbox", { name: /모두 공유했어요/ }).count()).toBe(0);
  const audience = page.getByRole("textbox", { name: "대상(직무·부서)" });
  await audience.fill("생산팀");
  await button(page, "공유 기록 저장").click();
  await expect.poll(() => posts("sharing")).toMatchObject([{ timing: "before", resultConfirmed: false, forNewOrChangedWorkers: false }]);
  await timing.selectOption("after");
  await audience.fill("생산팀");
  await button(page, "공유 기록 저장").click();
  expect(posts("sharing")).toHaveLength(1);
  await page.getByRole("checkbox", { name: /모두 공유했어요/ }).check();
  await page.getByRole("checkbox", { name: /새로 오거나/ }).check();
  await button(page, "공유 기록 저장").click();
  await expect.poll(() => posts("sharing")[1]).toMatchObject({ timing: "after", resultConfirmed: true, forNewOrChangedWorkers: true });
  await page.route("**/ledger/education-exports", route => route.fulfill({ json: {
    artifact: { id: "issue" }, download: { url: "http://127.0.0.1/file?name=sample.pptx", fileName: "sample.pptx", expiresInSeconds: 600 },
    omitted: ["접촉"], overflowEstimates: [{ slide: 2, field: "measures" }], warnings: [{ code: "E", message: "글자 확인" }]
  } }));
  await Promise.all([page.waitForEvent("download"), button(page, "교육 교안 PPT 받기").click()]);
  const alert = await page.getByRole("alert").filter({ hasText: "공유 전 확인" }).innerText();
  for (const part of ["제외", "접촉", "2쪽", "대책", "글자 확인"]) expect(alert).toContain(part);
}, 30_000);

it("안내서 59쪽 위험 한 건만 공유한 일지는 저장되고 전체 결과 확인은 남는다", async () => {
  const f = ledgerFixture();
  const scope = await f.seed(true);
  const issued = await f.api("POST", "tbm-exports", { ...scope, workDate: date });
  const id = f.tables.assessments[0].hazard_id!.slice(0, 8);
  expect(issued.body.picks).toMatchObject([{ omitted: [id] }]);
  expect(issued.body.omittedLabels).toEqual({ [id]: f.tables.assessments[0].hazard_text });
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  await page.locator("summary").filter({ hasText: "작업 전 점검 기록" }).click();
  await page.getByLabel("공유한 작업과 위험").selectOption({ index: 1 });
  await page.getByLabel("진행 역할").fill("반장");
  await page.getByLabel("도급인 참석 인원").fill("2");
  await page.getByLabel("수급인 참석 인원").fill("0");
  await page.getByLabel(/표시한 위험을 참석자에게 공유했어요/).check();
  await button(page, "일지 저장").click();
  await expect.poll(() => f.posts.find(p => p.path === "tbm-logs")?.body).toMatchObject({ resultConfirmed: false });
  await page.getByText(/작업 전 점검 기록 1건/).waitFor();
  expect(await page.getByRole("region", { name: "기록 진행" }).innerText()).toContain("실시 후 결과 공유 · 확인 필요");
}, 30_000);
