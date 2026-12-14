#!/usr/bin/env node
// 로컬 스택에 대고 /tools/risk-ledger 화면을 한 바퀴 돌며 스크린숏을 남긴다(Playwright). 운영과 무관.
// 로그인은 게이트웨이 비밀번호 토큰을 받아 supabase-js 세션 키(localStorage)에 넣는다 — 앱 코드에 우회 없음.
// 사용: node scripts/risk-v0/local-stack/ui-shot.mjs --sample <xlsx> --out artifacts/risk-ledger-local/ui-<시각>
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SAMPLE = arg("--sample");
const OUT = arg("--out");
const RT_SHOTS = arg("--rt-shots");
const FLOW_SHOTS = RT_SHOTS || arg("--flow-shots");
const APP = arg("--app", "http://127.0.0.1:3100");
const GATEWAY = arg("--gateway", "http://127.0.0.1:54331");
// risk = 위험성 수준 입력(가스공사 표본 행렬표 → 필수 0 → 사유 없이 확정 → 내려받은 칸, 척도 바꾸기 등록·3단계·OPS)
// all = 서식 왕복 + 입력칸 확정 · inputs = 입력칸 확정만(block 정책으로 띄운 서버에서 — 서식 왕복 쪽은 사유로 확정하므로)
const SCENARIO = arg("--scenario", "all");
const ANON = process.env.LOCAL_ANON_KEY;
if (!SAMPLE || !OUT || !ANON) {
  console.error("--sample · --out · LOCAL_ANON_KEY 필요");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
if (FLOW_SHOTS) mkdirSync(FLOW_SHOTS, { recursive: true });

// 가스공사 공개 표본 Sheet1 과 같은 5×4 행렬표(가능성 1~5 × 중대성 1~4 → Ⅰ~Ⅵ). matrix[가능성][중대성]
const KOGAS_ROWS = { 4: ["Ⅵ", "Ⅵ", "Ⅳ", "Ⅲ", "Ⅱ"], 3: ["Ⅴ", "Ⅳ", "Ⅳ", "Ⅱ", "Ⅰ"], 2: ["Ⅳ", "Ⅲ", "Ⅱ", "Ⅱ", "Ⅰ"], 1: ["Ⅱ", "Ⅱ", "Ⅰ", "Ⅰ", "Ⅰ"] };
const MATRIX = {};
for (const [s, cells] of Object.entries(KOGAS_ROWS)) cells.forEach((g, i) => ((MATRIX[5 - i] ??= {})[s] = g));
const SCALE_NAME = "합성 5×4 행렬(Ⅰ~Ⅵ)";
const waitIdle = () => page.getByText("처리 중입니다…").waitFor({ state: "detached", timeout: 60000 });
const qualitySection = () => page.getByTestId("risk-quality");
const requiredCount = () => qualitySection().getByText(/필수 점검 \d+건/u);
const menu = () => page.getByRole("navigation", { name: "위험성평가 진행 단계" });
const menuStep = (name) => menu().getByRole("button", { name: new RegExp(`^${name}`, "u") });
async function goStep(name) {
  await waitIdle();
  await menuStep(name).click();
  await page.getByRole("heading", { name, exact: true }).waitFor();
}
async function selectCycle(cycleId) {
  await page.getByText("저장한 평가표 열기", { exact: true }).click();
  const cycle = page.getByTestId("cycle-select");
  await cycle.locator(`option[value="${cycleId}"]`).waitFor({ state: "attached" });
  await cycle.selectOption({ value: cycleId });
  await page.getByRole("heading", { name: "평가표 확인", exact: true }).waitFor();
  await waitIdle();
}
async function waitForNoRequiredFindings() {
  await page.getByRole("heading", { name: "점검 결과", exact: true }).waitFor();
  await requiredCount().filter({ hasText: /필수 점검 0건/u }).waitFor({ timeout: 30000 });
}

async function captureStage(stage) {
  if (!FLOW_SHOTS) return;
  const previous = page.viewportSize();
  for (const [width, height] of [[1440, 1000], [390, 844]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await overflowOf(), null, `${stage} ${width}px horizontal overflow: ${JSON.stringify(await overflowOf())}`);
    const boxes = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="위험성평가 진행 단계"]');
      const panel = document.querySelector('div[id^="risk-step-"]:not([hidden])');
      return { nav: nav.getBoundingClientRect().toJSON(), panel: panel.getBoundingClientRect().toJSON() };
    });
    assert.ok(width === 1440 ? boxes.nav.right <= boxes.panel.left : boxes.nav.bottom <= boxes.panel.top);
    const path = join(FLOW_SHOTS, `${RT_SHOTS ? "rt" : "flow"}-${stage}-${width}.png`);
    await page.screenshot({ path, fullPage: true });
    shots.push(path);
  }
  await page.setViewportSize(previous);
}

async function uploadForReview(file = SAMPLE) {
  const input = page.getByTestId("start-upload");
  await input.waitFor({ timeout: 60000 });
  await waitIdle();
  const [response] = await Promise.all([
    page.waitForResponse((result) => result.url().endsWith("/ledger/sources") && result.request().method() === "POST", { timeout: 90000 }),
    input.setInputFiles(file),
  ]);
  assert.equal(response.status(), 201);
  const body = await response.json();
  await page.getByRole("heading", { name: "평가표 확인", exact: true }).waitFor({ timeout: 90000 });
  await page.getByLabel("Sheet1 분류").selectOption("excluded");
  await page.getByLabel("Sheet1 제외 사유").fill("척도표");
  return body;
}

async function saveReview() {
  await page.getByRole("button", { name: "연결 확인 · 평가표 저장" }).click();
  await qualitySection().waitFor({ timeout: 90000 });
  await waitIdle();
}

const session = await (await fetch(`${GATEWAY}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "content-type": "application/json" }, body: JSON.stringify({ email: "owner-a@local.test", password: "local-only-a" }) })).json();
const storageKey = `sb-${new URL(GATEWAY).hostname.split(".")[0]}-auth-token`;

let browser;
let page;
try {
  browser = await chromium.launch();
} catch {
  browser = await chromium.launch({ channel: "chrome" });
}
const shots = [];
const errors = [];
async function shoot(page, name) {
  const path = join(OUT, `${name}.png`);
  await page.screenshot({ path, fullPage: true });
  shots.push(path);
}
const SCOPE = { organizationId: "00000000-0000-4000-8000-00000000a001", siteId: "00000000-0000-4000-8000-00000000a002" };
async function api(method, path, body, query) {
  const res = await fetch(`${APP}/api/risk-v0/ledger/${path}${query ? `?${new URLSearchParams(query)}` : ""}`, {
    method,
    headers: { authorization: `Bearer ${session.access_token}`, "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {})
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
const overflowOf = () =>
  page.evaluate(() =>
    document.documentElement.scrollWidth > window.innerWidth
      ? [...document.querySelectorAll("body *")]
          .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && !el.closest('[class*="scroll"]'))
          .slice(0, 8)
          .map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().right)} ${(el.textContent || "").slice(0, 30)}`)
      : null
  );

// 입력칸 확정: 서식에서 온 것과 같은 두 행(위험성 수준 있음, 한 행은 대책 없음)을 API 로 넣고, 그 뒤는 전부 화면에서 —
// 실시 시기·담당자 저장 → 행별 허용 여부 → 회의 결정 → 참여 기록 → 필수 0 → 사유 칸 없이 확정. 요청에 overrideReason 이 없어야 한다.
async function inputsScenario() {
  const inputs = {};
  const label = `화면 입력칸 ${new Date().toISOString().slice(11, 19)}`;
  const created = await api("POST", "cycles", { ...SCOPE, cycleLabel: label, assessmentType: "ad_hoc" });
  const cycleId = created.body.cycle?.id;
  if (!cycleId) throw new Error(`회차 만들기 실패 ${created.status}`);
  for (const row of [
    { fields: { task: "합성 작업", hazard: "합성: 지게차 후진 충돌", controlMeasure: "합성: 후방 경보기", owner: "합성 물류팀", due: "2026-12-31" }, scale: { riskLevel: "Ⅲ" } },
    { fields: { task: "합성 작업", hazard: "합성: 통로 적재물" }, scale: { riskLevel: "Ⅰ" } }
  ]) {
    const res = await api("POST", "assessments", { ...SCOPE, cycleId, ...row });
    if (res.status !== 201) throw new Error(`행 넣기 실패 ${res.status}`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${APP}/tools/risk-ledger`);
  await selectCycle(cycleId);
  await goStep("점검 결과");
  inputs.requiredBefore = Number((await requiredCount().innerText()).match(/필수 점검 (\d+)건/u)?.[1]);
  // 완료일·확정자를 먼저 넣어도, 필수가 남아 있으면(사유 없이) 확정 버튼은 잠겨 있어야 한다 — 두 정책 모두
  await goStep("확정·내려받기");
  await page.getByLabel("개선대책 수립 완료일").fill("2026-11-23");
  await page.getByLabel("확정자").fill("합성 확정자");
  inputs.confirmEnabledBefore = await page.getByRole("button", { name: "회차 확정(ID 발급)" }).isEnabled();
  inputs.reasonShownBefore = await page.getByLabel(/확정하는 사유/u).isVisible();
  inputs.blockHintBefore = await page.getByText(/필수 점검 \d+건이 남아 확정할 수 없습니다/u).isVisible();
  await goStep("고치기");
  const record = page.getByTestId("risk-confirm-record");
  await record.getByLabel("실시 시작일").fill("2026-11-03");
  await record.getByLabel("실시 끝날").fill("2026-11-20");
  await record.getByLabel("평가 담당자").fill("안전관리자");
  await record.getByRole("button", { name: "실시 시기·담당자 저장" }).click();
  await page.getByText("실시 시기·담당자를 저장했습니다.").waitFor({ timeout: 30000 });
  const acceptables = page.getByLabel(/^\d+번 허용 여부$/u);
  await acceptables.nth(0).selectOption("unacceptable");
  await page.getByText("처리 중입니다…").waitFor({ state: "detached", timeout: 30000 });
  await acceptables.nth(1).selectOption("acceptable");
  await page.getByText("처리 중입니다…").waitFor({ state: "detached", timeout: 30000 });
  const decision = page.getByTestId("risk-decision");
  await decision.getByLabel("회의일").fill("2026-11-20");
  await decision.getByLabel("결정 대상").selectOption({ index: 2 });
  await decision.getByLabel("결정 내용").fill("합성: 현 상태 유지");
  await decision.getByLabel("결정 확인자").fill("합성 확인자");
  await decision.getByLabel("결정 근거").fill("합성 회의록 1쪽");
  await decision.getByRole("button", { name: "결정 기록" }).click();
  await decision.getByText(/결정 · 채택/u).waitFor({ timeout: 30000 });
  await goStep("확정·내려받기");
  const records = page.getByTestId("risk-records");
  await records.getByLabel("참여 단계").selectOption("risk_determination");
  await records.getByLabel("일자").first().fill("2026-11-05");
  await records.getByLabel("인원").first().fill("4");
  await records.getByLabel("역할(예: 지게차 운전원)").fill("지게차 운전원");
  await records.getByRole("button", { name: "참여 기록 추가" }).click();
  await records.getByText(/참여 · /u).waitFor({ timeout: 30000 });
  await goStep("점검 결과");
  await waitForNoRequiredFindings();
  await goStep("확정·내려받기");
  inputs.reasonBoxes = await page.getByLabel(/확정하는 사유/u).filter({ visible: true }).count();
  await page.setViewportSize({ width: 390, height: 844 });
  inputs.overflowBeforeConfirm = await overflowOf();
  await shoot(page, "05-mobile-390-confirm-inputs");
  await page.setViewportSize({ width: 1280, height: 900 });
  await shoot(page, "06-confirm-inputs");
  const confirmButton = page.getByRole("button", { name: "회차 확정(ID 발급)" });
  inputs.confirmEnabled = await confirmButton.isEnabled();
  const sent = page.waitForRequest((r) => r.url().includes("/api/risk-v0/ledger/confirm") && r.method() === "POST");
  await confirmButton.click();
  const body = JSON.parse((await sent).postData() || "{}");
  inputs.overrideReasonSent = "overrideReason" in body;
  await page.getByText(/회차를 확정했습니다/u).waitFor({ timeout: 60000 });
  await shoot(page, "07-confirmed-by-inputs");
  const stored = await api("GET", "assessments", undefined, { ...SCOPE, cycleId });
  const quality = await api("GET", "quality", undefined, { ...SCOPE, cycleId });
  inputs.policy = quality.body.policy;
  inputs.confirmReason = stored.body.cycle?.confirm_reason ?? null;
  inputs.reasonRequired = stored.body.cycle?.confirm_quality?.reasonRequired;
  inputs.storedRecord = { conductedFrom: stored.body.cycle?.conducted_from, conductedTo: stored.body.cycle?.conducted_to, personInCharge: stored.body.cycle?.person_in_charge };
  inputs.acceptable = (stored.body.assessments ?? []).map((a) => a.acceptable).sort();
  inputs.ok =
    inputs.requiredBefore > 0 && inputs.confirmEnabledBefore === false && inputs.reasonShownBefore === (inputs.policy === "reason") && inputs.blockHintBefore === (inputs.policy === "block") && inputs.reasonBoxes === 0 && inputs.confirmEnabled && !inputs.overrideReasonSent && inputs.confirmReason === null && inputs.reasonRequired === false && inputs.overflowBeforeConfirm === null;
  return inputs;
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR" });
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${APP}/login`);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [storageKey, JSON.stringify(session)]);
  if (SCENARIO === "risk") {
    // 위험성 수준 입력: 가스공사 표본(자체 5×4 행렬표) 화면 입력 → 필수 0 → 사유 없이 확정 → 내려받은 칸 + 척도 바꾸기(등록 척도·3단계·OPS)
    const risk = await riskScenario();
    const switching = await scaleSwitchScenario();
    const ok = risk.ok && switching.ok && errors.length === 0;
    console.log(JSON.stringify({ ok, scenario: SCENARIO, shots, pageErrors: errors, risk, switching }, null, 1));
    if (!ok) process.exitCode = 1;
  } else {
    let roundTrip = null;
    if (SCENARIO === "all") {
      await anonymousEntryScenario();
      roundTrip = await roundTripScenario();
    }
    const inputs = await inputsScenario();
    const ok = inputs.ok && errors.length === 0 && (roundTrip === null || (!roundTrip.mobileHorizontalOverflow && !roundTrip.mobileHorizontalOverflowDraft));
    console.log(JSON.stringify({ ok, scenario: SCENARIO, shots, pageErrors: errors, ...(roundTrip ?? {}), inputs }, null, 1));
    if (!ok) process.exitCode = 1;
  }
} catch (error) {
  if (page) {
    await shoot(page, "zz-failure").catch(() => undefined);
    errors.push("text: " + (await page.locator("main").innerText().catch(() => "")).slice(0, 600));
  }
  console.log(JSON.stringify({ ok: false, error: error.message, shots, pageErrors: errors }, null, 1));
  process.exitCode = 1;
} finally {
  await browser.close();
}

async function anonymousEntryScenario() {
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ko-KR" });
  try {
    const entry = await guest.newPage();
    await entry.goto(`${APP}/tools/risk-ledger`);
    await entry.getByRole("button", { name: "처음 만들어요" }).click();
    await entry.getByText("준비 중", { exact: true }).waitFor();
    await entry.getByTestId("sample-check").click();
    const own = entry.getByRole("link", { name: "내 서식으로 같은 점검 하기" });
    assert.equal(await own.getAttribute("href"), "/login?next=/tools/risk-ledger");
  } finally {
    await guest.close();
  }
}

// 서식 왕복: 올리기 → 바인딩 → 조치·참여·공유 → 사유로 확정 → 같은 서식 내려받기(표본 서식은 위험성 수준 칸이 비어 필수가 남는다)
async function roundTripScenario() {
  await page.goto(`${APP}/tools/risk-ledger`);
  await page.getByTestId("start-upload").waitFor({ timeout: 60000 });
  await waitIdle();
  assert.ok(await menuStep("평가표 확인").isDisabled());
  await page.getByRole("button", { name: "처음 만들어요" }).click();
  await page.getByText("준비 중", { exact: true }).waitFor();
  assert.ok(await page.getByTestId("start-upload").isHidden());
  await page.getByText("견본 서식으로 먼저 보기", { exact: true }).click();
  await page.getByTestId("sample-check").click();
  await page.getByRole("button", { name: "내 서식으로 같은 점검 하기" }).click();
  await page.waitForFunction(() => document.activeElement?.getAttribute("data-testid") === "start-upload");
  await captureStage("01-start");
  await shoot(page, "01-cycle");
  const initial = await uploadForReview();
  assert.ok(await menuStep("점검 결과").isDisabled());
  await goStep("시작하기");
  assert.equal(await page.getByRole("log", { name: "판독 진행" }).locator("div").count(), 3);
  await goStep("평가표 확인");
  assert.equal(await page.getByLabel("Sheet1 제외 사유").inputValue(), "척도표");
  await captureStage("02-review");
  assert.ok(await page.getByTestId("cycle-scale").isHidden());
  await shoot(page, "02-binding-review");
  await saveReview();
  await captureStage("03-results");
  await goStep("확정·내려받기");
  await page.getByRole("button", { name: "같은 서식으로 내려받기" }).click();
  await page.getByRole("link", { name: "엑셀 다시 받기", exact: true }).waitFor();
  await goStep("시작하기");
  const { default: ExcelJS } = await import("exceljs");
  const nextBook = new ExcelJS.Workbook();
  await nextBook.xlsx.readFile(SAMPLE);
  nextBook.title = "합성 교체 서식";
  const replacement = await uploadForReview({
    name: "replacement.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await nextBook.xlsx.writeBuffer()),
  });
  assert.notEqual(initial.sourceFile.sha256, replacement.sourceFile.sha256);
  assert.notEqual(initial.sourceFile.cycle_id, replacement.sourceFile.cycle_id);
  await waitIdle();
  assert.ok(await menuStep("점검 결과").isDisabled());
  assert.ok(await menuStep("확정·내려받기").isDisabled());
  assert.equal(await page.locator('#risk-step-finish a').count(), 0);
  await saveReview();
  const finding = qualitySection().getByTestId("edit-finding").first();
  await finding.click();
  await page.waitForFunction(() => document.activeElement?.id.startsWith("risk-edit-") && document.activeElement.querySelector("details")?.open);
  const focusedId = await page.evaluate(() => document.activeElement.id);
  const draft = page.locator(`#${focusedId}`).getByLabel(/행 담당자/u);
  await draft.fill("합성 임시 담당");
  await goStep("점검 결과");
  await finding.click();
  assert.equal(await draft.inputValue(), "합성 임시 담당");
  await page.locator(`#${focusedId}`).getByRole("button", { name: /행 저장$/u }).click();
  await page.getByText(/행 위험성을 저장했습니다/u).waitFor();
  await page.getByRole("button", { name: "수정 후 다시 점검" }).click();
  await goStep("확정·내려받기");
  await page.getByText(/→ 합성 임시 담당/u).waitFor();
  await goStep("고치기");
  await captureStage("04-fix");
  const actionsBox = page.getByTestId("risk-actions");
  await actionsBox.getByLabel("대상 행").selectOption({ index: 1 });
  await actionsBox.getByLabel("감소대책").fill("합성 감소대책");
  await actionsBox.getByLabel("담당").fill("합성 담당 부서");
  await actionsBox.getByLabel("완료 예정일").fill("2026-12-31");
  await actionsBox.getByRole("button", { name: "조치 추가" }).click();
  await actionsBox.getByText("합성 감소대책").waitFor({ timeout: 30000 });
  await actionsBox.getByRole("button", { name: "진행(으)로" }).click();
  await actionsBox.getByText(/^진행 · 합성 감소대책.*이력 1/).waitFor({ timeout: 30000 });
  await goStep("확정·내려받기");
  const records = page.getByTestId("risk-records");
  await records.getByLabel("일자").first().fill("2026-11-20");
  await records.getByLabel("인원").first().fill("4");
  await records.getByLabel("역할(예: 지게차 운전원)").fill("지게차 운전원");
  await records.getByRole("button", { name: "참여 기록 추가" }).click();
  await records.getByText(/참여 · /).waitFor({ timeout: 30000 });
  await records.getByLabel("일자").nth(1).fill("2026-11-21");
  await records.getByLabel("대상(직무·부서)").fill("물류팀");
  await records.getByLabel("인원").nth(1).fill("12");
  await records.getByRole("button", { name: "공유 기록 추가" }).click();
  await records.getByText(/공유 · /).waitFor({ timeout: 30000 });
  await page.setViewportSize({ width: 390, height: 844 });
  const overflowDraft = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  if (overflowDraft) {
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && !el.closest('[class*="scroll"]'))
        .slice(0, 8)
        .map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().right)} ${(el.textContent || "").slice(0, 30)}`)
    );
    errors.push("overflow: " + wide.join(" | "));
  }
  await shoot(page, "025-mobile-390-draft");
  await page.setViewportSize({ width: 1280, height: 900 });
  await goStep("확정·내려받기");
  await page.getByLabel("개선대책 수립 완료일").fill("2026-11-23");
  await page.getByLabel("확정자").fill("합성 확정자");
  const reason = page.getByLabel(/확정하는 사유/);
  await reason.waitFor();
  assert.ok(await page.getByRole("button", { name: "회차 확정(ID 발급)" }).isDisabled());
  await reason.fill("합성: 남은 필수 점검은 다음 회차에 보완");
  await goStep("점검 결과");
  await goStep("확정·내려받기");
  assert.equal(await reason.inputValue(), "합성: 남은 필수 점검은 다음 회차에 보완");
  await page.getByRole("button", { name: "회차 확정(ID 발급)" }).click();
  await page.getByText(/회차를 확정했습니다/).waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "같은 서식으로 내려받기" }).click();
  await page.getByRole("link", { name: "엑셀 다시 받기" }).waitFor({ timeout: 90000 });
  await captureStage("05-finish");
  await shoot(page, "03-confirmed-export");
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot(page, "04-mobile-390");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await goStep("시작하기");
  await page.getByText("저장한 평가표 열기", { exact: true }).click();
  await page.getByTestId("cycle-select").selectOption("");
  assert.ok(await menuStep("확정·내려받기").isDisabled());
  assert.equal(await page.locator('#risk-step-finish a').count(), 0);
  return { mobileHorizontalOverflow: overflow, mobileHorizontalOverflowDraft: overflowDraft };
}

// ── 위험성 수준 입력(척도 3종 이상) ─────────────────────────────
async function riskScenario() {
  const out = {};
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${APP}/tools/risk-ledger`);
  const source = await uploadForReview();
  const cycleId = source.sourceFile.cycle_id;
  await saveReview();
  await goStep("고치기");
  // 척도 단계: 새 자체 척도(행렬표) 등록 — 축 값·행렬 20칸·허용 경계
  const picker = page.getByTestId("cycle-scale");
  await picker.getByLabel("척도 바꾸기(이 회차 모든 행)").selectOption("custom");
  await picker.getByLabel("척도 이름").fill(SCALE_NAME);
  await picker.getByLabel("첫째 축 이름").fill("가능성");
  await picker.getByLabel("둘째 축 이름").fill("중대성");
  for (const l of [1, 2, 3, 4, 5]) for (const s of [1, 2, 3, 4]) await picker.getByLabel(`행렬 ${l}×${s}`).fill(MATRIX[l][s]);
  await picker.getByLabel(/허용 경계/u).fill("Ⅰ,Ⅱ");
  await shoot(page, "11-binding-custom-matrix");
  await page.setViewportSize({ width: 390, height: 844 });
  out.overflowBinding = await overflowOf();
  out.scaleSuggestion = await page.getByTestId("scale-suggestion").innerText();
  await shoot(page, "12-mobile-390-binding-scale");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "이 회차 모든 행에 척도 적용" }).click();
  await page.getByText(/척도 「.+」를 \d+행에 걸었습니다/u).waitFor();
  await waitIdle();

  const findings = async () => (await api("GET", "quality", undefined, { ...SCOPE, cycleId })).body.findings;
  const byRule = (list) => {
    const req = list.filter((f) => f.level === "required");
    return Object.fromEntries([...new Set(req.map((f) => f.ruleId))].sort().map((id) => [id, req.filter((f) => f.ruleId === id).length]));
  };
  const before = await findings();
  out.requiredBefore = { total: before.filter((f) => f.level === "required").length, byRule: byRule(before) };

  // 회차 기록 칸·참여(화면) — 위험성과 무관한 필수(C01·C02·P01)
  const record = page.getByTestId("risk-confirm-record");
  await record.getByLabel("실시 시작일").fill("2026-11-03");
  await record.getByLabel("실시 끝날").fill("2026-11-20");
  await record.getByLabel("평가 담당자").fill("안전관리자");
  await record.getByRole("button", { name: "실시 시기·담당자 저장" }).click();
  await page.getByText("실시 시기·담당자를 저장했습니다.").waitFor({ timeout: 30000 });
  await goStep("확정·내려받기");
  const records = page.getByTestId("risk-records");
  await records.getByLabel("참여 단계").selectOption("risk_determination");
  await records.getByLabel("일자").first().fill("2026-11-05");
  await records.getByLabel("인원").first().fill("4");
  await records.getByLabel("역할(예: 지게차 운전원)").fill("지게차 운전원");
  await records.getByRole("button", { name: "참여 기록 추가" }).click();
  await records.getByText(/참여 · /u).waitFor({ timeout: 30000 });

  await goStep("고치기");
  // 행별 입력 — 모든 행: 개선 전·후 가능성·중대성 + 담당자·완료 예정일(한 행 = PATCH 한 번)
  const rows = (await api("GET", "assessments", undefined, { ...SCOPE, cycleId })).body.assessments.sort((a, b) => a.anchorRow - b.anchorRow);
  const expected = {};
  for (const [i, row] of rows.entries()) {
    const n = row.anchorRow;
    const l = (i % 5) + 1;
    const s = (i % 4) + 1;
    const rs = (i % 2) + 1;
    expected[n] = { G: l, H: s, I: MATRIX[l][s], K: MATRIX[1][rs] };
    const editor = page.getByTestId("risk-row-editor").filter({ has: page.locator("summary", { hasText: new RegExp(`^${n}행 · `, "u") }) });
    await editor.locator("summary").click();
    await editor.getByLabel(`${n}행 개선 전 가능성`).selectOption(String(l));
    await editor.getByLabel(`${n}행 개선 전 중대성`).selectOption(String(s));
    await editor.getByLabel(`${n}행 개선 후 가능성`).selectOption("1");
    await editor.getByLabel(`${n}행 개선 후 중대성`).selectOption(String(rs));
    if (i === 0) {
      out.previewFirstRow = await editor.getByTestId("risk-computed").first().innerText();
      await shoot(page, "13-row-editor-matrix");
      await page.setViewportSize({ width: 390, height: 844 });
      out.overflowEditor = await overflowOf();
      await shoot(page, "14-mobile-390-row-editor");
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    await editor.getByLabel(`${n}행 담당자`).fill("합성 물류팀");
    await editor.getByLabel(`${n}행 완료 예정일`).fill("2026-12-31");
    await editor.getByRole("button", { name: `${n}행 저장` }).click();
    await page.getByText(`${n}행 위험성을 저장했습니다.`).waitFor({ timeout: 30000 });
    await waitIdle();
  }
  // 감소대책이 없는 행(RQ-R02)이 있으면 허용 여부를 표에서 정한다(사람이 정하는 칸)
  const left = await findings();
  for (const f of left.filter((x) => x.ruleId === "RQ-R02")) {
    await page.getByLabel(`${f.target.anchorRow}행 허용 여부`).selectOption("acceptable");
    await waitIdle();
  }
  const after = await findings();
  out.requiredAfter = { total: after.filter((f) => f.level === "required").length, byRule: byRule(after) };
  out.r02SetAcceptable = left.filter((x) => x.ruleId === "RQ-R02").length;
  await goStep("점검 결과");
  await page.getByRole("button", { name: "다시 점검" }).click();
  await waitForNoRequiredFindings();
  await goStep("확정·내려받기");
  out.reasonBoxes = await page.getByLabel(/확정하는 사유/u).filter({ visible: true }).count();
  await page.getByLabel("개선대책 수립 완료일").fill("2026-11-23");
  await page.getByLabel("확정자").fill("합성 확정자");
  const sent = page.waitForRequest((r) => r.url().includes("/api/risk-v0/ledger/confirm") && r.method() === "POST");
  await page.getByRole("button", { name: "회차 확정(ID 발급)" }).click();
  out.overrideReasonSent = "overrideReason" in JSON.parse((await sent).postData() || "{}");
  await page.getByText(/회차를 확정했습니다/u).waitFor({ timeout: 60000 });
  const stored = await api("GET", "assessments", undefined, { ...SCOPE, cycleId });
  out.confirmReason = stored.body.cycle?.confirm_reason ?? null;
  await page.getByRole("button", { name: "같은 서식으로 내려받기" }).click();
  await page.getByRole("link", { name: "엑셀 다시 받기" }).waitFor({ timeout: 90000 });
  await shoot(page, "15-confirmed-export-risk");
  const href = await page.getByRole("link", { name: "엑셀 다시 받기" }).getAttribute("href");
  const bytes = Buffer.from(await (await fetch(href)).arrayBuffer());
  writeFileSync(join(OUT, "risk-exported.xlsx"), bytes);
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const ws = wb.worksheets.find((w) => w.name === "지게차 작업");
  const mismatch = [];
  for (const [n, want] of Object.entries(expected))
    for (const [col, value] of Object.entries(want)) {
      const got = ws.getCell(`${col}${n}`).value;
      if (got !== value) mismatch.push(`${col}${n}: ${JSON.stringify(got)} ≠ ${JSON.stringify(value)}`);
    }
  out.downloaded = {
    rows: Object.keys(expected).length,
    cellsChecked: Object.keys(expected).length * 4,
    mismatch: mismatch.slice(0, 10),
    sample: ["G6", "H6", "I6", "K6", "G10", "H10", "I10", "K10"].map((a) => `${a}=${ws.getCell(a).value}`)
  };
  out.ok =
    out.requiredBefore.total > 0 &&
    out.requiredAfter.total === 0 &&
    out.reasonBoxes === 0 &&
    !out.overrideReasonSent &&
    out.confirmReason === null &&
    mismatch.length === 0 &&
    out.overflowBinding === null &&
    out.overflowEditor === null;
  return out;
}

// 척도 바꾸기 — 같은 회차에서 등록된 자체 척도 → 3단계 → OPS. 행은 API 로 두 개 넣고 나머지는 화면
async function scaleSwitchScenario() {
  const out = {};
  const label = `척도 바꾸기 ${new Date().toISOString().slice(11, 19)}`;
  const created = await api("POST", "cycles", { ...SCOPE, cycleLabel: label, assessmentType: "ad_hoc" });
  const cycleId = created.body.cycle.id;
  for (const hazard of ["합성: 지게차 후진 충돌", "합성: 통로 적재물"])
    await api("POST", "assessments", { ...SCOPE, cycleId, fields: { task: "합성 작업", hazard, controlMeasure: "합성 대책", owner: "합성 팀", due: "2026-12-31" } });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${APP}/tools/risk-ledger`);
  await selectCycle(cycleId);
  await goStep("점검 결과");
  await goStep("고치기");
  const picker = page.getByTestId("cycle-scale");
  const select = picker.getByLabel("척도 바꾸기(이 회차 모든 행)");
  const apply = async (option) => {
    await select.selectOption({ label: option });
    await page.getByRole("button", { name: "이 회차 모든 행에 척도 적용" }).click();
    await page.getByText(/척도 「.+」를 2행에 걸었습니다/u).waitFor({ timeout: 30000 });
    await waitIdle();
  };
  const first = () => page.getByTestId("risk-row-editor").first();
  const r01 = async () => (await api("GET", "quality", undefined, { ...SCOPE, cycleId })).body.findings.filter((f) => f.ruleId === "RQ-R01").length;
  out.r01NoScale = await r01();

  // ① 이 조직에 등록된 자체 척도(앞 시나리오에서 등록한 행렬표)
  await apply(SCALE_NAME);
  await first().locator("summary").click();
  await first().getByLabel(/^\d+번 개선 전 가능성$/u).selectOption("5");
  await first().getByLabel(/^\d+번 개선 전 중대성$/u).selectOption("3");
  out.registeredPreview = await first().getByTestId("risk-computed").first().innerText();
  await first().getByRole("button", { name: /^\d+번 저장$/u }).click();
  await page.getByText(/^\d+번 위험성을 저장했습니다\.$/u).waitFor({ timeout: 30000 });
  await waitIdle();
  out.registeredStored = (await api("GET", "assessments", undefined, { ...SCOPE, cycleId })).body.assessments.map((a) => a.scale.riskLevel ?? null);

  // ② 3단계(상·중·하 · 빨강·노랑·초록)
  await apply("위험성 수준 3단계(상·중·하 / 저·중·고 / 빨강·노랑·초록)");
  for (const i of [0, 1]) {
    const editor = page.getByTestId("risk-row-editor").nth(i);
    await editor.locator("summary").click();
    await editor.getByLabel(/^\d+번 개선 전 위험성$/u).selectOption(i === 0 ? "상" : "초록");
    await editor.getByLabel(/^\d+번 개선 후 위험성$/u).selectOption("하");
    if (i === 0) await shoot(page, "16-three-level");
    await editor.getByRole("button", { name: /^\d+번 저장$/u }).click();
    await page.getByText(/^\d+번 위험성을 저장했습니다\.$/u).waitFor({ timeout: 30000 });
    await waitIdle();
  }
  const threeRows = (await api("GET", "assessments", undefined, { ...SCOPE, cycleId })).body.assessments;
  out.threeLevelStored = threeRows.map((a) => `${a.scale.riskLevel}/${a.scale.residualRiskLevel}`);
  out.r01ThreeLevel = await r01();
  out.outOfRangeRejected = (await api("PATCH", `assessments/${threeRows[0].id}`, { ...SCOPE, scale: { riskLevel: "매우높음" } })).status;

  // ③ 핵심요인 기술법(OPS) — 수준 칸 없음
  await apply("핵심요인 기술법(OPS)");
  await first().locator("summary").click();
  out.opsText = await first().innerText();
  out.opsHasLevelSelect = await first().getByLabel(/개선 전 위험성|개선 전 가능성/u).count();
  // OPS 행 입력(KOSHA OPS 양식): ①-2 누가 어떻게 피해를 입는가 · ②-1 현재 시행중인 조치 · ②-2 추가적으로 필요한 조치 · 추가 개선 필요
  await first().getByLabel(/^\d+번 누가 어떻게 피해를 입는가$/u).fill("합성: 지게차 운전원·보행자");
  await first().getByLabel(/^\d+번 현재 시행중인 조치$/u).fill("합성: 후방 경보기");
  await first().getByLabel(/^\d+번 추가 개선 필요$/u).selectOption("yes");
  await shoot(page, "185-ops-inputs");
  await first().getByRole("button", { name: /^\d+번 저장$/u }).click();
  await page.getByText(/^\d+번 위험성을 저장했습니다\.$/u).waitFor({ timeout: 30000 });
  await waitIdle();
  const opsRows = (await api("GET", "assessments", undefined, { ...SCOPE, cycleId })).body.assessments;
  out.opsStored = opsRows.map((a) => ({ ops: a.ops, currentControls: a.fields.currentControls })).filter((x) => x.ops?.who);
  out.r01Ops = await r01();
  // 둘째 행: 「추가 조치 없음」 + 담당·기한 비움 → 감소대책·담당·기한 누락(RQ-R02~R04)으로 잡히지 않아야 한다
  const second = page.getByTestId("risk-row-editor").nth(1);
  await second.locator("summary").click();
  await second.getByLabel(/^\d+번 추가적으로 필요한 조치$/u).fill("추가 조치 없음");
  await second.getByLabel(/^\d+번 추가 개선 필요$/u).selectOption("no");
  await second.getByLabel(/^\d+번 담당자$/u).fill("");
  await second.getByLabel(/^\d+번 완료 예정일$/u).fill("");
  await second.getByRole("button", { name: /^\d+번 저장$/u }).click();
  await page.getByText(/^\d+번 위험성을 저장했습니다\.$/u).waitFor({ timeout: 30000 });
  await waitIdle();
  const secondRow = (await api("GET", "assessments", undefined, { ...SCOPE, cycleId })).body.assessments.find((a) => a.fields.controlMeasure === "추가 조치 없음");
  const findings = (await api("GET", "quality", undefined, { ...SCOPE, cycleId })).body.findings;
  out.noFurtherAction = {
    stored: secondRow ? { measure: secondRow.fields.controlMeasure, owner: secondRow.fields.owner ?? "", due: secondRow.fields.due ?? "", needs: secondRow.ops?.needsImprovement ?? null } : null,
    r02to04: secondRow ? findings.filter((f) => ["RQ-R02", "RQ-R03", "RQ-R04"].includes(f.ruleId) && f.target?.assessmentId === secondRow.id).map((f) => f.ruleId) : null
  };
  await page.setViewportSize({ width: 390, height: 844 });
  out.overflowOps = await overflowOf();
  await shoot(page, "17-mobile-390-ops");
  await page.setViewportSize({ width: 1280, height: 900 });
  await shoot(page, "18-ops");
  out.ok =
    out.r01NoScale === 2 &&
    /위험성 Ⅴ/u.test(out.registeredPreview) &&
    out.registeredStored.includes("Ⅴ") &&
    [...out.threeLevelStored].sort().join() === ["상/하", "초록/하"].join() &&
    out.r01ThreeLevel === 0 &&
    out.outOfRangeRejected === 400 &&
    out.opsHasLevelSelect === 0 &&
    /위험성 수준 칸이 없습니다/u.test(out.opsText) &&
    out.r01Ops === 0 &&
    out.noFurtherAction.stored?.owner === "" && out.noFurtherAction.stored?.due === "" && out.noFurtherAction.r02to04?.length === 0 &&
    out.opsStored.length === 1 && out.opsStored[0].ops.needsImprovement === "yes" && out.opsStored[0].currentControls === "합성: 후방 경보기" &&
    out.overflowOps === null;
  return out;
}
