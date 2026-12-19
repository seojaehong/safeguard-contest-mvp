import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { beforeAll, afterAll, beforeEach, afterEach, expect, it } from "vitest";
import { SharingRecord } from "@/components/risk-finish/SharingForm";
import { PARTICIPATION_STAGES } from "@/lib/risk-v0/quality";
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

it("advances participation through the last stage and keeps only reusable inputs", async () => {
  const f = ledgerFixture();
  const scope = await f.seed();
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  await page.getByText("근로자 참여 기록하기", { exact: true }).click();
  const stage = page.getByRole("combobox", { name: "참여 단계", exact: true });
  await page.getByRole("combobox", { name: "방법", exact: true }).selectOption("other");
  await page.getByLabel("참여 방법 설명").fill("분임 토의");
  await page.getByLabel("참여한 날").fill(date);
  await page.getByLabel("참석 인원", { exact: true }).fill("3");
  await page.getByLabel("참석 역할").fill("작업자");
  await page.getByRole("combobox", { name: "근로자대표 참여", exact: true }).selectOption("true");
  await page.getByLabel("근로자대표 참여 요구").selectOption("true");
  await page.getByLabel("근로자대표와 협의한").fill("오전 전 공정");
  await page.getByLabel("순회 점검을 못 한 사정").fill("설비 정비");
  await page.getByLabel("근로자 참여 기록 증빙 위치 바꾸기").click();
  await page.getByLabel("참여 증빙 위치").fill("회의록");
  for (const [i, step] of PARTICIPATION_STAGES.entries()) {
    await button(page, "참여 기록 추가").click();
    await expect.poll(() => f.tables.participation.length).toBe(i + 1);
    await expect.poll(() => stage.inputValue()).toBe(PARTICIPATION_STAGES[i + 1]?.key ?? step.key);
    const post = f.posts.filter(p => p.path === "participation")[i].body;
    expect(post).toMatchObject({ stage: step.key, method: "other", methodDetail: "분임 토의", heldAt: date,
      participantCount: 3, participantRoles: "작업자", workerRepRequested: "true", workerRepParticipated: true,
      consultation: "오전 전 공정", note: i ? "" : "회의록", walkthroughExceptionReason: i ? "" : "설비 정비" });
  }
  // 마지막 단계는 그대로 남으므로 같은 입력을 다시 누르면 저장하지 않는다(이중 클릭)
  await button(page, "참여 기록 추가").click();
  await expect.poll(() => page.getByText("방금 저장한 기록이에요", { exact: false }).count()).toBe(1);
  expect(f.tables.participation.length).toBe(PARTICIPATION_STAGES.length);
  // 방법을 바꾸면 그 방법의 설명은 따라가지 않는다
  await page.getByRole("combobox", { name: "방법", exact: true }).selectOption("site_walkthrough");
  await page.getByRole("combobox", { name: "참여 단계", exact: true }).selectOption(PARTICIPATION_STAGES[0].key);
  await button(page, "참여 기록 추가").click();
  await expect.poll(() => f.tables.participation.length).toBe(PARTICIPATION_STAGES.length + 1);
  expect(f.posts.filter(p => p.path === "participation").at(-1)?.body).toMatchObject({ method: "site_walkthrough", methodDetail: "" });
}, 30_000);

it("advances schedule sharing to results and retains method, audience, date and count", async () => {
  const f = ledgerFixture();
  const scope = await f.seed();
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  await page.getByText("결과 공유 기록하기", { exact: true }).click();
  const form = page.locator("form").filter({ has: button(page, "공유 기록 저장") });
  const timing = form.getByLabel("공유 시점");
  await timing.selectOption("before");
  await form.getByLabel("공유한 방법").selectOption("document");
  await form.getByLabel("공유한 날").fill(date);
  await form.getByLabel("대상(직무·부서)").fill("하역반");
  await form.getByLabel("대상 인원").fill("5");
  await form.getByLabel("결과 공유 기록 증빙 위치 바꾸기").click();
  await form.locator("textarea").fill("일정표");
  await button(page, "공유 기록 저장").click();
  await expect.poll(() => timing.inputValue()).toBe("after");
  expect(await form.locator("textarea").inputValue()).toBe("");
  await button(page, "공유 기록 저장").click();
  await expect.poll(() => f.tables.sharing.length).toBe(2);
  expect(f.posts.filter(p => p.path === "sharing").map(p => p.body)).toMatchObject(
    ["before", "after"].map(timing => ({ timing, method: "document", sharedAt: date, audience: "하역반", audienceCount: 5 })));
  expect(await timing.inputValue()).toBe("after");
  // 같은 시점·같은 날 기록을 다시 누르면 저장하지 않는다(이중 클릭)
  await button(page, "공유 기록 저장").click();
  await expect.poll(() => form.getByText("방금 저장한 기록이에요", { exact: false }).count()).toBe(1);
  expect(f.tables.sharing.length).toBe(2);
}, 30_000);

it("confirms deletion inline at 390px and refreshes both record warnings", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = ledgerFixture();
  const scope = await f.seed();
  await f.api("POST", "participation", { ...scope, stage: "risk_determination", method: "site_walkthrough", heldAt: date, participantCount: 2 });
  await f.api("POST", "sharing", { ...scope, timing: "before", method: "posting", audience: "하역반", sharedAt: date });
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  for (const [name, warning] of [["근로자 참여", "근로자 참여 기록이 없어요"], ["결과 공유", "실시 전 공유(일정) 기록이 없어요"]]) {
    const panel = page.getByTestId("risk-records").locator("article").filter({ has: page.getByText(name + " 기록하기", { exact: true }) });
    await panel.getByText(name + " 기록하기", { exact: true }).click();
    const remove = panel.getByRole("button", { name: "지우기", exact: true });
    const finding = panel.getByText(warning + ".", { exact: true });
    expect(await finding.count()).toBe(0);
    await remove.click();
    await panel.getByText("이 기록을 지울까요? 되돌릴 수 없어요", { exact: true }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await panel.getByRole("button", { name: "취소" }).click();
    await remove.click();
    await panel.getByRole("button", { name: "지우기 확인" }).click();
    await finding.waitFor();
    expect(await remove.count()).toBe(0);
  }
}, 30_000);

it("clears result confirmation when switching to schedule sharing and after saving", async () => {
  const f = ledgerFixture();
  const scope = await f.seed();
  await openCycle(page, assets, { selectedCycleId: scope.cycleId, connectLedger: p => f.connect(p) });
  await page.locator("summary").filter({ hasText: "결과 공유 기록하기" }).click();
  const topics = page.getByRole("checkbox", { name: /유해·위험 요인, 위험성 수준, 개선대책, 이행 결과/ });
  const timing = page.getByRole("combobox", { name: "공유 시점", exact: true });
  await topics.check();
  await timing.selectOption("before");
  expect(await topics.count()).toBe(0);
  await timing.selectOption("after");
  expect(await topics.isChecked()).toBe(false);
  await page.getByLabel("대상(직무·부서)", { exact: true }).filter({ visible: true }).fill("하역반");
  await topics.check();
  await button(page, "공유 기록 저장").click();
  await expect.poll(() => f.posts.find(p => p.path === "sharing")?.body.resultConfirmed).toBe(true);
  await expect.poll(() => topics.isChecked()).toBe(false);
  expect(await page.locator("body").innerText()).not.toContain("[object Object]");
}, 30_000);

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
