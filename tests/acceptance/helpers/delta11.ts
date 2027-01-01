import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, expect } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { memoryLedger } from "../../helpers/risk-ledger-fakes";
import { snapshotClient } from "./batch-snapshot";
import { button, disclosure, memberBundle } from "./launch-ux-d-page";
import { walkXlsxEngine, xlsxMime } from "./delta11-xlsx-engine";

export { button, disclosure, xlsxMime };
export type Json = Record<string, unknown>;
export type Preview = { key: string; job: string; hazard: string; controlMeasure: string };
export type Row = { id: string; fields: Record<string, string>; acceptable: string; scale: Record<string, unknown> };
export const day = "2026-12-24";
export const initialTime = "2026-12-24T14:58:00Z";
export const member = "QA 김담당";
export const due = "2027-01-07";
export const origin = "http://127.0.0.1";
export const oldKey = "safeclaw:first-time-carry";
export const restaurant = { business: "91002", typeId: "korean", jobs: [], presence: {} };
export const direct = { ...restaurant, customOnly: true, customJob: "합성 표찰 붙이기" };
export const defaults = { owner: member, due, conductedFrom: day, personInCharge: member };
export const title = (p: Page, name: string | RegExp) => p.getByRole("heading", { name, exact: true });
export const field = (p: Page, name: string | RegExp) => p.getByLabel(name, { exact: true }).filter({ visible: true });
export const words = (p: Page, value: string | RegExp) => p.getByText(value, { exact: true }).filter({ visible: true });
export const nav = (p: Page) => p.getByRole("navigation", { name: "위험성평가 진행 단계" });
export const site = (p: Page) => p.getByRole("combobox", { name: "지금 사업장" });
export const rowCard = (p: Page, hazard: string) => p.getByRole("article").getByRole("button").filter({ hasText: hazard });
export const proposal = (p: Page) => title(p, /^위험 \d+개를 담았어요$/);
export const confirm = "확정하고 엑셀 받기";
export const draft = "초안 엑셀 받기";

let engine: ReturnType<typeof walkXlsxEngine>;
export function fixture(reference = snapshotClient(), startEmpty = false) {
  const user = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const second = { organizationId: scope.organizationId, siteId: randomUUID() };
  const organizations: { id: string; name: string; owner_id: string }[] = startEmpty ? [] : [{ id: scope.organizationId, name: "QA 회사", owner_id: user }];
  const sites: { id: string; organization_id: string; name: string; created_at?: string }[] = startEmpty ? [] : [
    { id: scope.siteId, organization_id: scope.organizationId, name: "QA 첫 사업장", created_at: "2026-12-01T00:00:00Z" },
    { id: second.siteId, organization_id: scope.organizationId, name: "QA 둘째 사업장", created_at: "2026-12-02T00:00:00Z" },
  ];
  const db = memoryLedger(organizations, sites);
  db.store.sitesOf = async ids => sites.filter(item => ids.includes(item.organization_id)).sort((a, b) =>
    (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));
  const files = memoryRiskFileStore(origin);
  const extras = { enabled: true, allIndustries: true, hazards: supabaseHazardSuggestionReader(reference.client) };
  const deps: Parameters<typeof createLedgerService>[0] = {
    store: db.store, files: files.store, scopeReader: db.reader, runJob: (engine ??= walkXlsxEngine()).worker(files, []),
    today: () => day, newId: randomUUID, qualityPolicy: "reason",
    workspace: {
      async createOrganization(ownerId, name, id = scope.organizationId) {
        if (!organizations.some(org => org.id === id)) organizations.push({ id, name, owner_id: ownerId });
      },
      async createSite(organizationId, name, id = scope.siteId) {
        if (!sites.some(item => item.id === id)) sites.push({ id, organization_id: organizationId, name, created_at: new Date().toISOString() });
      },
      requestKeys: (_userId, requestId) => ({ organizationId: requestId, siteId: requestId }),
    },
  };
  const route = (method: string, action: string, body: Json, query: URLSearchParams) => {
    const segments = action.split("/");
    // Match the route: only context/workspaces POST receives the workspace creator.
    const workspace = method === "POST" && (segments[0] === "context" || segments[0] === "workspaces") ? deps.workspace : undefined;
    return handleLedgerApi(createLedgerService({ ...deps, workspace }), user, { method, segments, body, query }, extras);
  };
  const guest = (action: string, body: Json) => handleGuestFirstTime(
    { method: "POST", action, body, clientKey: randomUUID() }, extras);
  const write = (action: string, body: Json = {}, method = "POST") => route(method, action, { ...scope, ...body }, new URLSearchParams());
  const get = (action: string, cycleId?: string) => route("GET", action, {}, new URLSearchParams({ ...scope, ...(cycleId ? { cycleId } : {}) }));
  async function post(action: string, body: Json, status = 201) {
    const response = await write(action, body);
    expect(response.status, action + " " + JSON.stringify(response.body).slice(0, 300)).toBe(status);
    return response.body;
  }
  async function make(answers: Json = restaurant, extra: Json = {}) {
    return String((await post("first-time", { answers, defaults, ...extra })).cycleId);
  }
  async function rows(id: string) {
    const result = await get("assessments", id);
    expect(result.status).toBe(200);
    return result.body.assessments as Row[];
  }
  async function exportBytes(cycleId: string) {
    const result = await post("standard-exports", { cycleId });
    return Buffer.from(files.get((result.download as { url: string }).url));
  }
  async function record(cycleId: string, body: Json) {
    const result = await write("cycles/" + cycleId, body, "PATCH");
    expect(result.status, JSON.stringify(result.body)).toBe(200);
  }
  async function finalize(cycleId: string) {
    await post("confirm", { cycleId, measuresCompletedOn: day, confirmedByName: member,
      overrideReason: "합성 현장 수락 시험" }, 200);
  }
  return { user, scope, second, organizations, sites, db, files, workspace: deps.workspace!, route, write, get, post, guest, make, rows, exportBytes, record, finalize };
}

export async function overlapWorkspaceDeletes(f: ReturnType<typeof fixture>) {
  const deleteSite = f.db.store.deleteSite.bind(f.db.store);
  const writes: string[] = [];
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.db.store.deleteSite = async scope => {
    if (scope.siteId === f.second.siteId) {
      entered.resolve();
      await release.promise;
    }
    writes.push(scope.siteId);
    return deleteSite(scope);
  };
  const second = f.write("workspaces", f.second, "DELETE");
  try {
    await Promise.race([entered.promise, second.then(result => {
      throw Error(`Second DELETE did not reach the store: ${JSON.stringify(result)}`);
    })]);
    const first = await f.write("workspaces", f.scope, "DELETE");
    release.resolve();
    return { first, second: await second, writes };
  } finally {
    release.resolve();
  }
}

export async function workbook(bytes: Buffer) {
  expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  return book;
}
export function cover(book: ExcelJS.Workbook, label: string) {
  const first = book.worksheets[0];
  for (let n = 1; n <= first.rowCount; n++) {
    const row = first.getRow(n);
    for (let c = 1; c < row.cellCount; c++) {
      if (row.getCell(c).text === label) return row.getCell(c + 1);
    }
  }
  throw Error("Workbook cover label missing: " + label);
}
export function columns(book: ExcelJS.Workbook) {
  const table = book.getWorksheet("3 위험성평가표");
  if (!table) throw Error("Workbook assessment sheet missing");
  const header = new Map<string, number>();
  let headerRow = 0;
  table.eachRow(row => {
    if (headerRow) return;
    const names = new Map<string, number>();
    row.eachCell((cell, index) => names.set(cell.text, index));
    if (names.has("위험한 상황과 결과") && names.has("허용 가능 여부") && names.has("담당")) {
      headerRow = row.number;
      names.forEach((index, name) => header.set(name, index));
    }
  });
  expect(headerRow).toBeGreaterThan(0);
  const rows: Record<string, string>[] = [];
  table.eachRow(row => {
    if (row.number <= headerRow || !/^\d+$/u.test(row.getCell(1).text)) return;
    rows.push(Object.fromEntries([...header].map(([name, index]) => [name, row.getCell(index).text])));
  });
  return { header, rows };
}
export async function download(p: Page, label = draft) {
  const [file] = await Promise.all([p.waitForEvent("download", { timeout: 4500 }), button(p, label).click()]);
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/i);
  return workbook(await readFile(await file.path()));
}
export type Call = { method: string; action: string; tab: Page; body: Json; status: number; reply: Json };
type Fault = (call: Omit<Call, "status" | "reply">) => Promise<{ status: number; body: Json } | void> | { status: number; body: Json } | void;

export function browserTests() {
  let browser: Browser;
  let assets: Awaited<ReturnType<typeof memberBundle>>;
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  const errors: string[] = [];
  beforeAll(async () => {
    [browser, assets] = await Promise.all([chromium.launch(), memberBundle()]);
  }, 30_000);
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(context => context.close()));
    expect(errors.splice(0)).toEqual([]);
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 60_000);
  return async (f = fixture()) => {
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: true, timezoneId: "Asia/Seoul" });
    contexts.push(context);
    const traffic: Call[] = [];
    const options: { fault?: Fault; drop?: (call: Call) => boolean; memberName: string } = { memberName: member };
    let clocked = false;
    async function tab(existing?: Page) {
      const p = existing ?? await context.newPage();
      p.setDefaultTimeout(2800);
      p.on("pageerror", error => errors.push(error.message));
      // 시계는 컨텍스트 전체에 걸린다. 창을 더 열 때 다시 걸면 먼저 연 창의 시간이 뒤로 간다.
      if (!clocked) await p.clock.install({ time: new Date(initialTime) });
      clocked = true;
      await p.route("**/*", async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        const method = req.method();
        switch (url.pathname) {
          case "/":
          case "/tools/risk-ledger":
            return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>' });
          case "/app.css": return route.fulfill({ contentType: "text/css", body: assets.css });
          case "/app.js": return route.fulfill({ contentType: "text/javascript", body: assets.js });
          case "/login":
          case "/auth/login": return route.fulfill({ contentType: "text/html; charset=utf-8", body: "<h1>QA 로그인</h1>" });
          case "/fixture-session": return route.fulfill({ json: {
            access_token: "synthetic", refresh_token: "synthetic", expires_at: 4102444800,
            user: { id: f.user, aud: "authenticated", user_metadata: { full_name: options.memberName }, app_metadata: {} },
          } });
          case "/api/operator-session": return route.fulfill({ status: 204 });
        }
        if (url.pathname.startsWith("/mem/")) {
          if (method === "PUT") {
            const fault = await options.fault?.({ method, action: "file", tab: p, body: {} });
            if (fault) {
              traffic.push({ method, action: "file", tab: p, body: {}, status: fault.status, reply: fault.body });
              return route.fulfill({ status: fault.status, json: fault.body });
            }
            const bytes = req.postDataBuffer();
            if (!bytes) throw Error("Upload payload is empty");
            f.files.put(url.href, bytes);
            traffic.push({ method, action: "file", tab: p, body: {}, status: 200, reply: {} });
            return route.fulfill({ status: 200 });
          }
          return route.fulfill({ contentType: xlsxMime, body: Buffer.from(f.files.get(url.href)),
            headers: { "Content-Disposition": 'attachment; filename="qa.xlsx"' } });
        }
        if (url.pathname === "/api/risk-v0/usage") return route.fulfill({ json: {} });
        const match = /^\/api\/risk-v0\/(ledger|first-time-guest)\/(.+)$/u.exec(url.pathname);
        if (!match) return route.abort();
        const [, target, action] = match;
        const body: Json = req.postData() ? req.postDataJSON() : {};
        const call = { method, action, tab: p, body };
        try {
          const simulated = await options.fault?.(call);
          const response = simulated ?? (target === "ledger"
            ? await f.route(method, action, body, url.searchParams)
            : await f.guest(action, body));
          const entry = { ...call, status: response.status, reply: response.body as Json };
          traffic.push(entry);
          if (options.drop?.(entry)) return route.abort("connectionreset");
          return route.fulfill({ status: entry.status, json: entry.reply });
        } catch (error) {
          errors.push(action + ": " + String(error));
          return route.abort();
        }
      });
      return p;
    }
    const p = await tab();
    const calls = (action: string | RegExp, method = "POST", page = p) => traffic.filter(c => c.tab === page &&
      c.method === method && (typeof action === "string" ? c.action === action : action.test(c.action)));
    const failOnce = (action: string, method = "POST", status = 503) => {
      let fired = false;
      options.fault = call => {
        if (fired || call.action !== action || call.method !== method) return;
        fired = true;
        return { status, body: { code: "QA_ONCE", message: "QA 일시 저장 장애. 다시 시도해 주세요." } };
      };
    };
    return { ...f, p, tab, traffic, options, calls, failOnce };
  };
}

export async function start(p: Page, guest = false) {
  await p.goto(origin + (guest ? "/#guest" : "/#workspace-resume"));
}
export async function pick(p: Page, label = "한식당") {
  const input = p.getByRole("searchbox", { name: "업종 검색" });
  if (!(await input.isVisible())) await button(p, /^처음 만들어요/).click();
  await input.fill(label);
  await button(p, new RegExp("^" + label + "(?:\\s|$)")).click();
  await proposal(p).waitFor();
}
export async function openCycle(p: Page, id: string, step: "정하기" | "받기" = "정하기") {
  if (p.url() === origin + "/#workspace-resume") await p.reload();
  else await start(p);
  const select = p.getByRole("combobox", { name: /^(회차|평가표)$/ });
  const picker = disclosure(p, /^저장한 평가표 열기$/);
  await select.or(picker).first().waitFor();
  if (!(await select.isVisible())) await picker.click();
  await select.selectOption(id);
  await nav(p).getByRole("button", { name: step, exact: true }).click();
  await title(p, step === "받기" ? "평가표가 준비됐어요" : "정하기").waitFor();
}
export async function expand(p: Page, hazard: string, process: string) {
  const card = rowCard(p, hazard);
  if (!(await card.isVisible())) {
    await button(p, new RegExp("^" + process + " · 위험")).click();
    if (!(await card.isVisible())) await button(p, /^나머지 \d+줄 보기$/).click();
  }
  return card;
}
export async function edit(p: Page, row: Row, name = "맡을 사람") {
  const card = await expand(p, row.fields.hazard, row.fields.process);
  if (await card.getAttribute("aria-expanded") !== "true") await card.click();
  return field(p, name);
}
export async function evaluation(p: Page) {
  const toggle = p.getByText(/평가하고 확정해요|평가\s*·\s*[^\n]*확정|평가 기록/u)
    .getByRole("button", { name: /바꾸기/u }).filter({ visible: true });
  if (!(await field(p, "평가한 사람").isVisible())) await toggle.first().press("Enter");
}
export async function locked(p: Page) {
  expect(await site(p).isDisabled()).toBe(true);
  await button(p, "사업장 추가").focus();
  const reason = p.getByRole("status").filter({ hasText: /사업장을 바꿀 수 없어요/u });
  await reason.waitFor();
  expect(await site(p).getAttribute("aria-describedby")).toBeTruthy();
}
export async function focusOn(locator: Locator) {
  await expect.poll(() => locator.evaluateAll(elements => elements.some(element =>
    element === document.activeElement || element.contains(document.activeElement))), { timeout: 950 }).toBe(true);
}
