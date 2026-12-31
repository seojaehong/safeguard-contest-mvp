import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { workerReports } from "@/lib/risk-v0/worker-reports";
import type { WorkspaceDatabase } from "@/lib/supabase-admin";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";
import { button, disclosure, memberBundle } from "./helpers/launch-ux-d-page";

const origin = "http://127.0.0.1";
const today = "2026-12-31";
const late = "2026-12-27";
type Cycle = { cycleId: string; cycleLabel: string };
type Task = Cycle & {
  kind: "worker_reports" | "overdue_actions" | "open_cycle" | "share_result";
  count?: number;
  confirmed?: boolean;
};
type Json = Record<string, unknown>;

afterEach(() => { vi.restoreAllMocks(); });

function fixture() {
  const owner = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const tenant = { organization_id: scope.organizationId, site_id: scope.siteId };
  const tickets: Json[] = [];
  const writes: string[] = [];
  // Only the PostgREST transport is synthetic. Apply the real counter's filters and exact count.
  const reports = workerReports(createClient<WorkspaceDatabase>("https://offline.invalid", "fixture", {
    auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const req = new Request(input, init);
      const url = new URL(req.url);
      if (!["GET", "HEAD"].includes(req.method)) writes.push(req.method + " " + url.pathname);
      if (url.pathname !== "/rest/v1/ra_worker_reports" || writes.length) return new Response(null, { status: 400 });
      const rows = tickets.filter(row => [...url.searchParams].every(([key, value]) => {
        if (value.startsWith("eq.")) return row[key] === value.slice(3);
        if (value.startsWith("in.(")) return value.slice(4, -1).replaceAll('"', "").split(",").includes(String(row[key]));
        return ["select", "limit", "offset", "order"].includes(key);
      }));
      const headers = { "content-range": (rows.length ? "0-" + (rows.length - 1) : "*") + "/" + rows.length };
      return req.method === "HEAD" ? new Response(null, { headers }) : Response.json(rows, { headers });
    } },
  }));
  const ledger = memoryLedger([{ id: scope.organizationId, name: "합성 조직", owner_id: owner }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: "합성 현장" }]);
  const files = memoryRiskFileStore(origin);
  const service = createLedgerService({ store: ledger.store, scopeReader: ledger.reader, files: files.store,
    runJob: fakeWorker(files), newId: randomUUID, today: () => today, qualityPolicy: "reason" });
  const api = (method: string, path: string, body: Json = {}, query = new URLSearchParams()) =>
    handleLedgerApi(service, owner, { method, segments: path.split("/"), body, query }, { reports });

  async function post(path: string, body: Json) {
    const res = await api("POST", path, { ...scope, ...body });
    expect(res.status, path + " " + JSON.stringify(res.body)).toBe(path === "confirm" ? 200 : 201);
    return res.body;
  }
  async function cycle(cycleLabel: string, created: number) {
    const res = await post("cycles", { cycleLabel, assessmentType: "regular" });
    const cycleId = (res.cycle as { id: string }).id;
    const list = ledger.tables.cycles;
    list.find(c => c.id === cycleId)!.created_at = `2026-12-${created}T00:00:00Z`;
    // Model a list ordered by creation date, independently of confirmation date.
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { cycleId, cycleLabel };
  }
  async function confirm(c: Cycle, day: number) {
    await post("confirm", { cycleId: c.cycleId, measuresCompletedOn: "2026-12-20",
      confirmedByName: "합성 확인자", overrideReason: "합성 회차 확인" });
    ledger.tables.cycles.find(row => row.id === c.cycleId)!.confirmed_at = `2026-12-${day}T04:00:00Z`;
  }
  async function row(c: Cycle, hazard: string, due?: string) {
    const res = await post("assessments", { cycleId: c.cycleId, fields: {
      process: "하역", hazard, controlMeasure: "통로 확보", owner: "반장", due,
    }, scale: { riskLevel: "중" } });
    return String(res.assessmentId);
  }
  async function action(c: Cycle, measure: string, dueOn = late) {
    const assessmentId = await row(c, measure + " 필요");
    const res = await post("actions", { assessmentId, measure, dueOn, owner: "반장", controlStage: "engineering" });
    return (res.action as { id: string }).id;
  }
  async function mixed(c: Cycle) {
    await action(c, "발판 보강");
    await row(c, "운반대 충돌", late);
    await row(c, "선반 낙하", "2026.12.28");
  }
  function waiting() {
    for (const status of ["received", "still_dangerous", "accepted", "dismissed", "action_done", "worker_confirmed"]) {
      tickets.push({ ...tenant, id: randomUUID(), status });
    }
    tickets.push({ ...tenant, site_id: randomUUID(), id: randomUUID(), status: "received" });
  }
  async function quality(c: Cycle) {
    const res = await api("GET", "quality", {}, new URLSearchParams({ ...scope, cycleId: c.cycleId }));
    expect(res.status).toBe(200);
    return res.body.findings as { ruleId: string; target: { kind: string } }[];
  }
  const snapshot = () => structuredClone({ ledger: ledger.tables, tickets, writes });
  async function cycles(flag?: string) {
    const query = new URLSearchParams(scope);
    if (flag !== undefined) query.set("today", flag);
    const before = snapshot();
    const res = await api("GET", "cycles", {}, query);
    expect(res.status).toBe(200);
    expect(snapshot(), "GET cycles must be read-only").toStrictEqual(before);
    return res.body;
  }
  return { scope, owner, ledger, api, post, cycle, confirm, row, action, mixed, waiting, quality, cycles };
}

describe("GET ledger/cycles", () => {
  it("S1 받은 위험 → 확정·초안 조치 → 이어서 → 공유 순서와 회차별 RQ-R08 건수", async () => {
    const f = fixture();
    const draft = await f.cycle("작업 중", 19);
    const final = await f.cycle("확정본", 15);
    await f.mixed(draft);
    await f.mixed(final);
    await f.confirm(final, 26);
    f.waiting();
    const draftLate = (await f.quality(draft)).filter(x => x.ruleId === "RQ-R08");
    const findings = await f.quality(final);
    const finalLate = findings.filter(x => x.ruleId === "RQ-R08");
    for (const group of [draftLate, finalLate]) {
      expect(group.map(x => x.target.kind).sort()).toEqual(["action", "row", "row"]);
    }
    expect(findings.some(x => x.ruleId === "RQ-S02")).toBe(true);
    const base = await f.cycles();
    expect(base.waitingReports).toBe(2);
    const result = await f.cycles("1");
    expect(result.cycles).toEqual(base.cycles);
    expect(result.waitingReports).toBe(base.waitingReports);
    expect(result.todayTasks).toMatchObject([
      { kind: "worker_reports", ...draft, count: result.waitingReports },
      { kind: "overdue_actions", ...final, count: finalLate.filter(x => x.target.kind === "action").length },
      { kind: "overdue_actions", ...draft, count: draftLate.length },
      { kind: "open_cycle", ...draft },
      { kind: "share_result", ...final },
    ]);
    expect((result.todayTasks as Task[])[0].confirmed).not.toBe(true);
  });

  it("S2 초안이 없으면 생성일과 반대로 마지막에 확정한 회차만 가리킨다", async () => {
    const f = fixture();
    const latest = await f.cycle("먼저 만든 표", 12);
    const older = await f.cycle("나중에 만든 표", 18);
    await f.action(older, "이전 조치");
    await f.confirm(older, 23);
    await f.action(latest, "마지막 조치");
    await f.confirm(latest, 29);
    f.waiting();
    const result = await f.cycles("1");
    expect(result.waitingReports).toBe(2);
    expect(result.todayTasks).toMatchObject([
      { kind: "worker_reports", ...latest, count: 2, confirmed: true },
      { kind: "overdue_actions", ...latest, count: 1 },
      { kind: "share_result", ...latest },
    ]);
  });

  it("S3 빈 초안을 건너뛰어 행이 있는 최신 초안 하나만 이어서 연다", async () => {
    const f = fixture();
    await f.row(await f.cycle("이전 초안", 11), "통로 장애물");
    const latest = await f.cycle("이어서 쓸 표", 15);
    await f.row(latest, "추락");
    await f.cycle("비어 있는 표", 19);
    expect((await f.cycles("1")).todayTasks).toMatchObject([{ kind: "open_cycle", ...latest }]);
  });

  it("S4 완료·오늘·미래 기한과 확정 평가행은 빼고 결과 공유 뒤에는 빈 배열을 준다", async () => {
    const f = fixture();
    const old = await f.cycle("공유하지 않은 이전 표", 11);
    await f.action(old, "이전 회차에 남은 조치");
    await f.confirm(old, 23);
    const c = await f.cycle("공유한 표", 14);
    const actionId = await f.action(c, "완료한 조치");
    await f.post("action-events", { actionId, toStatus: "in_progress" });
    await f.post("action-events", { actionId, toStatus: "evidence_submitted", evidenceRefs: ["합성 사진"] });
    await f.post("action-events", { actionId, toStatus: "effect_verified", checkedOn: late, checkedBy: "반장" });
    await f.action(c, "오늘 조치", today);
    await f.action(c, "예정 조치", "2027-01-01");
    await f.row(c, "평가행에만 기한이 있는 위험", late);
    await f.confirm(c, 29);
    await f.post("sharing", { cycleId: c.cycleId, timing: "after", method: "posting",
      sharedAt: today, audience: "하역반", resultConfirmed: true });
    await f.cycle("빈 초안", 30);
    const findings = await f.quality(c);
    expect(findings.some(x => x.ruleId === "RQ-S02")).toBe(false);
    expect(findings.filter(x => x.ruleId === "RQ-R08").map(x => x.target.kind)).toEqual(["row"]);
    const result = await f.cycles("1");
    expect(result.waitingReports).toBe(0);
    expect(result.todayTasks).toEqual([]);
  });

  it("S5 today 생략·0이면 회차와 대기 수만 유지한다", async () => {
    const f = fixture();
    const draft = await f.cycle("초안", 11);
    await f.row(draft, "충돌");
    f.waiting();
    for (const flag of [undefined, "0"]) {
      const result = await f.cycles(flag);
      expect(result).toMatchObject({ cycles: [{ id: draft.cycleId }], waitingReports: 2 });
      expect(result).not.toHaveProperty("todayTasks");
    }
  });

  it("S6 회차가 없으면 받은 위험이 있어도 필드가 없다", async () => {
    const f = fixture();
    f.waiting();
    const result = await f.cycles("1");
    expect(result).toMatchObject({ cycles: [], waitingReports: 2 });
    expect(result).not.toHaveProperty("todayTasks");
  });

  it("S7 조치 조회 실패 시 일부 할 일도 내보내지 않고 기존 응답을 유지한다", async () => {
    const f = fixture();
    await f.mixed(await f.cycle("초안", 12));
    f.waiting();
    const base = await f.cycles();
    expect(base.waitingReports).toBe(2);
    const failed = vi.spyOn(f.ledger.store, "listActions").mockRejectedValue(new Error("Offline action read failed"));
    const result = await f.cycles("1");
    expect(result).not.toHaveProperty("todayTasks");
    expect(result.cycles).toEqual(base.cycles);
    expect(result.waitingReports).toBe(base.waitingReports);
    expect(failed, "조치 조회까지 도달해야 실패 처리를 검증할 수 있습니다.").toHaveBeenCalled();
  });

  it("S8 행이 있는 가장 최근 초안의 기한 지난 조치만 세고 반복 조회로 회차·평가행·조치·기록을 바꾸지 않는다", async () => {
    const f = fixture();
    const first = await f.cycle("첫 초안", 10);
    const second = await f.cycle("둘째 초안", 15);
    await f.action(first, "난간 고정");
    await f.row(second, "발판 파손", late);
    await f.cycle("빈 초안", 19);
    f.waiting();
    const result = await f.cycles("1");
    expect(await f.cycles("1")).toStrictEqual(result);
    expect(result.todayTasks).toMatchObject([
      { kind: "worker_reports", count: 2 },
      { kind: "overdue_actions", ...second, count: 1 },
      { kind: "open_cycle", ...second },
    ]);
    expect(result.todayTasks).not.toContainEqual(
      expect.objectContaining({ kind: "overdue_actions", cycleId: first.cycleId }),
    );
  });
});

const startTitle = "어떻게 시작할까요?";
const names = {
  worker_reports: ["받은 위험 2건이 답을 기다려요", "받은 위험 보기"],
  overdue_actions: ["기한 지난 조치 1건이 있어요", "조치 확인하기"],
  open_cycle: ["하던 평가표를 이어서 할까요?", "이어서 하기"],
  share_result: ["결과를 알린 기록을 채워 주세요", "공유 기록 남기기"],
} as const;
const visibleText = (root: Page | Locator, text: string | RegExp) =>
  root.getByText(text, { exact: true }).filter({ visible: true });
const firstTime = (p: Page) => button(p, /^처음 만들어요/u);
const excel = (p: Page) => button(p, /내 엑셀/u);
const saved = (p: Page) => disclosure(p, /^저장한 평가표 열기$/u);
const step = (p: Page, name: RegExp) =>
  p.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name });
const card = (p: Page) => p.getByTestId("today-task");
const noCard = async (p: Page) => {
  expect(await card(p).count()).toBe(0);
  for (const [title] of Object.values(names)) expect(await visibleText(p, title).count()).toBe(0);
};
async function chooseSaved(p: Page, c: Cycle) {
  await saved(p).click();
  await p.getByRole("combobox", { name: /^(회차|평가표)$/u }).selectOption(c.cycleId);
  await p.getByRole("heading", { name: "평가표 확인", exact: true }).waitFor();
  await visibleText(p, /운반대 충돌/u).first().waitFor();
}
async function fits(p: Page) {
  await p.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const bounds = await card(p).evaluate(el => {
    const box = el.getBoundingClientRect();
    return { left: box.left, right: box.right, overflow: el.scrollWidth - el.clientWidth };
  });
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(390);
  expect(bounds.overflow).toBeLessThanOrEqual(0);
}

describe("위험성평가 시작 화면", () => {
  let browser: Browser;
  let assets: Awaited<ReturnType<typeof memberBundle>>;
  let p: Page;
  let errors: string[];
  beforeAll(async () => {
    [assets, browser] = await Promise.all([memberBundle(), chromium.launch()]);
  }, 120_000);
  beforeEach(async () => {
    p = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: "Asia/Seoul", serviceWorkers: "block" });
    p.setDefaultTimeout(10_000);
    p.setDefaultNavigationTimeout(30_000);
    errors = [];
    p.on("pageerror", e => errors.push(e.message));
  });
  afterEach(async () => {
    await p?.close();
    expect(errors).toEqual([]);
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 60_000);

  async function start(mode: "all" | "absent" | "empty" | "guest" | "share" = "all") {
    const f = fixture();
    const draft = await f.cycle("하역 초안", 18);
    const final = await f.cycle("창고 확정본", 12);
    const other = await f.cycle("이전 확정본", 20);
    await f.row(other, "별도 회차의 위험");
    await f.confirm(other, 22);
    await f.row(draft, "운반대 충돌");
    await f.action(final, "창고 선반 고정");
    await f.confirm(final, 28);
    const reports = ["발판 깨짐", "난간 흔들림"].map((description, i) => ({
      id: "r" + i, description, status: "received", taskLabel: "하역", workerName: "합성", createdAt: "2026-12-30T01:00:00Z",
    }));
    const tasks: Task[] = [
      { kind: "worker_reports", ...draft, count: 2 },
      { kind: "overdue_actions", ...final, count: 1 },
      { kind: "open_cycle", ...draft },
      { kind: "share_result", ...final },
    ];
    const reply: { tasks?: Task[]; status: number } = { status: 200, tasks:
      mode === "absent" ? undefined : mode === "empty" ? [] : mode === "share" ? [tasks[3]] : tasks };
    const requests: string[] = [];
    const lists: URLSearchParams[] = [];
    await p.clock.setFixedTime(new Date(today + "T02:00:00Z"));
    await p.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      const path = url.pathname;
      switch (path) {
        case "/": return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></html>' });
        case "/app.js": return route.fulfill({ contentType: "text/javascript", body: assets.js });
        case "/app.css": return route.fulfill({ contentType: "text/css", body: assets.css });
        case "/fixture-session": return route.fulfill({ json: { access_token: "synthetic-token", refresh_token: "fixture",
          expires_at: 4102444800, user: { id: f.owner, aud: "authenticated", email: "member@example.test",
            user_metadata: { full_name: "합성 담당자" }, app_metadata: {} } } });
        case "/api/operator-session": return route.fulfill({ status: 204 });
        case "/api/risk-v0/usage":
        case "/api/risk-v0/ledger/usage": return route.fulfill({ json: {} });
      }
      if (/^\/fonts\/[\w-]+\.ttf$/u.test(path) || path === "/brand/ClawMark.svg") return route.fulfill({ path: "public" + path });
      if (!path.startsWith("/api/")) return route.abort();
      const action = path.replace(/^\/api\/risk-v0\/ledger\//u, "");
      requests.push(req.method() + " " + action);
      if (mode === "guest") return route.fulfill({ status: 401, json: {} });
      if (action === "cycles" && req.method() === "GET") {
        lists.push(url.searchParams);
        if (reply.status !== 200) return route.fulfill({ status: reply.status, json: { message: "목록을 읽지 못했어요." } });
        // Supply the agreed response independently of the unimplemented server feature.
        return route.fulfill({ json: { cycles: f.ledger.tables.cycles, waitingReports: mode === "share" ? 0 : reports.length,
          todayTasks: reply.tasks } });
      }
      if (action === "worker-reports") return route.fulfill({ json: { reports } });
      if (action === "report-links") return route.fulfill({ json: { links: [] } });
      const res = await f.api(req.method(), action, req.postData() ? req.postDataJSON() : {}, url.searchParams);
      return route.fulfill({ status: res.status, json: res.body });
    });
    await p.goto(origin + (mode === "guest" ? "/#guest" : "/#workspace-resume"));
    await visibleText(p, startTitle).waitFor();
    await p.waitForLoadState("networkidle");
    if (mode !== "guest") {
      expect(lists.length).toBeGreaterThan(0);
      expect(Object.fromEntries(lists[0])).toMatchObject(f.scope);
      await saved(p).waitFor();
    }
    return { draft, final, tasks, requests, lists, reply };
  }

  it("U1 회원은 최초 회차 요청 한 번에 today=1을 보낸다", async () => {
    const { requests, lists } = await start();
    expect(requests).toEqual(["GET context", "GET cycles"]);
    expect(lists[0].getAll("today")).toEqual(["1"]);
  });

  it.each(["absent", "empty"] as const)("U2 카드 없음 · %s 응답에서도 두 시작 카드와 저장 목록이 동작한다", async mode => {
    const { draft, requests } = await start(mode);
    await noCard(p);
    expect(await firstTime(p).isEnabled()).toBe(true);
    expect(await excel(p).isEnabled()).toBe(true);
    expect(requests).toEqual(["GET context", "GET cycles"]);
    await chooseSaved(p, draft);
    await noCard(p);
  });

  it("U3 카드 없음 · 비회원은 로그인 안내만 보고 원장을 요청하지 않는다", async () => {
    const { requests } = await start("guest");
    await visibleText(p, /로그인하면 고른 내용을/u).waitFor();
    await noCard(p);
    expect(requests).toEqual([]);
  });

  it("U4 카드 없음 · 필드를 받은 적 없으면 회차를 열고 돌아와도 요청이 늘지 않는다", async () => {
    const { draft, requests } = await start("absent");
    await chooseSaved(p, draft);
    await step(p, /^확정·내려받기/u).click();
    await visibleText(p, /받은 위험.*근로자 참여 링크/u).first().waitFor();
    await expect.poll(() => requests.filter(r => r === "GET cycles").length).toBe(2);
    await step(p, /^시작하기/u).click();
    await visibleText(p, startTitle).waitFor();
    await p.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await p.waitForLoadState("networkidle");
    await noCard(p);
    // The finish page already refreshes the waiting count once.
    expect(requests.slice().sort()).toEqual(["context", "cycles", "assessments", "scales", "quality",
      "actions", "records", "decisions", "cycles"].map(path => "GET " + path).sort());
  });

  const more = () => visibleText(card(p), "다른 할 일 3개");
  async function openTask(kind: Task["kind"]) {
    expect(await card(p).isVisible(), "회원 시작 화면의 today-task 카드").toBe(true);
    if (kind !== "worker_reports" && await more().isVisible()) await more().click();
    const [title, label] = names[kind];
    await visibleText(card(p), title).waitFor();
    await button(card(p), label).click();
  }

  it("U5 첫 할 일의 제목·까닭·단추와 다른 할 일 3개 접힘, 문체와 390px 폭", async () => {
    const { draft, requests } = await start();
    const panel = card(p);
    expect(await panel.isVisible(), "회원 시작 화면의 today-task 카드").toBe(true);
    const box = (await panel.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await visibleText(p, startTitle).boundingBox())!.y);
    const [[title, label], ...others] = Object.values(names);
    expect(await visibleText(panel, title).count()).toBe(1);
    expect(await button(panel, label).isVisible()).toBe(true);
    expect(await more().isVisible()).toBe(true);
    for (const [heading, name] of others) {
      expect(await visibleText(panel, heading).count()).toBe(0);
      expect(await button(panel, name).isVisible()).toBe(false);
    }
    const reason = (await panel.innerText()).replace(title, "").replace(label, "").replace("다른 할 일 3개", "")
      .replace(/오늘(?:의)? 할 일(?: 한 가지)?/gu, "").replace(draft.cycleLabel, "");
    expect(reason, "제목·회차·단추 밖에 보이는 까닭").toMatch(/[가-힣]+요[.!?]?/u);
    await fits(p);
    await more().click();
    for (const [heading, name] of others) {
      expect(await visibleText(panel, heading).count()).toBe(1);
      expect(await button(panel, name).isVisible()).toBe(true);
    }
    expect(await panel.innerText()).not.toMatch(/적법|이행됨|감독\s*통과|(?:합니다|됩니다|십시오|입니다)[.!?]?($|\s)/u);
    await fits(p);
    expect(requests).toEqual(["GET context", "GET cycles"]);
  });

  it("U6 받은 위험 보기 → 지정한 초안의 받은 위험함", async () => {
    await start();
    await openTask("worker_reports");
    await visibleText(p, /합성 현장 · 하역 초안/u).waitFor();
    await visibleText(p, "발판 깨짐").first().waitFor();
    await button(p, "제보 새로고침").waitFor();
    await noCard(p);
  });

  it("U7 조치 확인하기 → 지정한 확정 회차의 조치 칸", async () => {
    await start();
    await openTask("overdue_actions");
    const actions = p.getByTestId("risk-actions");
    await actions.waitFor();
    await visibleText(actions, /창고 선반 고정/u).first().waitFor();
    await noCard(p);
  });

  it("U8 이어서 하기 → 저장 목록에서 같은 초안을 열었을 때와 같은 자리", async () => {
    const { draft } = await start();
    expect(await card(p).isVisible(), "저장 목록과 함께 보이는 today-task 카드").toBe(true);
    await chooseSaved(p, draft);
    await noCard(p);
    const headings = () => p.getByRole("heading").allInnerTexts();
    const fromList = await headings();
    await p.reload({ waitUntil: "networkidle" });
    await openTask("open_cycle");
    await visibleText(p, /운반대 충돌/u).first().waitFor();
    await expect.poll(headings).toEqual(fromList);
    await noCard(p);
  });

  it("U9 공유 기록 남기기 → 지정한 확정 회차의 결과 공유 입력칸", async () => {
    await start();
    await openTask("share_result");
    await visibleText(p, /합성 현장 · 창고 확정본/u).waitFor();
    await visibleText(p, "결과 공유 기록하기").waitFor();
    await button(p, "공유 기록 저장").waitFor();
    expect(await p.getByLabel("대상(직무·부서)", { exact: true }).filter({ visible: true }).isEditable()).toBe(true);
    await noCard(p);
  });

  it.each(["처음 만들어요", "내 엑셀"])("U10 카드와 함께 있던 %s 선택 후에는 카드가 없다", async choice => {
    await start();
    expect(await card(p).isVisible(), "선택 전 today-task 카드").toBe(true);
    if (choice === "처음 만들어요") {
      await firstTime(p).click();
      await p.getByRole("searchbox", { name: "업종 검색" }).waitFor();
    } else {
      await excel(p).click();
      await visibleText(p, /엑셀 파일을 여기로/u).waitFor();
    }
    await noCard(p);
  });

  it.each(["새 항목", "필드 생략", "HTTP 503"])("U11 공유 저장 후 시작으로 돌아와 다시 읽기 · %s", async outcome => {
    const { tasks, reply, lists } = await start("share");
    await openTask("share_result");
    await button(p, "공유 기록 저장").waitFor();
    await noCard(p);
    await p.getByLabel("대상(직무·부서)", { exact: true }).filter({ visible: true }).fill("하역반");
    await p.getByRole("checkbox", { name: /유해·위험 요인, 위험성 수준, 개선대책, 이행 결과/u }).check();
    const [savedRecord] = await Promise.all([p.waitForResponse("**/ledger/sharing"), button(p, "공유 기록 저장").click()]);
    expect(savedRecord.status()).toBe(201);
    await savedRecord.finished();
    await p.waitForLoadState("networkidle");
    const beforeReturn = lists.length;
    reply.tasks = outcome === "새 항목" ? [tasks[2]] : undefined;
    reply.status = outcome === "HTTP 503" ? 503 : 200;
    const refreshed = p.waitForResponse(r => {
      const url = new URL(r.url());
      return url.pathname.endsWith("/ledger/cycles") && url.searchParams.get("today") === "1";
    });
    const [response] = await Promise.all([refreshed, step(p, /^시작하기/u).click()]);
    expect(response.status()).toBe(reply.status);
    await response.finished();
    expect(lists.length).toBeGreaterThan(beforeReturn);
    await visibleText(p, startTitle).waitFor();
    if (outcome === "새 항목") {
      await visibleText(card(p), names.open_cycle[0]).waitFor();
      expect(await button(card(p), names.open_cycle[1]).isVisible()).toBe(true);
    } else {
      await card(p).waitFor({ state: "detached" });
      await noCard(p);
    }
    expect(await visibleText(p, names.share_result[0]).count()).toBe(0);
    expect(await button(p, names.share_result[1]).isVisible()).toBe(false);
  });
});
