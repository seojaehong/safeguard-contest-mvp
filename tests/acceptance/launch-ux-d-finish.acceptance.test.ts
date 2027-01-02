import { execFileSync } from "node:child_process";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { button, disclosure, label, member, memberBundle, openConfirmedMaterials, openCycle, scope, site, today } from "./helpers/launch-ux-d-page";

const excel = "엑셀 받기";
const confirm = "평가 확정하기";
const reasonLink = /^그래도 지금 확정할래요$/;
// 갱신 261214 — 노동부 안내서(2026.12.) 61쪽: 「법에서 남기라는 기록 3가지」는 법정 보존 항목(다섯)과 달라 표시만 고친다. 세는 대상(참여·공유·교육)과 개수 비교는 그대로.
const progress = (n: number) => new RegExp(`참여·공유·교육 기록\\s*3가지 중\\s*${n}가지 남김`);
const resources = [
  ["회의 전 검토안 PPT 받기", "회의 전 검토안 PPT", "meeting-exports", { kind: "pre" }],
  ["회의 후 확정본 받기", "회의 후 확정본 PPT", "meeting-exports", { kind: "final" }],
  ["회의 결과 전파본 받기", "회의 결과 전파본 PPT", "meeting-exports", { kind: "broadcast" }],
  ["교육 교안 PPT 받기", "교육 교안 PPT", "education-exports", {}],
  ["작업 전 점검(TBM) 자료 받기", "TBM 카드 PPT", "tbm-exports", {}],
] as const;
const forbidden = /사용 교안 파일 ID|ID\s*발급|회차 확정\(ID 발급\)|공종|증빙 위치 미기재|십시오|\b(?:pre|final|broadcast|participation|sharing|safety_education|risk_determination|site_walkthrough|other_explicit|periodic_meeting|posting)\b/i;
let browser: Browser;
let assets: Awaited<ReturnType<typeof memberBundle>>;
let page: Page;

async function receive(control: Locator) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 5000 }), control.click()]);
  expect(await download.failure()).toBeNull();
  return download.suggestedFilename();
}
async function receiveMaterial(name: string, legacy: string) {
  const group = await openConfirmedMaterials(page);
  const date = group.getByLabel(/^작업일$/, { exact: true }).filter({ visible: true });
  if (await date.count() === 1 && !(await date.inputValue())) await date.fill(today);
  return receive(button(group, name).or(button(group, legacy)));
}
// Associate each download with its visible record and badge without prescribing card markup.
async function rowContains(control: Locator, record: string, expected: string) {
  const otherButtons = resources.filter((_, i) => (i < 2 ? "근로자 참여" : i === 2 ? "결과 공유" : "교육") !== record).map(([name]) => name);
  return control.evaluate((el, { record, expected, otherButtons }) => {
    for (let row = el.parentElement; row; row = row.parentElement) {
      const text = row.innerText;
      if (otherButtons.some(other => text.includes(other))) return false;
      if (text.includes(record) && text.includes(expected)) return true;
    }
    return false;
  }, { record, expected, otherButtons });
}
async function showConfirm() {
  if (!(await page.getByLabel(/완료일/).isVisible())) await disclosure(page, /^평가 확정(?!하기)/).click();
}
async function insideViewport(control: Locator, width: number) {
  expect(await control.count()).toBe(1);
  const bounds = await control.boundingBox();
  expect(bounds).not.toBeNull();
  if (!bounds) throw new Error("Missing visible bounds");
  expect(bounds.width).toBeGreaterThan(0);
  expect(bounds.height).toBeGreaterThan(0);
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 0.5);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(844.5);
}
const water = "rgb(0, 106, 142)";
const waterHover = "rgb(0, 83, 111)";
const white = "rgb(255, 255, 255)";
const colors = (control: Locator) => control.evaluate(el => {
  const { backgroundColor, color } = getComputedStyle(el);
  return { fill: backgroundColor, text: color };
});
async function primaryOnly(open: boolean) {
  await page.mouse.move(0, 0);
  const action = button(page, excel);
  expect(await action.count()).toBe(1);
  const finish = page.locator("#risk-step-finish");
  const controls = finish.getByRole("button").or(finish.locator("summary:visible"));
  expect(await controls.and(action).count()).toBe(1);
  expect(await colors(action)).toEqual({ fill: water, text: white });
  const allowed = open ? action.or(button(page, confirm)) : action;
  expect(await controls.and(allowed).count()).toBe(open ? 2 : 1);
  for (const control of await controls.all()) {
    const { fill, text } = await colors(control);
    const label = await control.ariaSnapshot();
    if (fill === water || fill === waterHover) {
      expect(await control.and(allowed).count(), label).toBe(1);
      expect({ fill, text }, label).toEqual({ fill: water, text: white });
    } else {
      // Reject legacy blue and orange even on secondary controls.
      const [r, g, b, alpha = 1] = fill.match(/[\d.]+/g)?.map(Number) ?? [];
      const legacyBlue = b >= 155 && b - r >= 85 && b - g >= 45 && g > r;
      const orange = r > g && g > b && r - b >= 85;
      expect(alpha >= 0.85 && (legacyBlue || orange), label + " " + fill).toBe(false);
    }
  }
}
async function excelControl(uploaded: boolean) {
  const old = button(page, uploaded ? "같은 서식으로 내려받기" : "기본 서식으로 내려받기");
  if (await old.isVisible()) return old;
  if (uploaded) {
    const choice = page.getByRole("radio", { name: /같은 서식/ });
    const select = page.getByRole("combobox").filter({ has: page.getByRole("option", { name: /같은 서식/ }) });
    if (await choice.isVisible()) await choice.check();
    else if (await select.isVisible()) {
      const option = select.getByRole("option", { name: /같은 서식/ });
      await select.selectOption({ label: await option.innerText() });
    } else if (await button(page, /^같은 서식$/).isVisible()) await button(page, /^같은 서식$/).click();
  }
  return button(page, excel);
}

describe("회원 회차 마지막 화면", { timeout: 20_000 }, () => {
  beforeAll(async () => { assets = await memberBundle(); browser = await chromium.launch(); }, 60_000);
  afterAll(async () => { await browser?.close(); });
  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 1280, height: 844 }, timezoneId: "UTC", acceptDownloads: true });
    page.setDefaultTimeout(3500);
  });
  afterEach(async () => { await page?.context().close(); });

  it("D1 엑셀만 짙은 물빛 채움과 흰 글자, 확정 카드를 열면 확정 단추만 예외", async () => {
    await openCycle(page, assets);
    await primaryOnly(false);
    expect(await page.getByRole("heading", { name: "평가표가 준비됐어요" }).count()).toBe(1);
    const text = await page.locator("body").innerText();
    expect(text).toContain(site);
    expect(text).toContain(label);
    expect(await page.getByLabel(/완료일/).isVisible()).toBe(false);
    await showConfirm();
    await primaryOnly(true);
    const action = button(page, excel);
    await action.hover();
    expect(await action.evaluate(el => el.matches(":hover"))).toBe(true);
    await expect.poll(() => colors(action)).toEqual({ fill: waterHover, text: white });
  });

  const inbox = () => page.locator("summary:visible").filter({ hasText: "받은 위험" });
  const title = async () => (await inbox().innerText()).replace(/\s+/gu, " ").trim();
  const step = (name: RegExp) => page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name });

  it.each([undefined, 0, 7])("받은 위험 · 회차 응답의 대기 수가 %s일 때 펼쳐야 제보와 링크를 조회한다", async waitingReports => {
    const reads: string[] = [];
    const reports = ["received", "still_dangerous", "dismissed"].map((status, i) => ({
      id: String(i), status, taskLabel: "하역", description: "발판 " + i, anonymous: true, createdAt: "2026-12-12T09:00:00Z",
    }));
    await openCycle(page, assets, { waitingReports, connectLedger: async p => {
      await p.route(/\/ledger\/(worker-reports|report-links)(?:\?|$)/u, route => {
        const req = route.request();
        const path = new URL(req.url()).pathname.split("/").pop();
        reads.push(req.method() + " " + path);
        return route.fulfill({ json: path === "worker-reports" ? { reports } : {
          links: [{ id: "link", expires_at: "2027-01-10T09:00:00Z" }],
        } });
      });
    } });
    const summary = inbox();
    expect(await summary.evaluate(el => el.parentElement?.hasAttribute("open"))).toBe(false);
    await expect.poll(title).toBe(`받은 위험 ${waitingReports === undefined ? "" : waitingReports + " "}· 근로자 참여 링크`);
    expect(reads).toEqual([]);
    await summary.click();
    await button(page, "링크 폐기").waitFor();
    expect(await page.getByText("링크는 90일 동안 쓸 수 있고").isVisible()).toBe(true);
    expect(await page.getByText("발판 1", { exact: true }).isVisible()).toBe(true);
    expect(await title()).toBe("받은 위험 2 · 근로자 참여 링크");
    expect(reads.sort()).toEqual(["GET report-links", "GET worker-reports"]);
  });

  it("받은 위험 · 처음 진입, 같은 회차 재진입, 다른 회차 진입마다 접힌 수만 새로 읽는다", async () => {
    const other = { id: "other", cycle_label: "여름 정기평가", assessment_type: "initial", status: "draft" };
    const cycles = [{ ...other, id: scope.cycleId, cycle_label: label }, other];
    const reads: string[] = [];
    let waitingReports = 8;
    await openCycle(page, assets, { connectLedger: async p => {
      await p.route(/\/ledger\/(cycles|worker-reports|report-links)(?:\?|$)/u, route => {
        const req = route.request();
        const path = new URL(req.url()).pathname.split("/").pop();
        reads.push(req.method() + " " + path);
        if (path !== "cycles") return route.abort();
        // The site picker saw an older count before the finish screen opened.
        return route.fulfill({ json: { cycles, waitingReports: reads.length === 1 ? 99 : waitingReports } });
      });
      await p.route(/\/ledger\/assessments\?/u, route => {
        if (new URL(route.request().url()).searchParams.get("cycleId") !== other.id) return route.fallback();
        return route.fulfill({ json: { cycle: other, bindings: [], scales: [], assessments: [
          { id: "summer", fields: { process: "하역", hazard: "낙하" }, scale: { riskLevel: "낮음" }, cells: {} },
        ] } });
      });
    } });
    await expect.poll(title).toBe("받은 위험 8 · 근로자 참여 링크");
    expect(reads).toEqual(["GET cycles", "GET cycles"]);
    await step(/^고치기/).click();
    waitingReports = 0;
    await step(/^확정·내려받기/).click();
    await expect.poll(title).toBe("받은 위험 0 · 근로자 참여 링크");
    expect(reads).toEqual(Array(3).fill("GET cycles"));
    await step(/^시작하기/).click();
    await page.getByRole("combobox", { name: "회차", exact: true }).selectOption(other.id);
    waitingReports = 5;
    await step(/^확정·내려받기/).click();
    await expect.poll(title).toBe("받은 위험 5 · 근로자 참여 링크");
    expect(await page.locator("body").innerText()).toContain(other.cycle_label);
    expect(reads).toEqual(Array(4).fill("GET cycles"));
    expect(await inbox().evaluate(el => el.parentElement?.hasAttribute("open"))).toBe(false);
  });

  it.each([200, 503])("받은 위험 · 재진입 때 대기 수를 읽지 못하면 이전 숫자를 숨기고 엑셀 받기는 유지한다 (HTTP %i)", async status => {
    const lists: string[] = [];
    await openCycle(page, assets, { waitingReports: 6, connectLedger: async p => {
      await p.route(/\/ledger\/(worker-reports|report-links)(?:\?|$)/u, route => {
        lists.push(new URL(route.request().url()).pathname);
        return route.abort();
      });
    } });
    await expect.poll(title).toBe("받은 위험 6 · 근로자 참여 링크");
    await step(/^고치기/).click();
    const cycles = /\/ledger\/cycles\?/u;
    await page.route(cycles, route => route.fulfill({ status, json: status === 200
      ? { cycles: [{ id: scope.cycleId, cycle_label: label, assessment_type: "initial", status: "draft" }] }
      : { message: "조회 실패" } }));
    const response = page.waitForResponse(cycles);
    await step(/^확정·내려받기/).click();
    const res = await response;
    expect(res.request().method()).toBe("GET");
    expect(res.status()).toBe(status);
    expect(await res.json()).not.toHaveProperty("waitingReports");
    expect(await receive(button(page, excel))).toMatch(/\.xlsx$/u);
    expect(lists).toEqual([]);
    await expect.poll(title).toBe("받은 위험 · 근로자 참여 링크");
  });

  it("D2 화면 전체에 남은 수는 정할 것 2행 형식", async () => {
    await openCycle(page, assets, { required: 2 });
    const text = await page.locator("body").innerText();
    expect.soft(text).not.toMatch(/꼭\s*고칠\s*칸|\d+\s*곳|고칠\s*것\s*\d+/);
    expect(text).toMatch(/정할 것\s*2행/);
  });
  it("D3 기록·교육·확정에서 내부 용어가 보이지 않는다", async () => {
    await openCycle(page, assets, { participation: 1, educated: 1, required: 2 });
    const check = async () => expect.soft(await page.locator("body").innerText()).not.toMatch(forbidden);
    await check();
    for (const name of [/^근로자 참여/, /^결과 공유/, /^교육(?:\s|$)/, /^평가 확정(?!하기)/]) {
      const toggle = disclosure(page, name);
      if (await toggle.count() === 1 && await toggle.isVisible()) { await toggle.click(); await check(); }
    }
  });
  it("D3 확정 성공 안내에도 내부 용어가 보이지 않는다", async () => {
    const posts = await openCycle(page, assets);
    await showConfirm();
    await page.getByLabel(/완료일/).fill(today);
    await page.getByRole("textbox", { name: /확정자|확정한 사람/ }).fill(member);
    const submit = button(page, confirm).or(button(page, "회차 확정(ID 발급)"));
    await submit.click();
    await expect.poll(() => posts("confirm").length).toBe(1);
    await submit.waitFor({ state: "hidden" });
    expect(await page.locator("body").innerText()).not.toMatch(forbidden);
  });

  it.each([390, 1280])("D4 %ipx 기록을 열지 않아도 자료 다섯 개가 보인다", async width => {
    await page.setViewportSize({ width, height: 844 });
    await openCycle(page, assets);
    for (const [name] of resources) expect.soft(await button(page, name).isVisible(), name).toBe(true);
    for (const [index, [name]] of resources.entries()) {
      const record = ["근로자 참여", "근로자 참여", "결과 공유", "교육", "교육"][index];
      expect(await rowContains(button(page, name), record, "안 함"), name).toBe(true);
    }
    expect(await button(page, resources[1][0]).isDisabled()).toBe(true);
    expect(await page.getByText("평가를 확정하면 받을 수 있어요", { exact: true }).isVisible()).toBe(true);
  });

  it.each([
    [0, 0, 0, 0], [2, 0, 0, 1], [0, 2, 0, 1], [0, 0, 2, 1], [1, 0, 1, 2], [2, 2, 2, 3],
  ])("D5 참여 %i·공유 %i·교육 %i개일 때 완료 종류 %i개", async (participation, shared, educated, n) => {
    await openCycle(page, assets, { participation, shared, educated });
    expect(await page.locator("body").innerText()).toMatch(progress(n));
    expect(await page.getByText("기록 남김", { exact: true }).count()).toBe(n);
    expect(await page.getByText("안 함", { exact: true }).count()).toBe(3 - n);
    for (const [index, record, count] of [[0, "근로자 참여", participation], [2, "결과 공유", shared], [3, "교육", educated]] as const) {
      expect(await rowContains(button(page, resources[index][0]), record, count ? "기록 남김" : "안 함")).toBe(true);
    }
  });
  it("D5 자료만 받으면 자료 받음, 완료 기록 수는 그대로", async () => {
    await openCycle(page, assets);
    await receive(button(page, resources[0][0]));
    expect(await page.locator("body").innerText()).toMatch(progress(0));
    expect(await page.getByText("자료 받음", { exact: true }).count()).toBe(1);
  });

  it("D5 참여 자료 파일명이 기본 증빙이며 기록을 저장하면 해당 줄만 완료된다", async () => {
    const posts = await openCycle(page, assets);
    const file = await receive(button(page, resources[0][0]));
    await disclosure(page, /^근로자 참여/).click();
    const evidence = page.getByRole("textbox", { name: /증빙/ });
    expect(await evidence.isVisible()).toBe(false);
    await disclosure(page, /^증빙 위치 바꾸기$/).click();
    expect(await evidence.inputValue()).toBe(file);
    await page.getByRole("textbox", { name: /역할/ }).fill("운전원");
    await page.getByRole("spinbutton", { name: /인원/ }).fill("2");
    const date = page.getByLabel(/^(일자|참여일|참여한 날)$/);
    if (await date.isVisible()) await date.fill(today);
    await button(page, /참여.*(추가|저장)|^(기록 남기기|저장)$/).click();
    await expect.poll(() => posts("participation")).toMatchObject([{ ...scope, note: file, participantRoles: "운전원", participantCount: 2 }]);
    await expect.poll(() => page.locator("body").innerText()).toMatch(progress(1));
    expect(await rowContains(button(page, resources[0][0]), "근로자 참여", "기록 남김")).toBe(true);
  });

  it.each(["block", "reason"] as const)("D6 %s 정책에서 고치러 가기로 실제 고치기 단계 진입", async policy => {
    const posts = await openCycle(page, assets, { required: 2, policy });
    await showConfirm();
    expect(await disclosure(page, reasonLink).count()).toBe(policy === "block" ? 0 : 1);
    expect(await page.getByRole("textbox", { name: /남은 이유/ }).isVisible()).toBe(false);
    const submit = button(page, confirm);
    if (policy === "block" && await submit.isVisible()) expect(await submit.isDisabled()).toBe(true);
    await button(page, "고치러 가기").click();
    await page.getByRole("heading", { name: "고치기", exact: true }).waitFor();
    expect(posts("confirm")).toEqual([]);
  });
  it.each([0, 2])("D6 남은 %i행의 KST 완료일·로그인 이름·confirm 본문", async required => {
    const posts = await openCycle(page, assets, { required });
    await showConfirm();
    expect(await page.getByLabel(/완료일/).inputValue()).toBe(today);
    expect(await page.getByRole("textbox", { name: /확정자|확정한 사람/ }).inputValue()).toBe(member);
    const reason = "담당 지정은 다음 회의에서 합니다.";
    if (required) {
      await disclosure(page, reasonLink).click();
      expect(await button(page, confirm).isDisabled()).toBe(true);
      await page.getByRole("textbox", { name: "정할 것 2행이 남은 이유" }).fill(reason);
    }
    await button(page, confirm).click();
    await expect.poll(() => posts("confirm")).toEqual([{ ...scope, measuresCompletedOn: today, confirmedByName: member,
      ...(required ? { overrideReason: reason } : {}) }]);
  });

  it.each([false, true])("D7 원본 서식 유무(%s)에 맞는 엑셀·다시 받기·설문·충돌과 원본 위치", async uploaded => {
    const posts = await openCycle(page, assets, { uploaded });
    const path = uploaded ? "exports" : "standard-exports";
    const survey = button(page, "건너뛰기");
    expect(await survey.isVisible()).toBe(false);
    if (uploaded) {
      await page.getByText(/C6.*계산식이 들어 있는 칸이라 그대로 둬요/).waitFor();
      for (const text of [/회의록.*B7/, /전파대장.*D9/]) expect(await page.locator("body").innerText()).toMatch(text);
      expect(posts(path)).toEqual([]);
    }
    const filename = await receive(await excelControl(uploaded));
    expect(filename).toBe(uploaded ? "SafeClaw 원본.xlsx" : "SafeClaw 기본.xlsx");
    expect(await receive(page.getByRole("link", { name: "엑셀 다시 받기" }))).toBe(filename);
    expect(posts(path)).toHaveLength(1);
    expect(posts(path)[0]).toMatchObject(scope);
    await survey.click();
    expect(await survey.isVisible()).toBe(false);
  });

  it("D7 입력한 완료일·확정자를 기존 confirm 본문 그대로 전송", async () => {
    const posts = await openCycle(page, assets);
    await showConfirm();
    await page.getByLabel(/완료일/).fill("2026-12-10");
    await page.getByRole("textbox", { name: /확정자|확정한 사람/ }).fill("합성 확인자");
    await button(page, confirm).or(button(page, "회차 확정(ID 발급)")).click();
    await expect.poll(() => posts("confirm")).toEqual([{ ...scope, measuresCompletedOn: "2026-12-10", confirmedByName: "합성 확인자" }]);
  });

  it("D7 원본 충돌을 대조하는 동안 먼저 눌러도 파일을 발급하지 않는다", async () => {
    let release!: () => void;
    const previewGate = new Promise<void>(resolve => { release = resolve; });
    const premature: string[] = [];
    try {
      const posts = await openCycle(page, assets, { uploaded: true, previewGate });
      const conflict = page.getByText(/C6.*계산식이 들어 있는 칸이라 그대로 둬요/);
      await page.route("**/api/risk-v0/ledger/exports", async route => {
        if (!await conflict.isVisible()) premature.push(route.request().method());
        await route.fallback();
      });
      const control = await excelControl(true);
      if (await control.isEnabled()) await control.click();
      expect(posts("exports")).toEqual([]);
      release();
      await conflict.waitFor();
      expect(premature).toEqual([]);
    } finally {
      release();
    }
  });

  it.each(resources)("D7 %s 실제 파일과 내보내기 요청", async (name, legacy, path, extra) => {
    const posts = await openCycle(page, assets, { confirmed: true });
    const file = await receiveMaterial(name, legacy);
    expect(file).toMatch(/\.pptx$/);
    expect(posts(path)).toEqual([{ ...scope, siteName: site, ...extra,
      ...(path === "tbm-exports" ? { workDate: today } : {}),
      ...(path === "education-exports" ? { educationDate: today, course: expect.stringMatching(/^(regular|hire|change)$/) } : {}) }]);
    expect(await button(page, "건너뛰기").isVisible()).toBe(false);
  });

  it("D7 참석 역할과 인원이 participation 본문에 보존된다", async () => {
    const posts = await openCycle(page, assets);
    const role = page.getByRole("textbox", { name: /^(참석\s*)?역할/ });
    if (!await role.isVisible()) await disclosure(page, /^근로자 참여/).click();
    await role.fill("현장 반장");
    const count = page.getByRole("spinbutton", { name: /^(참석\s*)?인원/ });
    // Legacy participation and sharing forms both use the accessible name '인원'.
    await count.first().fill("4");
    const date = page.getByLabel(/^(일자|참여일|참여한 날)$/);
    if (await date.isVisible()) await date.fill(today);
    await button(page, /참여.*(추가|저장)|^(기록 남기기|저장)$/).click();
    await expect.poll(() => posts("participation")).toMatchObject([{ ...scope, participantCount: 4, participantRoles: "현장 반장",
      stage: expect.any(String), method: expect.any(String), heldAt: today }]);
  });

  it.each([false, true])("D7 결과 공유·교육(%s) 저장은 sharing 본문에 구분된다", async education => {
    const posts = await openCycle(page, assets, { confirmed: true });
    const [name, legacy] = resources[education ? 3 : 2];
    await receiveMaterial(name, legacy);
    const method = page.getByRole("combobox", { name: /^공유 방법$|^공유한 방법$/ });
    if (!education && await method.isVisible()) await method.selectOption({ label: "사업장 게시" });
    if (education && await method.getByRole("option", { name: "안전보건교육", exact: true }).count()) {
      await method.selectOption({ label: "안전보건교육" });
    }
    await page.getByLabel(education ? /^(교육일|교육한 날)$/ : /^(공유일|공유한 날)$/).fill(today);
    await page.getByRole("textbox", { name: /^(교육\s*)?대상/ }).fill("정리 작업자");
    if (education) {
      const course = page.getByRole("combobox", { name: /^실시한 교육 종류$/ });
      if (await course.isVisible()) await course.selectOption("hire");
      const instructor = page.getByRole("textbox", { name: /교육자 역할/ });
      if (await instructor.isVisible()) await instructor.fill("반장");
      const n = page.getByRole("spinbutton", { name: /^(대상\s*)?인원$/ }).last();
      if (await n.isVisible()) await n.fill("3");
    }
    await button(page, education ? /교육.*(추가|저장)|^(기록 남기기|저장)$/ : /공유.*(추가|저장)|^(기록 남기기|저장)$/).click();
    await expect.poll(() => posts("sharing")).toMatchObject([{ ...scope, sharedAt: today, audience: "정리 작업자",
      method: education ? "safety_education" : "posting", evidenceRefs: expect.any(Array),
      ...(education ? { course: expect.stringMatching(/\S/), instructorRole: expect.stringMatching(/\S/), audienceCount: expect.any(Number) } : {}) }]);
  });

  it("D7 작업 전 점검 기록에서 일지 저장", async () => {
    const posts = await openCycle(page, assets);
    const journal = disclosure(page, /작업 전 (안전회의 일지|점검 기록)/);
    if (!await journal.isVisible()) await disclosure(page, /^교육(?:\s|$)/).click();
    await journal.click();
    await page.getByRole("combobox", { name: "공유한 작업과 위험" }).selectOption({ label: "정리 — 선반 낙하" });
    await page.getByRole("textbox", { name: "진행 역할" }).fill("현장 반장");
    await page.getByRole("spinbutton", { name: "도급인 참석 인원" }).fill("2");
    await page.getByRole("spinbutton", { name: "수급인 참석 인원" }).fill("1");
    await page.getByRole("checkbox", { name: /표시한 위험/ }).check();
    await button(page, "일지 저장").click();
    await expect.poll(() => posts("tbm-logs")).toMatchObject([{ ...scope, workDate: today, assessmentId: "row0",
      facilitator: "현장 반장", principalCount: 2, contractorCount: 1, confirmed: true }]);
  });

  it.each([390, 1280])("D8 %i×844 실제 화면 가로 넘침", async width => {
    await page.setViewportSize({ width, height: 844 });
    await openCycle(page, assets, { uploaded: true });
    const size = await page.evaluate(() => [innerWidth, innerHeight, document.documentElement.scrollWidth]);
    expect(size).toEqual([width, 844, width]);
  });
  it("D8 휴대폰 첫 화면에 엑셀·진행 표시, 접힌 첫 장 미리보기", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCycle(page, assets, { uploaded: true });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await insideViewport(button(page, excel), 390);
    await insideViewport(page.getByText(progress(0)), 390);
    const preview = disclosure(page, /첫 장 미리보기.*크게 보기/);
    expect(await preview.isVisible()).toBe(true);
    await preview.click();
    expect(await page.getByText("선반 낙하", { exact: true }).filter({ visible: true }).count()).toBeGreaterThan(0);
  });
});

// 갱신 261212 — D-2(기록 이어 쓰기)는 서버 API·스냅숏 변경을 허용한다(명세 「순서」). DB·엑셀 생성기만 고정.
// 갱신 261217 — 재홍님 허가로 writeback.ts 한 곳(맞는 점검 열이 없으면 기존 √ 를 지우지 않고 충돌로 알림)만 바꿨다.
// 그 파일은 기준 커밋 대신 바꾼 뒤의 내용(git blob 해시)으로 다시 고정한다. 나머지는 종전대로 기준 커밋과 같아야 한다.
// 갱신 261219 — 재홍님 허가로 처리위탁 동의 기록 표(026, 약관 제7조③) 한 파일만 더했다. 그 파일도 내용 해시로 고정한다.
// 갱신 261221 — 재홍님 허가로 새 회원의 첫 회사·사업장 만들기 정책(028) 한 파일을 더했다. 내용 해시로 고정한다.
// The standard workbook layout is authorized by the XLSX spec. The other guards still apply.
it("D9 기준 커밋 대비 보호 대상 DB·원본 서식 되쓰기 유지 (7번 029·030·031은 해시 고정)", () => {
  const allowed = "supabase/migrations/026_processing_agreements.sql";
  const memberPolicies = "supabase/migrations/028_member_workspace_policies.sql";
  const workerReports = "supabase/migrations/029_worker_hazard_reports.sql";
  const workerConfirmation = "supabase/tests/local/029_worker_confirmation.sql";
  const workerSessions = "supabase/migrations/030_worker_report_sessions_anonymous_kinds.sql";
  const workerChanges = "supabase/tests/local/030_worker_report_changes.sql";
  const workerRetention = "supabase/migrations/031_worker_report_retention.sql";
  const workerRetentionTest = "supabase/tests/local/031_worker_report_retention.sql";
  const paths = [
    "supabase", "lib/xlsx-builder.ts",
    `:(exclude)${allowed}`, `:(exclude)${memberPolicies}`, `:(exclude)${workerReports}`, `:(exclude)${workerConfirmation}`,
    `:(exclude)${workerSessions}`, `:(exclude)${workerChanges}`,
    `:(exclude)${workerRetention}`, `:(exclude)${workerRetentionTest}`,
  ];
  const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const base = "ee5c56f096b4459bff64c396642618973e2e6366";
  expect(git(["diff", "--name-only", base, "--", ...paths])).toBe("");
  expect(git(["ls-files", "--others", "--exclude-standard", "--", ...paths])).toBe("");
  expect(git(["hash-object", "lib/risk-v0/writeback.ts"])).toBe("b25bc3ab6ca6839473c57512d4d491e16b130125");
  expect(git(["hash-object", allowed])).toBe("1924aee0926e11a96f8fcfdb1619c47e0234cd27");
  expect(git(["hash-object", memberPolicies])).toBe("179167ad5881431b9ee65c68fb1d3d60365a0035");
  expect(git(["hash-object", workerReports])).toBe("69188232c8a7682bae6c2534f27662e1fc4625f3");
  expect(git(["hash-object", workerConfirmation])).toBe("f025d99c173546ac5cf9f2fed3865c7d03c68005");
  expect(git(["hash-object", workerSessions])).toBe("7ea5830ef76bfc3ab25d13a0ccc0f6f693af7b10");
  expect(git(["hash-object", workerChanges])).toBe("3e7e47af8903e946cb4f130176d8813fa7493a4a");
  expect(git(["hash-object", workerRetention])).toBe("3daf873a5339de5a48f3306aa47caeb7c6d55107");
  expect(git(["hash-object", workerRetentionTest])).toBe("b0bc5efecc854d3dbaa8dfa0b1807e7bf0d86fde");
});
