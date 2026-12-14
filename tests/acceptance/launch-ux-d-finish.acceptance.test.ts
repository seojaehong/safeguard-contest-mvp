import { execFileSync } from "node:child_process";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { button, disclosure, label, member, memberBundle, openCycle, scope, site, today } from "./helpers/launch-ux-d-page";

const excel = "엑셀 받기";
const confirm = "평가 확정하기";
const reasonLink = /^그래도 지금 확정할래요$/;
// 갱신 261214 — 안내서 61쪽. 실시 시기·담당자는 비어 있고, 두 행 모두 위험이 있으며 허용 가능이면 별도 조치가 필요 없다.
function progress({ required = 0, allStages = false } = {}) { // 갱신 261214 — 61쪽
  const recorded = [false, allStages, true, !required, !required]; // 갱신 261214 — 61쪽
  const n = recorded.filter(Boolean).length; // 갱신 261214 — 61쪽
  return page.getByRole("region", { name: "기록 진행" }).getByText(`보존할 평가 기록 · ${n}개 항목 입력 확인`, { exact: true }); // 갱신 261214 — 61쪽
} // 갱신 261214 — 61쪽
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
  const date = page.getByLabel(/^작업일$/, { exact: true }).filter({ visible: true });
  if (await date.count() === 1 && !(await date.inputValue())) await date.fill(today);
  return receive(button(page, name).or(button(page, legacy)));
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
async function blueButtons() {
  const result: Locator[] = [];
  for (const b of await page.getByRole("button").all()) {
    const blue = await b.evaluate(el => {
      const color = getComputedStyle(el).backgroundColor.match(/[\d.]+/g)?.map(Number);
      if (!color || (color[3] ?? 1) < 0.85) return false;
      const [r, g, b] = color;
      // Saturated blue fill, including adjacent shades of #3182f6.
      return b >= 155 && b - r >= 85 && b - g >= 45 && g > r;
    });
    if (blue) result.push(b);
  }
  return result;
}
async function primaryOnly(open: boolean) {
  const primary = await blueButtons();
  const action = button(page, excel);
  expect(await action.count()).toBe(1);
  expect(await Promise.all(primary.map(b => b.and(action).count()))).toContain(1);
  for (const b of primary) {
    const allowed = open ? action.or(button(page, confirm)) : action;
    expect(await b.and(allowed).count(), await b.ariaSnapshot()).toBe(1);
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

// 갱신 261214 — 안내서 58~61쪽. Windows에서 자료 수신과 공유 저장 시험이 20초를 넘겨 실행 한도만 늘린다.
describe("회원 회차 마지막 화면", { timeout: 60_000 }, () => { // 갱신 261214 — 58~61쪽
  beforeAll(async () => { assets = await memberBundle(); browser = await chromium.launch(); }, 60_000);
  // 갱신 261214 — 안내서 61쪽 화면 시험 뒤 Windows Chromium 종료가 10초를 넘긴 사례가 있어 종료 한도만 늘린다.
  afterAll(async () => { await browser?.close(); }, 30_000); // 갱신 261214 — 61쪽
  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 1280, height: 844 }, timezoneId: "UTC", acceptDownloads: true });
    // 갱신 261214 — 안내서 59·61쪽. 화면 이동과 일지 확인란의 스크롤 안정화가 3.5초, 새 페이지 준비가 10초를 넘겼다.
    page.setDefaultTimeout(12_000); // 갱신 261214 — 59·61쪽
  }, 30_000); // 갱신 261214 — 59·61쪽
  afterEach(async () => { await page?.context().close(); });

  it("D1 엑셀만 파랑 채움, 확정 카드를 열면 확정 동작만 예외", async () => {
    await openCycle(page, assets);
    await primaryOnly(false);
    expect(await page.getByRole("heading", { name: "평가표가 준비됐어요" }).count()).toBe(1);
    const text = await page.locator("body").innerText();
    expect(text).toContain(site);
    expect(text).toContain(label);
    expect(await page.getByLabel(/완료일/).isVisible()).toBe(false);
    await showConfirm();
    await primaryOnly(true);
  });

  it("D2 화면 전체에 남은 수는 정할 것 2행 형식", async () => {
    await openCycle(page, assets, { required: 2 });
    // 갱신 261214 — 안내서 61쪽. 수준과 대책이 미정인 두 행에서는 위험 요인만 입력됐다.
    expect(await progress({ required: 2 }).isVisible()).toBe(true); // 갱신 261214 — 61쪽
    const text = await page.locator("body").innerText();
    expect.soft(text).not.toMatch(/꼭\s*고칠\s*칸|\d+\s*곳|고칠\s*것\s*\d+/);
    expect(text).toMatch(/정할 것\s*2행/);
  });
  it("D3 기록·교육·확정에서 내부 용어가 보이지 않는다", async () => {
    await openCycle(page, assets, { participation: 1, educated: 1, required: 2 });
    const check = async () => expect.soft(await page.locator("body").innerText()).not.toMatch(forbidden);
    await check();
    // 갱신 261214 — 안내서 27·58~61쪽. 일정·결과 통합 폼을 포함해 네 항목을 반드시 열어 검사한다.
    for (const name of [/^근로자 참여 기록하기$/, /^일정·결과 공유 기록하기$/, /^교육 기록하기$/, /^평가 확정(?!하기)/]) { // 갱신 261214 — 27·58~61쪽
      await disclosure(page, name).click(); // 갱신 261214 — 27·58~61쪽
      await check(); // 갱신 261214 — 27·58~61쪽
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

  // 갱신 261214 — 안내서 17·28~29·58~61쪽. 세 자료 줄의 배지와 다섯 보존 항목 수를 별도로 검사한다.
  const none = "안 함", partial = "기록 확인 필요", done = "기록 남김"; // 갱신 261214 — 17·28~29·58~61쪽
  it.each([
    { title: "빈 기록", opt: { participation: 0 }, badges: [none, none, none] }, // 갱신 261214 — 17·28~29·58~61쪽
    { title: "참여 2건", opt: { participation: 2 }, badges: [partial, none, none] }, // 갱신 261214 — 17·28~29·58~61쪽
    { title: "공유 2건", opt: { shared: 2 }, badges: [none, done, none] }, // 갱신 261214 — 17·28~29·58~61쪽
    { title: "교육 2건", opt: { educated: 2 }, badges: [none, done, done] }, // 갱신 261214 — 17·28~29·58~61쪽
    { title: "참여 1건·교육 1건", opt: { participation: 1, educated: 1 }, badges: [partial, done, done] }, // 갱신 261214 — 17·28~29·58~61쪽
    { title: "각 2건", opt: { participation: 2, shared: 2, educated: 2 }, badges: [partial, done, done] }, // 갱신 261214 — 17·28~29·58~61쪽
    { title: "네 단계 참여", opt: { allStages: true }, badges: [done, none, none] }, // 갱신 261214 — 17·28~29·58~61쪽
    { title: "네 단계 참여·공유·교육", opt: { allStages: true, shared: 2, educated: 2 }, badges: [done, done, done] }, // 갱신 261214 — 17·28~29·58~61쪽
    // 갱신 261214 — 안내서 17·58~61쪽. 이전 기록과 메모만 복사한 기록 모두 완료로 세지 않는다.
    { title: "이전 형태(한 단계 참여·확인 표지 없는 공유)", opt: { participation: 2, shared: 2, educated: 2, legacy: true }, badges: [partial, partial, partial] }, // 갱신 261214 — 17·58~61쪽
    { title: "확인 문구와 증빙 표지를 메모에만 복사", opt: { shared: 2, memoOnly: true }, badges: [none, partial, none] }, // 갱신 261214 — 17·58~61쪽
  ])("D5 $title — 입력 항목 수와 자료별 기록 상태", async ({ opt, badges }) => { // 갱신 261214 — 17·58~61쪽
    await openCycle(page, assets, opt); // 갱신 261214 — 17·58~61쪽
    const allStages = opt.allStages === true; // 갱신 261214 — 17·58~61쪽
    expect(await progress({ allStages }).isVisible()).toBe(true); // 갱신 261214 — 17·58~61쪽
    for (const badge of [none, partial, done]) { // 갱신 261214 — 17·58~61쪽
      expect(await page.getByText(badge, { exact: true }).count()).toBe(badges.filter(value => value === badge).length); // 갱신 261214 — 17·58~61쪽
    }
    for (const [i, index] of [0, 2, 3].entries()) { // 갱신 261214 — 17·58~61쪽
      expect(await rowContains(button(page, resources[index][0]), ["근로자 참여", "결과 공유", "교육"][i], badges[i])).toBe(true); // 갱신 261214 — 17·58~61쪽
    } // 갱신 261214 — 17·58~61쪽
    // 갱신 261214 — 안내서 17·28~29·61쪽. 실제 표시한 이력 건수로 자동 보충 회귀를 잡는다.
    await disclosure(page, /^근로자 참여 기록하기$/).click(); // 갱신 261214 — 17·28~29·61쪽
    expect(await page.getByText(/반장 2명 · 대표 요구/).count()).toBe(allStages ? 4 : opt.participation ?? 0); // 갱신 261214 — 17·28~29·61쪽
  });
  it("D5 자료만 받으면 자료 받음, 완료 기록 수는 그대로", async () => {
    await openCycle(page, assets);
    // 갱신 261214 — 안내서 61쪽. 내려받기 전후 모두 같은 입력 개수를 확인한다.
    expect(await progress().isVisible()).toBe(true); // 갱신 261214 — 61쪽
    await receive(button(page, resources[0][0]));
    expect(await progress().isVisible()).toBe(true); // 갱신 261214 — 61쪽
    expect(await page.getByText("자료 받음", { exact: true }).count()).toBe(1);
  });

  // 갱신 261214 — 안내서 17·28~29·61쪽. 최초와 마지막 단계 모두 저장 직전과 다른 배지로 바뀌어야 한다.
  it.each([0, 3])("D5 참여 %i건에서 자료 파일명을 증빙으로 다음 단계를 저장하면 이력과 배지가 바뀐다", async participation => { // 갱신 261214 — 17·28~29·61쪽
    const posts = await openCycle(page, assets, { participation }); // 갱신 261214 — 17·28~29·61쪽
    const file = await receive(button(page, resources[0][0]));
    const control = button(page, resources[0][0]); // 갱신 261214 — 17·28~29·61쪽
    expect(await progress().isVisible()).toBe(true); // 갱신 261214 — 17·28~29·61쪽
    expect(await rowContains(control, "근로자 참여", participation ? partial : "자료 받음")).toBe(true); // 갱신 261214 — 17·28~29·61쪽
    await disclosure(page, /^근로자 참여/).click();
    const stage = participation ? "post_control_check" : "hazard_identification"; // 갱신 261214 — 17·28~29·61쪽
    await page.getByRole("combobox", { name: "참여 단계" }).selectOption(stage); // 갱신 261214 — 17·28~29·61쪽
    await page.getByRole("combobox", { name: "노동자대표 참여 요구" }).selectOption("false"); // 갱신 261214 — 17·28~29·61쪽
    const evidence = page.getByRole("textbox", { name: /증빙/ });
    expect(await evidence.isVisible()).toBe(false);
    await disclosure(page, /^증빙 위치 바꾸기$/).click();
    expect(await evidence.inputValue()).toBe(file);
    await page.getByRole("textbox", { name: /역할/ }).fill("운전원");
    await page.getByRole("spinbutton", { name: /인원/ }).fill("2");
    const date = page.getByLabel(/^(일자|참여일|참여한 날)$/);
    if (await date.isVisible()) await date.fill(today);
    await button(page, /참여.*(추가|저장)|^(기록 남기기|저장)$/).click();
    // 갱신 261214 — 안내서 17·28~29·61쪽. POST 성공만으로 통과하지 않고 재조회한 역할·증빙과 완료 전환을 기다린다.
    await expect.poll(() => posts("participation")).toMatchObject([{ ...scope, stage, note: file, participantRoles: "운전원", participantCount: 2 }]); // 갱신 261214 — 17·28~29·61쪽
    const saved = page.getByText(/운전원 2명 · 대표 요구 없음/); // 갱신 261214 — 17·28~29·61쪽
    await saved.waitFor(); // 갱신 261214 — 17·28~29·61쪽
    expect(await saved.innerText()).toContain(file); // 갱신 261214 — 17·28~29·61쪽
    const allStages = participation === 3; // 갱신 261214 — 17·28~29·61쪽
    expect(await rowContains(control, "근로자 참여", allStages ? done : partial)).toBe(true); // 갱신 261214 — 17·28~29·61쪽
    expect(await progress({ allStages }).isVisible()).toBe(true); // 갱신 261214 — 17·28~29·61쪽
    expect(await page.getByText(none, { exact: true }).count()).toBe(2); // 갱신 261214 — 17·28~29·61쪽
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
    // 갱신 261214 — 안내서 27·58~60쪽. 받은 자료와 실제 공유 방법을 대조한다.
    const file = await receiveMaterial(name, legacy); // 갱신 261214 — 27·58~60쪽
    expect(await rowContains(button(page, name), education ? "교육" : "결과 공유", "자료 받음")).toBe(true); // 갱신 261214 — 27·58~60쪽
    if (!education) await page.getByRole("combobox", { name: "공유한 방법" }).selectOption({ label: "사업장 게시" }); // 갱신 261214 — 27·58~60쪽
    await page.getByLabel(education ? /^(교육일|교육한 날)$/ : /^(공유일|공유한 날)$/).fill(today);
    await page.getByRole("textbox", { name: /^(교육\s*)?대상/ }).fill("정리 작업자");
    // 갱신 261214 — 안내서 58~60쪽. 교안과 연결된 교육에는 교육자와 대상 인원을 입력한다.
    if (education) {
      await page.getByRole("textbox", { name: "교육자 역할" }).fill("반장"); // 갱신 261214 — 58~60쪽
      await page.getByRole("spinbutton", { name: "대상 인원" }).fill("3"); // 갱신 261214 — 58~60쪽
    }
    // 갱신 261214 — 안내서 58~60쪽. 회차 확인 전에는 저장되지 않고, 확인 후 요청에는 파일명만 증빙으로 보낸다.
    const check = page.getByRole("checkbox", { name: /^이번 회차의 .*모두 공유했어요$/ }); // 갱신 261214 — 58~60쪽
    const save = button(page, education ? "교육 기록 저장" : "공유 기록 저장"); // 갱신 261214 — 58~60쪽
    await save.click(); // 갱신 261214 — 58~60쪽
    expect(await check.evaluate(el => el.matches(":required:invalid"))).toBe(true); // 갱신 261214 — 58~60쪽
    expect(posts("sharing")).toHaveLength(0); // 갱신 261214 — 58~60쪽
    await check.check(); // 갱신 261214 — 58~60쪽
    const [refreshed] = await Promise.all([ // 갱신 261214 — 58~60쪽
      page.waitForResponse(response => new URL(response.url()).pathname === "/api/risk-v0/ledger/records"), // 갱신 261214 — 58~60쪽
      save.click(), // 갱신 261214 — 58~60쪽
    ]); // 갱신 261214 — 58~60쪽
    expect(posts("sharing")).toMatchObject([{ ...scope, sharedAt: today, audience: "정리 작업자", // 갱신 261214 — 58~60쪽
      method: education ? "safety_education" : "posting", timing: "after", resultConfirmed: true, evidenceRefs: [file], // 갱신 261214 — 58~60쪽
      ...(education ? { course: "regular", instructorRole: "반장", audienceCount: 3, materialId: "file" } // 갱신 261214 — 58~60쪽
        : { artifactId: "file" }) }]); // 갱신 261214 — 58~60쪽
    // 갱신 261214 — 안내서 58~60쪽. 서버가 남긴 표지와 재조회 뒤 결과·교육 배지를 함께 확인한다.
    expect(await refreshed.json()).toMatchObject({ sharing: [{ evidence_refs: expect.arrayContaining([ // 갱신 261214 — 58~60쪽
      file, "회차 결과 네 항목 확인 · 유해·위험 요인, 위험성 수준, 개선대책, 이행 결과", // 갱신 261214 — 58~60쪽
    ]) }] }); // 갱신 261214 — 58~60쪽
    await page.getByText(/실시 전 일정 공유 · 확인 필요 .*실시 후 결과 공유 · 기록 있음/).waitFor(); // 갱신 261214 — 58~60쪽
    expect(await rowContains(button(page, resources[2][0]), "결과 공유", done)).toBe(true); // 갱신 261214 — 58~60쪽
    expect(await rowContains(button(page, resources[3][0]), "교육", education ? done : none)).toBe(true); // 갱신 261214 — 58~60쪽
    expect(await progress().isVisible()).toBe(true); // 갱신 261214 — 58~60쪽
  }); // 갱신 261214 — 58~60쪽

  // 갱신 261214 — 안내서 27·58~60쪽. 같은 TBM이라도 사전 일정과 사후 회차 결과를 구별한다.
  it("D7 작업 전 안전점검회의에서 일정만 알린 뒤 회차 결과를 따로 확인한다", async () => { // 갱신 261214 — 27·58~60쪽
    const posts = await openCycle(page, assets); // 갱신 261214 — 27·58~60쪽
    await disclosure(page, /^일정·결과 공유 기록하기$/).click(); // 갱신 261214 — 27·58~60쪽
    const timing = page.getByRole("combobox", { name: "공유 시점" }); // 갱신 261214 — 27·58~60쪽
    await timing.selectOption("before"); // 갱신 261214 — 27·58~60쪽
    await page.getByRole("combobox", { name: "공유한 방법" }).selectOption("periodic_meeting"); // 갱신 261214 — 27·58~60쪽
    const audience = page.getByRole("textbox", { name: "대상(직무·부서)" }); // 갱신 261214 — 27·58~60쪽
    const save = button(page, "공유 기록 저장"); // 갱신 261214 — 27·58~60쪽
    await audience.fill("정리 작업자"); // 갱신 261214 — 27·58~60쪽
    await save.click(); // 갱신 261214 — 27·58~60쪽
    await page.getByText(/실시 전 일정 공유 · 기록 있음 .*실시 후 결과 공유 · 확인 필요/).waitFor(); // 갱신 261214 — 27·58~60쪽
    expect(await page.getByText(done, { exact: true }).count()).toBe(0); // 갱신 261214 — 27·58~60쪽
    await timing.selectOption("after"); // 갱신 261214 — 27·58~60쪽
    await audience.fill("정리 작업자"); // 갱신 261214 — 27·58~60쪽
    await page.getByRole("checkbox", { name: /^이번 회차의 .*모두 공유했어요$/ }).check(); // 갱신 261214 — 27·58~60쪽
    await save.click(); // 갱신 261214 — 27·58~60쪽
    await page.getByText(/실시 전 일정 공유 · 기록 있음 .*실시 후 결과 공유 · 기록 있음/).waitFor(); // 갱신 261214 — 27·58~60쪽
    expect(posts("sharing")).toMatchObject([ // 갱신 261214 — 27·58~60쪽
      { timing: "before", method: "periodic_meeting", resultConfirmed: false }, // 갱신 261214 — 27·58~60쪽
      { timing: "after", method: "periodic_meeting", resultConfirmed: true }, // 갱신 261214 — 27·58~60쪽
    ]); // 갱신 261214 — 27·58~60쪽
    expect(await rowContains(button(page, resources[2][0]), "결과 공유", done)).toBe(true); // 갱신 261214 — 27·58~60쪽
    expect(await rowContains(button(page, resources[3][0]), "교육", done)).toBe(true); // 갱신 261214 — 27·58~60쪽
    expect(await progress().isVisible()).toBe(true); // 갱신 261214 — 27·58~60쪽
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
    // 갱신 261214 — 안내서 61쪽. 기본 두 행에서 계산한 정확한 개수가 첫 화면 안에 있어야 한다.
    await insideViewport(progress(), 390); // 갱신 261214 — 61쪽
    const preview = disclosure(page, /첫 장 미리보기.*크게 보기/);
    expect(await preview.isVisible()).toBe(true);
    await preview.click();
    expect(await page.getByText("선반 낙하", { exact: true }).filter({ visible: true }).count()).toBeGreaterThan(0);
  });
});

// 갱신 261212 — D-2(기록 이어 쓰기)는 서버 API·스냅숏 변경을 허용한다(명세 「순서」). DB·엑셀 생성기만 고정.
// 갱신 261214 — 안내서 61쪽 표준 서식 관련 Git 비교가 Windows에서 5.85초 걸려 D9의 한도만 늘린다.
it("D9 기준 커밋 대비 DB·엑셀 생성기 변경 없음", { timeout: 30_000 }, () => { // 갱신 261214 — 61쪽
  // 갱신 261214 — PR-B: 안내서 61쪽 기록 항목을 표준 엑셀에 싣기 위해 workbook-spec.ts 변경을 허용한다. DB·writeback·공용 xlsx-builder 는 계속 고정.
  const paths = ["supabase", "lib/risk-v0/writeback.ts", "lib/xlsx-builder.ts"];
  const git = (args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const base = "ee5c56f096b4459bff64c396642618973e2e6366";
  expect(git(["diff", "--name-only", base, "--", ...paths])).toBe("");
  expect(git(["ls-files", "--others", "--exclude-standard", "--", ...paths])).toBe("");
});
