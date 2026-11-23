#!/usr/bin/env node
// 로컬 스택에 대고 /tools/risk-ledger 화면을 한 바퀴 돌며 스크린숏을 남긴다(Playwright). 운영과 무관.
// 로그인은 게이트웨이 비밀번호 토큰을 받아 supabase-js 세션 키(localStorage)에 넣는다 — 앱 코드에 우회 없음.
// 사용: node scripts/risk-v0/local-stack/ui-shot.mjs --sample <xlsx> --out artifacts/risk-ledger-local/ui-<시각>
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const SAMPLE = arg("--sample");
const OUT = arg("--out");
const APP = arg("--app", "http://127.0.0.1:3100");
const GATEWAY = arg("--gateway", "http://127.0.0.1:54331");
// all = 서식 왕복 + 입력칸 확정 · inputs = 입력칸 확정만(block 정책으로 띄운 서버에서 — 서식 왕복 쪽은 사유로 확정하므로)
const SCENARIO = arg("--scenario", "all");
const ANON = process.env.LOCAL_ANON_KEY;
if (!SAMPLE || !OUT || !ANON) {
  console.error("--sample · --out · LOCAL_ANON_KEY 필요");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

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
  await page.getByText("새 회차 이름").waitFor({ timeout: 60000 });
  await page.locator("select").filter({ has: page.locator("option", { hasText: label }) }).selectOption({ label: `${label} (초안)` });
  await page.getByText("3. 원장(2행)").waitFor({ timeout: 30000 });
  await page.getByTestId("risk-quality").waitFor({ timeout: 30000 });
  inputs.requiredBefore = Number((await page.getByTestId("risk-quality").locator("h2").innerText()).match(/필수 (\d+)/u)?.[1]);
  // 완료일·확정자를 먼저 넣어도, 필수가 남아 있으면(사유 없이) 확정 버튼은 잠겨 있어야 한다 — 두 정책 모두
  await page.getByLabel("감소대책 완료일").fill("2026-11-23");
  await page.getByLabel("확정자").fill("합성 확정자");
  inputs.confirmEnabledBefore = await page.getByRole("button", { name: "회차 확정(ID 발급)" }).isEnabled();
  const record = page.getByTestId("risk-confirm-record");
  await record.getByLabel("실시 시작일").fill("2026-11-03");
  await record.getByLabel("실시 끝날").fill("2026-11-20");
  await record.getByLabel("평가 담당자").fill("안전관리자");
  await record.getByRole("button", { name: "실시 시기·담당자 저장" }).click();
  await page.getByText("실시 시기·담당자를 저장했습니다.").waitFor({ timeout: 30000 });
  const acceptables = page.getByLabel("추가행 허용 여부");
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
  const records = page.getByTestId("risk-records");
  await records.getByLabel("참여 단계").selectOption("risk_determination");
  await records.getByLabel("일자").first().fill("2026-11-05");
  await records.getByLabel("인원").first().fill("4");
  await records.getByLabel("역할(예: 지게차 운전원)").fill("지게차 운전원");
  await records.getByRole("button", { name: "참여 기록 추가" }).click();
  await records.getByText(/참여 · /u).waitFor({ timeout: 30000 });
  await page.getByTestId("risk-quality").getByRole("heading", { name: /필수 0 · / }).waitFor({ timeout: 30000 });
  inputs.reasonBoxes = await page.getByLabel(/확정하는 사유/u).count();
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
    inputs.requiredBefore > 0 && inputs.confirmEnabledBefore === false && inputs.reasonBoxes === 0 && inputs.confirmEnabled && !inputs.overrideReasonSent && inputs.confirmReason === null && inputs.reasonRequired === false && inputs.overflowBeforeConfirm === null;
  return inputs;
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR" });
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${APP}/login`);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [storageKey, JSON.stringify(session)]);
  let roundTrip = null;
  if (SCENARIO === "all") roundTrip = await roundTripScenario();
  const inputs = await inputsScenario();
  const ok = inputs.ok && errors.length === 0 && (roundTrip === null || (!roundTrip.mobileHorizontalOverflow && !roundTrip.mobileHorizontalOverflowDraft));
  console.log(JSON.stringify({ ok, scenario: SCENARIO, shots, pageErrors: errors, ...(roundTrip ?? {}), inputs }, null, 1));
  if (!ok) process.exitCode = 1;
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

// 서식 왕복: 올리기 → 바인딩 → 조치·참여·공유 → 사유로 확정 → 같은 서식 내려받기(표본 서식은 위험성 수준 칸이 비어 필수가 남는다)
async function roundTripScenario() {
  await page.goto(`${APP}/tools/risk-ledger`);
  await page.getByText("새 회차 이름").waitFor({ timeout: 60000 });
  await page.getByPlaceholder("예: 2026 정기").fill(`화면 확인 ${new Date().toISOString().slice(11, 19)}`);
  await page.getByRole("button", { name: "회차 만들기" }).click();
  await page.getByText("1. 서식 올리기").waitFor({ timeout: 30000 });
  await shoot(page, "01-cycle");
  await page.locator('input[type="file"]').setInputFiles(SAMPLE);
  await page.getByText("2. 시트·영역·열 확정").waitFor({ timeout: 90000 });
  await page.getByLabel("Sheet1 분류").selectOption("excluded");
  await page.getByLabel("Sheet1 제외 사유").fill("척도표");
  await shoot(page, "02-binding-review");
  await page.getByRole("button", { name: "바인딩 확정 · 원장 저장" }).click();
  await page.getByText(/원장에 \d+행을 저장했습니다/).waitFor({ timeout: 90000 });
  // 6단계: 품질 점검 목록·조치·참여·공유 입력(합성 값, 이름 없음)
  await page.getByTestId("risk-quality").waitFor({ timeout: 30000 });
  const actionsBox = page.getByTestId("risk-actions");
  await actionsBox.getByLabel("대상 행").selectOption({ index: 1 });
  await actionsBox.getByLabel("감소대책").fill("합성 감소대책");
  await actionsBox.getByLabel("담당").fill("합성 담당 부서");
  await actionsBox.getByLabel("완료 예정일").fill("2026-12-31");
  await actionsBox.getByRole("button", { name: "조치 추가" }).click();
  await actionsBox.getByText("합성 감소대책").waitFor({ timeout: 30000 });
  await actionsBox.getByRole("button", { name: "진행(으)로" }).click();
  await actionsBox.getByText(/^진행 · 합성 감소대책.*이력 1/).waitFor({ timeout: 30000 });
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
  await page.getByLabel("감소대책 완료일").fill("2026-11-23");
  await page.getByLabel("확정자").fill("합성 확정자");
  const reason = page.getByLabel(/확정하는 사유/);
  if (await reason.count()) await reason.fill("합성: 남은 필수 점검은 다음 회차에 보완");
  await page.getByRole("button", { name: "회차 확정(ID 발급)" }).click();
  await page.getByText(/회차를 확정했습니다/).waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "같은 서식으로 내려받기" }).click();
  await page.getByRole("link", { name: "내려받기" }).waitFor({ timeout: 90000 });
  await shoot(page, "03-confirmed-export");
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot(page, "04-mobile-390");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  return { mobileHorizontalOverflow: overflow, mobileHorizontalOverflowDraft: overflowDraft };
}
