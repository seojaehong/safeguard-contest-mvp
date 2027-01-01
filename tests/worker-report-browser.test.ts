import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { button, memberBundle, openCycle, scope } from "./acceptance/helpers/launch-ux-d-page";

let browser: Browser;
let assets: Awaited<ReturnType<typeof memberBundle>>;
beforeAll(async () => {
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => browser?.close(), 120_000);
const report = { id: "r", status: "received", taskLabel: "작업", description: "발판 깨짐", workerName: "합성" };

// The count of waiting reports arrives with the cycle list.
const counted = (page: Page, waitingReports: number) => page.route("**/ledger/cycles?**", r => r.fulfill({ json: {
  cycles: [{ id: scope.cycleId, cycle_label: "합성 회차", status: "draft", assessment_type: "initial" }], waitingReports
} }));

async function manager(page: Page) {
  await page.route("**/ledger/report-links**", r => r.fulfill({ json: { links: [] } }));
  await page.route("**/ledger/worker-reports**", r => r.fulfill({ json: { reports: [report] } }));
  await page.route("**/ledger/records**", r => r.fulfill({ json: {
    participation: ["자동", "수동"].map((name, i) => ({
      id: name, note: name + " 기록", stage: "hazard_identification", method: "other",
      method_detail: "근로자 제보", held_at: "2026-12-13", participant_count: 1, fromWorkerReport: !i
    })), sharing: [], tbmCards: []
  } }));
}

it("shows pending count before expanding the inbox", async () => {
  const page = await browser.newPage();
  const loads: string[] = [];
  page.on("request", req => {
    if (new URL(req.url()).pathname.endsWith("/ledger/worker-reports")) loads.push(req.method());
  });
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await counted(p, 1);
  } });
  const summary = page.locator("summary").filter({ hasText: "받은 위험" }).first();
  expect(await summary.evaluate(s => s.parentElement?.hasAttribute("open"))).toBe(false);
  await expect.poll(() => summary.textContent()).toMatch(/받은 위험\s*1/u);
  // A site without reports makes no extra request until someone opens the inbox.
  expect(loads).toEqual([]);
  await summary.click();
  await expect.poll(() => loads).toEqual(["GET"]);
  await page.close();
}, 90_000);

it("keeps the existing workbook controls usable when the inbox response is incomplete", async () => {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", err => errors.push(err.message));
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await p.route("**/ledger/worker-reports**", route => route.fulfill({ json: {} }));
  } });
  await page.locator("summary:visible").filter({ hasText: "받은 위험" }).first().click();
  await page.getByText("제보 목록을 불러오지 못했어요.").waitFor({ timeout: 5000 });
  expect(await page.getByTestId("standard-export").isEnabled()).toBe(true);
  expect(errors).toEqual([]);
  await page.close();
}, 90_000);

it("only offers deletion for manual records", async () => {
  const page = await browser.newPage();
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: manager });
  const buttons = (name: string) => page.locator("p").filter({ hasText: name + " 기록" }).getByRole("button", { includeHidden: true });
  expect(await buttons("수동").count()).toBeGreaterThan(0);
  expect(await buttons("자동").count()).toBe(0);
  await page.close();
}, 90_000);

it("does not refresh a previous cycle after a delayed acceptance reply", async () => {
  const page = await browser.newPage();
  const requests: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const cycles = [scope.cycleId, "next"].map(id => ({ id, cycle_label: id, status: "draft", assessment_type: "initial" }));
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/cycles**", r => r.fulfill({ json: { cycles } }));
    await p.route("**/ledger/assessments**", r => {
      const id = new URL(r.request().url()).searchParams.get("cycleId")!;
      requests.push(id);
      return r.fulfill({ json: { cycle: cycles.find(c => c.id === id), assessments: [
        { id, fields: { hazard: id, controlMeasure: "고정" }, scale: {}, acceptable: "yes", cells: {} }
      ], scales: [] } });
    });
    await p.route("**/ledger/worker-reports/r", async r => {
      await gate;
      await r.fulfill({ json: { report: { ...report, status: "accepted" } } });
    });
  } });
  await page.locator("summary:visible").filter({ hasText: "받은 위험" }).first().click();
  await page.getByLabel("조치 내용").fill("교체");
  await page.getByLabel("기한", { exact: true }).filter({ visible: true }).fill("2026-12-26");
  const sent = page.waitForRequest("**/ledger/worker-reports/r");
  await button(page, "평가표에 넣기").click();
  await sent;
  await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button").first().click();
  await page.getByRole("combobox", { name: "회차", exact: true }).selectOption("next");
  await expect.poll(() => requests.at(-1)).toBe("next");
  const reply = page.waitForResponse("**/ledger/worker-reports/r");
  release();
  await reply;
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(400);
  expect(requests.at(-1)).toBe("next");
  await page.close();
}, 90_000);

it("asks before a task card drops a half-written report answer", async () => {
  const page = await browser.newPage();
  const cycles = [scope.cycleId, "next"].map(id => ({ id, cycle_label: id, status: "draft", assessment_type: "initial" }));
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/cycles**", r => r.fulfill({ json: { cycles, waitingReports: 1,
      todayTasks: [{ kind: "open_cycle", cycleId: "next", cycleLabel: "next" }] } }));
  } });
  await page.locator("summary:visible").filter({ hasText: "받은 위험" }).first().click();
  await page.getByLabel("조치 내용").fill("교체");
  await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button").first().click();
  const asked: string[] = [];
  page.on("dialog", dialog => { asked.push(dialog.message()); void dialog.dismiss(); });
  await button(page, "이어서 하기").click();
  expect(asked).toHaveLength(1);
  expect(await page.getByLabel("조치 내용").inputValue()).toBe("교체");
  await page.close();
}, 90_000);

it.each([false, true])("lists the row that holds the late date and opens it (first-time table: %s)", async firstTime => {
  const page = await browser.newPage();
  const cycle = { id: scope.cycleId, cycle_label: "합성 회차", status: "draft", assessment_type: "initial" };
  const row = { id: "row", firstTime: false, fields: { process: "하역", hazard: "운반대 충돌", controlMeasure: "통로 분리", due: "2026-12-01" }, scale: {}, acceptable: "yes", cells: {} };
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/cycles**", r => r.fulfill({ json: { cycles: [cycle], waitingReports: 0,
      todayTasks: [{ kind: "overdue_actions", cycleId: scope.cycleId, cycleLabel: "합성 회차", count: 1 }] } }));
    await p.route("**/ledger/assessments**", r => r.fulfill({ json: { cycle, assessments: [row], scales: [] } }));
    await p.route("**/ledger/quality**", r => r.fulfill({ json: { policy: "reason", summary: { required: 0, warning: 1 }, findings: [
      { ruleId: "RQ-R08", level: "warning", message: "기한 경과", basis: [], field: "due", target: { kind: "row", assessmentId: "row", anchorRow: null, hazardId: null } }] } }));
  } });
  await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button").first().click();
  row.firstTime = firstTime;
  await button(page, "조치 확인하기").click();
  const listed = page.getByTestId("late-rows");
  await listed.getByText("운반대 충돌").waitFor();
  await listed.getByRole("button", { name: "이 줄 고치기" }).click();
  const editor = page.locator(firstTime ? "[id^='first-risk-']" : "#risk-edit-row").first();
  await expect.poll(() => editor.evaluate(el => el.contains(document.activeElement))).toBe(true);
  await page.close();
}, 90_000);

it("names the cycle that holds a returned report's action", async () => {
  const page = await browser.newPage();
  const cycles = [scope.cycleId, "old"].map(id => ({ id, cycle_label: id === "old" ? "지난 회차" : "이번 회차", status: "draft", assessment_type: "initial" }));
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/cycles**", r => r.fulfill({ json: { cycles, waitingReports: 1 } }));
    await p.route("**/ledger/worker-reports**", r => r.fulfill({ json: { reports: [{ ...report, status: "still_dangerous", cycleId: "old" }] } }));
  } });
  await page.locator("summary:visible").filter({ hasText: "받은 위험" }).first().click();
  await page.getByText("그 조치는 지난 회차 평가표에 있어요.").waitFor();
  await page.close();
}, 90_000);

it("still asks about a second answer while the first is being saved", async () => {
  const page = await browser.newPage();
  const cycles = [scope.cycleId, "next"].map(id => ({ id, cycle_label: id, status: "draft", assessment_type: "initial" }));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/cycles**", r => r.fulfill({ json: { cycles, waitingReports: 2 } }));
    await p.route("**/ledger/worker-reports?**", r => r.fulfill({ json: { reports: [report, { ...report, id: "second", description: "난간 흔들림" }] } }));
    await p.route("**/ledger/worker-reports/r", async r => {
      await gate;
      await r.fulfill({ json: { report: { ...report, status: "accepted" } } });
    });
  } });
  await page.locator("summary:visible").filter({ hasText: "받은 위험" }).first().click();
  const first = page.locator("article").filter({ hasText: "발판 깨짐" });
  await page.locator("article").filter({ hasText: "난간 흔들림" }).getByLabel("조치 내용").fill("보강");
  await first.getByLabel("조치 내용").fill("교체");
  await first.getByLabel("기한", { exact: true }).fill("2026-12-26");
  const sent = page.waitForRequest("**/ledger/worker-reports/r");
  await first.getByRole("button", { name: "평가표에 넣기" }).click();
  await sent;
  await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button").first().click();
  const asked: string[] = [];
  page.on("dialog", dialog => { asked.push(dialog.message()); void dialog.dismiss(); });
  await page.getByRole("combobox", { name: "회차", exact: true }).selectOption("next");
  expect(asked).toHaveLength(1);
  release();
  await page.close();
}, 90_000);

it("shows an anonymous report without a name in the inbox", async () => {
  const page = await browser.newPage();
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/worker-reports**", r => r.fulfill({ json: { reports: [
      { ...report, createdAt: "2026-12-12T01:00:00Z" },
      { ...report, id: "hidden", description: "난간 흔들림", workerName: null, anonymous: true, reportKind: "near_miss", createdAt: "2026-12-12T02:00:00Z" }
    ] } }));
  } });
  await page.locator("summary:visible").filter({ hasText: "받은 위험" }).first().click();
  const block = (text: string) => page.locator("article").filter({ hasText: text });
  await block("난간 흔들림").getByText(/^아차사고 · 익명 제보 · /u).waitFor();
  expect(await block("난간 흔들림").getByText(/제보자|null/u).count()).toBe(0);
  expect(await block("발판 깨짐").getByText(/^위험요인 · 제보자 합성 · /u).count()).toBe(1);
  await page.close();
}, 90_000);

it("keeps a completed action when an older list reply arrives late", async () => {
  const page = await browser.newPage();
  const accepted = { ...report, status: "accepted", cycleId: scope.cycleId, acceptedAt: "2026-12-12T01:00:00Z", measure: "교체", dueOn: "2026-12-26" };
  const done = { ...accepted, status: "action_done", actionDoneAt: "2026-12-12T02:00:00Z", publicResult: "교체했어요" };
  let saved = false, hold = false;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/worker-reports**", async r => {
      if (r.request().method() === "POST") {
        saved = true;
        return r.fulfill({ json: { report: done } });
      }
      // Each reply carries the state at the time of its request.
      const reports = [saved ? done : accepted];
      if (hold) {
        hold = false;
        await gate;
      }
      return r.fulfill({ json: { reports } });
    });
  } });
  await page.locator("summary:visible").filter({ hasText: "받은 위험" }).first().click();
  await page.getByLabel("작업자에게 보일 이행 결과").waitFor();
  await page.waitForLoadState("networkidle");
  hold = true;
  const stale = page.waitForRequest(r => r.method() === "GET" && new URL(r.url()).pathname.endsWith("/ledger/worker-reports"));
  await button(page, "제보 새로고침").click();
  await stale;
  await page.getByLabel("작업자에게 보일 이행 결과").fill("교체했어요");
  await button(page, "조치 완료 등록").click();
  await page.getByText(/조치 완료 · 작업자 확인 대기/u).first().waitFor();
  release();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(400);
  expect(await page.getByText(/조치 완료 · 작업자 확인 대기/u).count()).toBeGreaterThan(0);
  expect(await page.getByLabel("작업자에게 보일 이행 결과").count()).toBe(0);
  await page.close();
}, 90_000);

const shell = '<!doctype html><html lang="ko"><meta charset="utf-8"><body><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/bundle.js"></script></body></html>';

async function formAssets() {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: { write: false, lib: { entry: resolve("tests/helpers/worker-report-page.ts"), name: "Form", formats: ["iife"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("No form bundle");
  const css = bundle.output.find(x => x.type === "asset" && x.fileName.endsWith(".css"));
  return { js: bundle.output.find(x => x.type === "chunk")!.code, css: css?.type === "asset" ? String(css.source) : "" };
}
const formBundle = async () => (await formAssets()).js;

it("merges receipts across tabs and delayed partial history, batches requests and surfaces changed retries", async () => {
  const js = await formBundle();
  const ctx = await browser.newContext();
  ctx.setDefaultTimeout(7000);
  const first = await ctx.newPage(), second = await ctx.newPage();
  const base = "http://127.0.0.1";
  first.on("pageerror", e => console.error("Worker form error", e.message));
  const history = Array.from({ length: 61 }, (_, i) => ({ reportId: randomUUID(), receipt: String(i).padStart(64, "0") }));
  const ids: string[] = [];
  const token = "fixture-token-secret", linkId = "link-1";
  const seen: { url: string; link?: string; body: string | null }[] = [];
  let queries = 0, conflict = false, sessions = 0, expired = true;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await ctx.route("**/*", async r => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><body><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/bundle.js"></script></body></html>' });
    if (path === "/bundle.js") return r.fulfill({ contentType: "text/javascript", body: js });
    seen.push({ url: r.request().url(), link: r.request().headers()["x-report-link"], body: r.request().postData() });
    if (path.endsWith("/session")) {
      sessions++;
      return r.fulfill({ status: 201, json: { linkId, expiresAt: "2026-12-23T01:00:00Z" } });
    }
    if (path.endsWith("/reports")) {
      // The first write finds its session expired. The form renews it from the fragment and retries.
      if (expired) {
        expired = false;
        return r.fulfill({ status: 401, json: { code: "SESSION_REQUIRED" } });
      }
      if (conflict) return r.fulfill({ status: 409, json: { code: "REPORT_CONTENT_CHANGED", message: "변경한 내용은 접수되지 않았어요." } });
      const id = randomUUID();
      ids.push(id);
      return r.fulfill({ json: { reportId: id, receipt: r.request().headers()["x-report-receipt"], status: "received" } });
    }
    if (path.endsWith("/mine")) {
      queries++;
      await gate;
      const tickets = r.request().postData() ? r.request().postDataJSON().tickets : [];
      return r.fulfill({ json: { reports: tickets.slice(1).map((t: { reportId: string }) => ({
        id: t.reportId, status: "action_done", publicResult: "조치 완료", description: "기존 위험", taskLabel: "작업"
      })) } });
    }
    return r.fulfill({ json: { siteName: "합성", tasks: [{ key: "t", label: "작업" }] } });
  });
  await first.goto(base + "/#" + token);
  await first.getByLabel("이름", { exact: true }).waitFor({ timeout: 7500 });
  await first.evaluate(list => localStorage.setItem("safeclaw:report:link-1", JSON.stringify(list)), history);
  await first.reload();
  await second.goto(base + "/#" + token);
  const send = async (p: Page, text: string) => {
    await p.getByLabel("이름", { exact: true }).fill("합성");
    await p.getByRole("combobox", { name: /작업/ }).selectOption("t");
    await p.getByLabel("어떤 위험").fill(text);
    await button(p, "보내기").click();
  };
  await send(first, "첫 위험");
  await first.getByText(/첫 위험/).waitFor();
  expect.soft(sessions).toBe(4);
  await send(second, "둘째 위험");
  await second.getByText(/둘째 위험/).waitFor();
  release();
  await first.waitForLoadState("networkidle");
  await first.waitForTimeout(300);
  expect.soft(queries).toBeLessThanOrEqual(4);
  expect.soft(await first.getByText(/첫 위험/).count()).toBe(1);
  expect.soft(await first.getByRole("button", { name: "확인했어요" }).count()).toBe(60);
  const stored = await first.evaluate(() => JSON.stringify(localStorage));
  for (const id of ids) expect.soft(stored.includes(id)).toBe(true);
  conflict = true;
  await send(first, "수정 내용");
  await first.getByText("변경한 내용은 접수되지 않았어요.").waitFor();
  expect(await first.getByLabel("어떤 위험").inputValue()).toBe("수정 내용");
  // The token leaves the page only in the body of a session request.
  const api = seen.filter(request => new URL(request.url).pathname.startsWith("/api/"));
  expect(api.filter(request => request.url.includes(token))).toEqual([]);
  for (const request of api) {
    expect(new URL(request.url).pathname).toMatch(/^\/api\/risk-v0\/participate(?:\/(?:session|reports|mine|responses))?$/u);
    if (request.url.endsWith("/session")) expect(JSON.parse(request.body!)).toEqual({ token });
    else {
      expect(request.link).toBe(linkId);
      expect(request.body ?? "").not.toContain(token);
    }
  }
  expect(await first.evaluate(() => JSON.stringify(localStorage))).not.toContain(token);
  await ctx.close();
  const empty = await browser.newPage();
  await empty.route("**/*", r => new URL(r.request().url()).pathname === "/bundle.js"
    ? r.fulfill({ contentType: "text/javascript", body: js })
    : r.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><body><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/bundle.js"></script></body></html>' }));
  await empty.goto(base);
  await empty.getByRole("alert").filter({ hasText: "참여 링크" }).waitFor();
  expect(await empty.getByLabel("이름", { exact: true }).count()).toBe(0);
  await empty.close();
}, 120_000);

it("signs the selected organization's annex before retrying link issuance", async () => {
  const page = await browser.newPage();
  let signed = false, made = 0, expired = true;
  const writes: Record<string, unknown>[] = [];
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/api/processing-agreement", r => {
      const body = r.request().postDataJSON();
      if (expired) return r.fulfill({ status: 401, json: { ok: false } });
      writes.push(body);
      signed = true;
      return r.fulfill({ json: { ok: true, version: body.version, agreed: true } });
    });
    await p.route("**/ledger/report-links**", r => {
      if (r.request().method() === "GET") return r.fulfill({ json: { links: [] } });
      if (signed) made++;
      return signed ? r.fulfill({ json: { id: "link", token: "fixture", expiresAt: "2027-01-01" } })
        : r.fulfill({ status: 409, json: { code: "processing_agreement_required" } });
    });
  } });
  await button(page, "참여 링크 만들기").click();
  expect(await button(page, "동의하고 계속").isDisabled()).toBe(true);
  await page.getByRole("radio", { name: "대표자입니다" }).check();
  await page.getByRole("checkbox", { name: /개인정보 처리위탁/ }).check();
  await button(page, "동의하고 계속").click();
  await page.getByText("동의를 저장하지 못했어요", { exact: false }).waitFor();
  // An expired sign-in: asking for the link again picks up the current one.
  expired = false;
  await button(page, "참여 링크 만들기").click();
  await button(page, "동의하고 계속").click();
  await page.getByLabel("지금 복사할 참여 링크").waitFor();
  expect(made, "one link per agreement").toBe(1);
  expect(await page.getByLabel("지금 복사할 참여 링크").inputValue()).toMatch(/^https?:\/\/[^/]+\/participate#fixture$/u);
  expect(writes).toMatchObject([{ organizationId: scope.organizationId, signerRole: "대표자" }]);
  await page.close();
}, 90_000);

it("copies only the link on screen, and a late list does not undo a link change", async () => {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const w = window as unknown as { settle?: (ok: boolean) => void };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: () => new Promise<void>((done, fail) => { w.settle = ok => ok ? done() : fail(new Error("denied")); })
    } });
  });
  let links: { id: string; expires_at: string }[] = [], made = 0, reads = 0;
  let release!: () => void;
  const gate = new Promise<void>(done => { release = done; });
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/report-links**", async r => {
      if (r.request().method() === "DELETE") {
        links = links.filter(link => !r.request().url().includes(link.id));
        return r.fulfill({ json: {} });
      }
      if (r.request().method() === "POST") {
        const id = "link" + ++made;
        links = [{ id, expires_at: "2027-01-01T00:00:00Z" }, ...links];
        return r.fulfill({ json: { id, token: "token" + made, expiresAt: "2027-01-01T00:00:00Z" } });
      }
      const listed = [...links];
      if (!reads++) await gate;
      return r.fulfill({ json: { links: listed } });
    });
  } });
  const settle = (ok: boolean) => page.evaluate(yes => (window as unknown as { settle: (ok: boolean) => void }).settle(yes), ok);
  const address = page.getByLabel("지금 복사할 참여 링크");
  await page.locator("summary:visible").filter({ hasText: "받은 위험" }).first().click();
  await expect.poll(() => reads).toBe(1);
  await button(page, "참여 링크 만들기").click();
  await address.waitFor();
  release();
  await expect.poll(() => reads).toBe(2);
  await button(page, "링크 폐기").waitFor();

  await button(page, "링크 복사").click();
  await button(page, "참여 링크 만들기").click();
  await expect.poll(() => address.inputValue()).toMatch(/token2$/u);
  await settle(true);
  await page.waitForTimeout(200);
  expect(await page.getByText(/^복사했어요/u).count(), "the first link was copied, not this one").toBe(0);

  await button(page, "링크 복사").click();
  await settle(true);
  await page.getByText(/^복사했어요/u).waitFor();
  await button(page, "링크 복사").click();
  await settle(false);
  await page.getByText(/^자동으로 복사하지 못했어요/u).waitFor();
  expect(await address.evaluate((e: HTMLInputElement) => document.activeElement === e && e.selectionEnd! - e.selectionStart! === e.value.length)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.close();
}, 90_000);

it.each(["action_done", "worker_confirmed"])("waits for the result and preserves %s on a lost submission retry", async status => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const js = await formBundle();
  const page = await browser.newPage();
  const reportId = randomUUID();
  const requestIds: string[] = [];
  await page.route("**/*", async r => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html", body: shell });
    if (path === "/bundle.js") return r.fulfill({ contentType: "text/javascript", body: js });
    if (path.endsWith("/session")) return r.fulfill({ status: 201, json: { linkId: "link-2" } });
    if (path.endsWith("/reports")) {
      // The first reply is lost after the server stored the report. The manager finishes before the retry.
      if (requestIds.push(r.request().postDataJSON().requestId) === 1) return r.abort();
      return r.fulfill({ status: 201, json: { reportId, receipt: r.request().headers()["x-report-receipt"], status } });
    }
    if (path.endsWith("/mine")) {
      await gate;
      return r.fulfill({ json: { reports: [
        { id: reportId, status: "action_done", taskLabel: "작업", description: "발판 깨짐", publicResult: "교체했어요" }
      ] } });
    }
    return r.fulfill({ json: { siteName: "합성", tasks: [{ key: "t", label: "작업" }] } });
  });
  await page.goto("http://127.0.0.1/#fixture");
  await page.getByLabel("이름", { exact: true }).fill("합성");
  await page.getByRole("combobox", { name: /작업/ }).selectOption("t");
  await page.getByLabel("어떤 위험").fill("발판 깨짐");
  await button(page, "보내기").click();
  await page.getByRole("alert").waitFor();
  await button(page, "보내기").click();
  await page.getByText(status === "action_done" ? "조치 결과가 왔어요" : "확인을 마쳤어요").waitFor();
  const confirm = page.getByRole("button", { name: "확인했어요" });
  expect.soft(await confirm.count()).toBe(0);
  release();
  await page.getByText("조치 결과 · 교체했어요").waitFor({ timeout: 5000 });
  expect(requestIds[1]).toBe(requestIds[0]);
  expect(await page.getByText(/발판 깨짐/u).count()).toBe(1);
  expect(await page.getByText("접수했어요").count()).toBe(0);
  expect(await confirm.count()).toBe(status === "action_done" ? 1 : 0);
  if (status === "worker_confirmed") expect(await page.getByText("확인을 마쳤어요").count()).toBe(1);
  await page.close();
}, 90_000);

it("repeats an unanswered report after the page is reopened instead of sending a second one", async () => {
  const js = await formBundle();
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const sent: { requestId: string; receipt?: string }[] = [];
  await page.route("**/*", r => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html", body: shell });
    if (path === "/bundle.js") return r.fulfill({ contentType: "text/javascript", body: js });
    if (path.endsWith("/session")) return r.fulfill({ status: 201, json: { linkId: "link" } });
    if (path.endsWith("/reports")) {
      const receipt = r.request().headers()["x-report-receipt"];
      if (sent.push({ requestId: r.request().postDataJSON().requestId, receipt }) === 1) return r.abort();
      return r.fulfill({ status: 201, json: { reportId: "r" + sent.length, receipt, status: "received" } });
    }
    if (path.endsWith("/mine")) return r.fulfill({ json: { reports: [report] } });
    return r.fulfill({ json: { siteName: "현장", tasks: [{ key: "t", label: "작업" }] } });
  });
  const send = async () => {
    await page.getByLabel("이름", { exact: true }).fill("합성");
    await page.getByRole("combobox", { name: /작업/ }).selectOption("t");
    await page.getByLabel("어떤 위험").fill("발판 깨짐");
    await button(page, "보내기").click();
  };
  await page.goto("http://127.0.0.1/#fixture");
  await send();
  await page.getByRole("alert").waitFor();
  await page.reload();
  await send();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual(sent[0]);
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage))).toEqual(["safeclaw:report:link:r2"]);
  // The next report is a new one.
  await send();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2].requestId).not.toBe(sent[0].requestId);
  await page.close();
}, 90_000);

it("sends no name when the worker chooses to hide it", async () => {
  const { js, css } = await formAssets();
  expect(css).toContain("min-height");
  const page = await browser.newPage();
  const bodies: Record<string, unknown>[] = [];
  await page.route("**/*", async r => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html", body: shell.replace("<body>", "<body><style>" + css + "</style>") });
    if (path === "/bundle.js") return r.fulfill({ contentType: "text/javascript", body: js });
    if (path.endsWith("/session")) return r.fulfill({ status: 201, json: { linkId: "link-3" } });
    if (path.endsWith("/reports")) {
      bodies.push(r.request().postDataJSON());
      return r.fulfill({ status: 201, json: { reportId: randomUUID(), receipt: r.request().headers()["x-report-receipt"], status: "received" } });
    }
    return r.fulfill({ json: { siteName: "합성", tasks: [{ key: "t", label: "작업" }] } });
  });
  await page.goto("http://127.0.0.1/#fixture");
  const name = page.getByLabel("이름", { exact: true });
  const hide = page.getByRole("checkbox", { name: "이름 숨기고 보내기" });
  await name.fill("합성");
  expect(await hide.isChecked()).toBe(false);
  await page.getByText("이름은 회사의 위험성평가 기록에 남습니다.").waitFor();
  await hide.check();
  expect(await name.count()).toBe(0);
  expect(await page.getByText("이름을 숨기려면 설명에도 이름을 적지 마세요", { exact: true }).count()).toBe(1);
  await page.getByText("이름 없이 보냅니다. 회사 기록에는 익명 참여로 남습니다.").waitFor();
  // The row is a full touch target, not only the box.
  const row = await page.locator("label").filter({ hasText: "이름 숨기고 보내기" }).boundingBox();
  expect(row!.height).toBeGreaterThanOrEqual(48);
  await page.getByRole("combobox", { name: /작업/ }).selectOption("t");
  await page.getByLabel("어떤 위험").fill("발판 깨짐");
  await button(page, "보내기").click();
  await page.getByText("접수했어요").waitFor();
  expect(bodies[0]).toMatchObject({ anonymous: true, taskKey: "t", description: "발판 깨짐" });
  expect(bodies[0]).not.toHaveProperty("workerName");
  expect(JSON.stringify(bodies[0])).not.toContain("합성");
  // With the box cleared the name is required again and sent as before.
  await hide.uncheck();
  await page.getByRole("combobox", { name: /작업/ }).selectOption("t");
  await page.getByLabel("어떤 위험").fill("난간 흔들림");
  await button(page, "보내기").click();
  expect(await name.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
  expect(bodies).toHaveLength(1);
  await name.fill("합성");
  await button(page, "보내기").click();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1]).toMatchObject({ workerName: "합성" });
  expect(bodies[1].anonymous).not.toBe(true);
  await page.close();
}, 90_000);

it("lets the worker choose the kind of report and shows it in the worker's list", async () => {
  const js = await formBundle();
  const page = await browser.newPage();
  const bodies: Record<string, unknown>[] = [];
  const old = { reportId: randomUUID(), receipt: "pr_" + "a".repeat(64) };
  await page.addInitScript(ticket => localStorage.setItem("safeclaw:report:link-4:" + ticket.reportId, ticket.receipt), old);
  await page.route("**/*", async r => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html", body: shell });
    if (path === "/bundle.js") return r.fulfill({ contentType: "text/javascript", body: js });
    if (path.endsWith("/session")) return r.fulfill({ status: 201, json: { linkId: "link-4" } });
    if (path.endsWith("/reports")) {
      bodies.push(r.request().postDataJSON());
      return r.fulfill({ status: 201, json: { reportId: randomUUID(), receipt: r.request().headers()["x-report-receipt"], status: "received" } });
    }
    if (path.endsWith("/mine")) return r.fulfill({ json: { reports: [
      { id: old.reportId, status: "received", taskLabel: "작업", description: "난간 흔들림", reportKind: "suggestion" }
    ] } });
    return r.fulfill({ json: { siteName: "합성", tasks: [{ key: "t", label: "작업" }] } });
  });
  await page.goto("http://127.0.0.1/#fixture");
  await page.getByText("개선 제안 · 작업 · 난간 흔들림").waitFor();
  const kind = page.getByRole("combobox", { name: "종류" });
  expect(await kind.locator("option").allTextContents()).toEqual(["위험요인", "아차사고", "개선 제안"]);
  expect(await kind.inputValue()).toBe("hazard");
  await page.getByLabel("어떤 위험이 있나요?").waitFor();
  await kind.selectOption("suggestion");
  await page.getByLabel("무엇을 바꾸면 좋을까요?").waitFor();
  await kind.selectOption("near_miss");
  await page.getByLabel("이름", { exact: true }).fill("합성");
  await page.getByRole("combobox", { name: /작업/ }).selectOption("t");
  await page.getByLabel("어떤 일이 있었나요?").fill("지게차에 부딪힐 뻔함");
  await button(page, "보내기").click();
  await page.getByText("아차사고 · 작업 · 지게차에 부딪힐 뻔함").waitFor();
  expect(bodies).toMatchObject([{ reportKind: "near_miss", description: "지게차에 부딪힐 뻔함" }]);
  await page.close();
}, 90_000);

it("counts anonymous reports once and leaves worker participation incomplete", async () => {
  const page = await browser.newPage();
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/records**", r => r.fulfill({ json: {
      participation: ["hazard_identification", "post_control_check"].map(stage => ({
        id: stage, stage, anonymous: true, fromWorkerReport: true, method: "other",
        participant_roles: "작업자", participant_count: 1, held_at: "2026-12-23"
      })), sharing: [], tbmCards: []
    } }));
  } });
  await expect.poll(() => page.getByText("익명 제보 1건(참여자 확인 불가)", { exact: true }).count()).toBe(1);
  expect(await page.locator("[data-complete=false]").filter({ hasText: "근로자 참여" }).count()).toBeGreaterThan(0);
  expect(await page.getByTestId("risk-records").locator("p").filter({ hasText: "익명 참여" }).count()).toBe(2);
  await page.close();
}, 90_000);

it("lets the worker say the danger remains, and keeps the receipt usable when the device cannot store it", async () => {
  const { js, css } = await formAssets();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const answers: Record<string, unknown>[] = [];
  const seen: (string | undefined)[] = [];
  const reportId = randomUUID();
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await page.route("**/*", async r => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html", body: shell.replace("<body>", "<body><style>" + readFileSync("app/globals.css", "utf8") + css + "</style>") });
    if (path === "/bundle.js") return r.fulfill({ contentType: "text/javascript", body: js });
    if (path.endsWith("/session")) return r.fulfill({ status: 201, json: { linkId: "link-5" } });
    if (path.endsWith("/reports")) return r.fulfill({ status: 201, json: { reportId, receipt: r.request().headers()["x-report-receipt"], status: "received" } });
    if (path.endsWith("/mine")) {
      seen.push(r.request().headers()["x-report-receipt"]);
      return r.fulfill({ json: { reports: [{ id: reportId, status: "action_done", taskLabel: "작업", description: "발판 깨짐", publicResult: "교체했어요" }] } });
    }
    if (path.endsWith("/responses")) {
      answers.push(r.request().postDataJSON());
      return r.fulfill({ json: { reportId, status: "still_dangerous" } });
    }
    return r.fulfill({ json: { siteName: "합성", tasks: [{ key: "t", label: "작업" }] } });
  });
  await page.goto("http://127.0.0.1/#fixture");
  await page.getByLabel("이름", { exact: true }).fill("합성");
  await page.getByRole("combobox", { name: /작업/ }).selectOption("t");
  await page.getByLabel("어떤 위험").fill("발판 깨짐");
  await button(page, "보내기").click();
  const warning = page.getByRole("alert").filter({ hasText: "저장하지 못했어요" });
  await warning.waitFor();
  await button(page, "결과 새로고침").click();
  await page.getByText("조치 결과 · 교체했어요").waitFor();
  expect(seen).toEqual([expect.stringMatching(/^pr_/u)]);
  expect(await warning.count()).toBe(1);
  for (const name of ["확인했어요", "아직 위험해요"]) {
    expect((await button(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  if (process.env.WORKER_REPORT_SHOTS) await page.screenshot({ path: process.env.WORKER_REPORT_SHOTS + "/worker.png", fullPage: true });
  await button(page, "아직 위험해요").click();
  await page.getByText("아직 위험하다고 다시 알렸어요").waitFor();
  expect(answers).toEqual([{ reportId, response: "still_dangerous" }]);
  expect(await page.getByRole("button", { name: "확인했어요" }).count()).toBe(0);
  await page.close();
}, 90_000);

it("lets the manager reword the hazard, decline with a reason, and see a report that came back", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const writes: Record<string, unknown>[] = [];
  const time = "2026-12-12T01:00:00Z";
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await counted(p, 3);
    await p.route("**/ledger/worker-reports**", r => {
      if (r.request().method() === "GET") return r.fulfill({ json: { reports: [
        { ...report, id: "a", createdAt: time }, { ...report, id: "b", description: "난간 흔들림", createdAt: time },
        { ...report, id: "c", description: "바닥 미끄러움", status: "still_dangerous", createdAt: time, acceptedAt: time, actionDoneAt: time,
          measure: "미끄럼 방지", dueOn: "2026-12-26", publicResult: "붙였어요" }
      ] } });
      const body = r.request().postDataJSON();
      writes.push(body);
      const id = new URL(r.request().url()).pathname.split("/").at(-1);
      return r.fulfill({ json: { report: body.action === "dismiss"
        ? { ...report, id, description: "난간 흔들림", createdAt: time, status: "dismissed", declineReason: body.reason }
        : { ...report, id, createdAt: time, status: "accepted", cycleId: scope.cycleId, acceptedAt: time, measure: body.measure, dueOn: body.dueOn } } });
    });
  } });
  const summary = page.locator("summary:visible").filter({ hasText: "받은 위험" }).first();
  await expect.poll(() => summary.textContent()).toMatch(/받은 위험\s*3/u);
  await summary.click();
  const block = (text: string) => page.locator("article").filter({ hasText: "제보자 합성" }).filter({ hasText: text });
  await block("바닥 미끄러움").getByText(/아직 위험하다고 답했어요/u).waitFor();
  const hazard = block("발판 깨짐").getByLabel("평가표에 넣을 위험");
  expect(await hazard.inputValue()).toBe("발판 깨짐");
  if (process.env.WORKER_REPORT_SHOTS) {
    await block("난간 흔들림").locator("summary").click();
    for (const [name, width] of [["pc", 1280], ["mobile", 390]] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator("details").filter({ has: hazard }).first().screenshot({ path: process.env.WORKER_REPORT_SHOTS + "/inbox-" + name + ".png" });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await block("난간 흔들림").locator("summary").click();
  }
  await hazard.fill("하역장 발판 깨짐");
  await block("발판 깨짐").getByLabel("조치 내용").fill("교체");
  await block("발판 깨짐").getByLabel("기한").fill("2026-12-26");
  await block("발판 깨짐").getByRole("button", { name: "평가표에 넣기" }).click();
  await expect.poll(() => writes.length).toBe(1);
  await block("난간 흔들림").locator("summary").click();
  await block("난간 흔들림").getByLabel("작업자에게 보일 사유").fill("이미 평가표에 있어요");
  await block("난간 흔들림").getByRole("button", { name: "반영 안 함으로 남기기" }).click();
  await block("난간 흔들림").getByText("반영하지 않은 사유 · 이미 평가표에 있어요").waitFor();
  expect(writes).toMatchObject([
    { action: "accept", hazard: "하역장 발판 깨짐", measure: "교체", dueOn: "2026-12-26" }, { action: "dismiss", reason: "이미 평가표에 있어요" }
  ]);
  expect(await summary.textContent()).toMatch(/받은 위험\s*1/u);
  await page.close();
}, 90_000);

it("keeps half-written answers when the inbox is folded and opened again", async () => {
  const page = await browser.newPage();
  const time = "2026-12-12T01:00:00Z";
  let waiting = 2;
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await manager(p);
    await p.route("**/ledger/cycles?**", r => r.fulfill({ json: {
      cycles: [{ id: scope.cycleId, cycle_label: "합성 회차", status: "draft", assessment_type: "initial" }], waitingReports: waiting
    } }));
    await p.route("**/ledger/worker-reports**", r => r.fulfill({ json: { reports: [
      { ...report, id: "a", createdAt: time }, { ...report, id: "b", description: "난간 흔들림", createdAt: time }
    ] } }));
  } });
  const summary = page.locator("summary:visible").filter({ hasText: "받은 위험" }).first();
  await summary.click();
  const block = (text: string) => page.locator("article").filter({ hasText: "제보자 합성" }).filter({ hasText: text });
  await block("발판 깨짐").getByLabel("평가표에 넣을 위험").fill("하역장 발판 깨짐");
  await block("발판 깨짐").getByLabel("조치 내용").fill("교체");
  await block("발판 깨짐").getByLabel("기한").fill("2026-12-26");
  await block("난간 흔들림").locator("summary").click();
  await block("난간 흔들림").getByLabel("작업자에게 보일 사유").fill("이미 평가표에 있어요");
  // A report arrives while the inbox is folded: the badge must follow the new count.
  waiting = 3;
  await summary.click();
  await expect.poll(() => summary.textContent()).toMatch(/받은 위험\s*3/u);
  expect(await page.getByLabel("조치 내용").first().isVisible()).toBe(false);
  // Half-written answers still count as unsaved while folded.
  const asked: string[] = [];
  page.on("dialog", dialog => { asked.push(dialog.message()); void dialog.dismiss(); });
  await page.getByTestId("cycle-select").dispatchEvent("change");
  await expect.poll(() => asked.length).toBe(1);
  const reload = page.waitForResponse(r => r.url().includes("/ledger/worker-reports") && r.request().method() === "GET");
  await summary.click();
  await reload;
  await expect.poll(() => summary.textContent()).toMatch(/받은 위험\s*2/u);
  expect(await block("발판 깨짐").getByLabel("평가표에 넣을 위험").inputValue()).toBe("하역장 발판 깨짐");
  expect(await block("발판 깨짐").getByLabel("조치 내용").inputValue()).toBe("교체");
  expect(await block("발판 깨짐").getByLabel("기한").inputValue()).toBe("2026-12-26");
  expect(await block("난간 흔들림").getByLabel("작업자에게 보일 사유").inputValue()).toBe("이미 평가표에 있어요");
  await page.close();
}, 90_000);

it.each([[true, 0], [false, 1]])("counts participation in a first-time cycle only with a named report (anonymous %s)", async (anonymous, shown) => {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  // The helper ends on a step that a first-time cycle names differently; the wait below is the real check.
  await openCycle(page, assets ??= await memberBundle(), { connectLedger: async p => {
    await p.route("**/ledger/worker-reports**", r => r.fulfill({ json: { reports: [] } }));
    await p.route("**/ledger/assessments?**", r => r.fulfill({ json: {
      cycle: { id: scope.cycleId, cycle_label: "합성 회차", assessment_type: "initial", status: "draft" }, bindings: [], scales: [],
      assessments: [{ id: "row0", firstTime: true, fields: { process: "정리", hazard: "선반 낙하", controlMeasure: "통로 확보", owner: "반장" }, scale: { riskLevel: "낮음" }, acceptable: "yes" }]
    } }));
    await p.route("**/ledger/records**", r => r.fulfill({ json: { participation: [{
      id: "p", note: "", stage: "hazard_identification", method: "other", method_detail: "근로자 제보", held_at: "2026-12-13",
      participant_count: 1, fromWorkerReport: true, anonymous
    }], sharing: [], tbmCards: [] } }));
  } }).catch(() => undefined);
  await button(page, "확정하고 엑셀 받기").waitFor();
  await expect.poll(() => page.getByText("직원과 함께 본 기록을 저장했어요.").count()).toBe(shown);
  await page.close();
}, 90_000);
