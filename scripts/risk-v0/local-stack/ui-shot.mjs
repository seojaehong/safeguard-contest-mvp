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
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR" });
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${APP}/login`);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [storageKey, JSON.stringify(session)]);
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
  console.log(JSON.stringify({ ok: true, shots, pageErrors: errors, mobileHorizontalOverflow: overflow, mobileHorizontalOverflowDraft: overflowDraft }, null, 1));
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
