import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium, type Browser, type Page, type Request } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import { handleGuestFirstTime, type GuestExtras } from "@/lib/risk-v0/first-time/guest";
import { supabaseHazardSuggestionReader, type HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi, type LedgerApiExtras } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { XlsxSpec } from "@/lib/risk-v0/office-contract";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";
import { snapshotClient } from "./helpers/batch-snapshot";
import { memberBundle } from "./helpers/launch-ux-d-page";
import { button, decide, disclosure, finish, heading, nav, origin, text } from "./one-path-fixture";

// Public examples from delta_6 and the reviewed type split in fill/rev/final.json.
const personal = "개인및가사서비스업";
const beauty = "미용실";
const beautyProcess = "K90504-02";
const beautyJobs = ["S-9e7f9e93a69bd522", "S-77334dd822f888a2", "S-3a09d3741b64712f",
  "S-9e9b1a6f2ce74165", "S-9e1cee558ea8cca8", "S-4f7271ed60dd1c51"];
const stayJobs = ["S-0e8c3423a0ba00a0", "S-151e4d62fb0036de", "S-63f1e1ce22b8843d", "S-8e8c72567b87c2d5", "S-f874ed62356f956a"];
const beautyJob = "미용·마사지 시술";
const offTopic = /장례|벌초|드라이크리닝|다림질|세탁|환자\s*이송|손톱|네일\s*(시술|제거|작업)/u;
const question = "어떤 곳인가요?";
const all = "여러 가지 해요";
const add = "일 더하거나 빼기";
const wholesale = "납품 도매상";
const receiving = ["T07298", "T07303"];
// delta_21 100항: 줄이 비게 된 T07306 은 목록에서 빠진다.
const wholesaleJobs = ["T07297", "T07298", "T07299", "T07300", "T07301", "T07302", "T07303", "T07304", "T07305"];
const warehouseJobs = ["T04744", "T04745", "T04746", "T04747", "T04748"];
// Locked from the reviewed fill/rev/final.json: one new sentence and one library link.
const newHazard = "샴푸대 옆의 물기나 젖은 머리카락을 밟아 넘어질 위험";
const newMeasure = "손님이 일어날 때마다 바닥의 물기와 머리카락을 치운다";
const libraryId = "F-CHEMICAL-CHEM_SUBST-BEAUTY";
const libraryHazard = "미용사가 염색약을 섞다 약이 손에 묻어 피부가 가렵고 붉어진다";
const libraryMeasure = "환기가 되는 자리에서 제품에 맞는 보호장갑을 끼고 전용 솔로 섞는다";
const domestic = "/api/risk-v0/ledger/";
const guestApi = "/api/risk-v0/first-time-guest/";
type Body = Record<string, unknown>;
type PreviewRow = { key: string; job: string; hazard: string; controlMeasure: string };
type Assessment = { id: string; fields: { hazard: string; controlMeasure: string } };
type Call = { action: string; method: string; guest: boolean; body: Body; status: number; reply: Body };
function answers(call: Call) { return call.body.answers as Body; }
function rows(call: Call) { return call.reply.rows as PreviewRow[]; }
const industrySearch = (p: Page) => p.getByRole("searchbox", { name: "업종 검색", exact: true });
const prompt = (p: Page) => p.getByText(question, { exact: true }).filter({ visible: true });
const make = (p: Page) => button(p, "평가표 만들기");
const draft = (p: Page) => button(p, "평가표 초안 보기");
const jobControl = (p: Page, name: RegExp) => p.getByRole("checkbox", { name })
  .or(p.getByRole("button", { name }).and(p.locator("[aria-pressed]")));

let browser: Browser;
let bundle: Awaited<ReturnType<typeof memberBundle>>;
let page: Page | undefined;
let pageErrors: string[];

beforeAll(async () => {
  bundle = await memberBundle();
  browser = await chromium.launch();
}, 90_000);
afterEach(async () => {
  await page?.context().close();
  page = undefined;
  expect(pageErrors ?? []).toEqual([]);
});
afterAll(async () => { await browser?.close(); });

async function open(options: { guest?: boolean; failLibrary?: boolean; legacy?: boolean } = {}) {
  const p = page = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true, serviceWorkers: "block" });
  p.setDefaultTimeout(5_000);
  pageErrors = [];
  p.on("pageerror", error => pageErrors.push(error.message));
  await p.addInitScript(() => { Object.assign(window, { process: { env: {}, browser: true } }); });
  const user = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const files = memoryRiskFileStore(origin);
  const db = memoryLedger([{ id: scope.organizationId, name: "합성 미용실", owner_id: user }],
    [{ id: scope.siteId, name: "합성 미용실", organization_id: scope.organizationId }]);
  const service = createLedgerService({ store: db.store, files: files.store, scopeReader: db.reader,
    runJob: fakeWorker(files), qualityPolicy: "reason", today: () => "2026-12-23", newId: randomUUID });
  const snapshot = supabaseHazardSuggestionReader(snapshotClient().client);
  let libraryFailures = 0;
  let libraryUnavailable = options.failLibrary ?? false;
  const failLibrary = () => {
    libraryFailures++;
    throw new Error("합성 위험 라이브러리 읽기 실패");
  };
  const hazards: HazardSuggestionReader = options.failLibrary
    ? { ...snapshot,
      library: async (...args) => libraryUnavailable ? failLibrary() : snapshot.library(...args),
      firstTimeByProcess: async (...args) => libraryUnavailable ? failLibrary() : snapshot.firstTimeByProcess!(...args) }
    : snapshot;
  const extras = { enabled: true, allIndustries: true, hazards,
    lookupWorkplaces: async bizNo => ({ ok: true as const, rows: [{
      bizNo, since: null, name: "조회된 합성 사업장", address: "합성 주소", headcount: 3, industry: personal,
      industryCode: "90504", ksicCode: "96112",
    }] }) } satisfies LedgerApiExtras & GuestExtras;
  const traffic: Call[] = [];
  const calls = (action: string, method?: string) =>
    traffic.filter(c => c.action === action && (method === undefined || c.method === method));
  const member = () => p.goto(origin + "/#workspace-resume");
  const ledger = (method: string, action: string, input: Body = {}, cycleId?: string) =>
    handleLedgerApi(service, user, { method, segments: action.split("/"), body: { ...scope, ...input },
      query: new URLSearchParams({ ...scope, ...(cycleId ? { cycleId } : {}) }) }, extras);
  await p.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
      '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script></html>' });
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: bundle.js });
    if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: bundle.css });
    if (url.pathname === "/brand/Wordmark.svg") return route.fulfill({ path: "public/brand/Wordmark.svg" });
    if (url.pathname === "/login") return route.fulfill({ contentType: "text/html", body: "<h1>Login</h1>" });
    if (url.pathname === "/fixture-session") return route.fulfill({ json: {
      access_token: "fixture", refresh_token: "fixture", expires_at: 4102444800,
      user: { id: user, aud: "authenticated", user_metadata: { full_name: "합성 담당자" }, app_metadata: {} },
    } });
    if (url.pathname === "/api/operator-session") return route.fulfill({ status: 204 });
    if (url.pathname.startsWith("/mem/")) {
      const bytes = files.get(url.href);
      if (!bytes) return route.fulfill({ status: 404 });
      return route.fulfill({ headers: { "Content-Disposition": 'attachment; filename="fixture.xlsx"' }, body: Buffer.from(bytes) });
    }
    const guest = url.pathname.startsWith(guestApi);
    if (!guest && !url.pathname.startsWith(domestic)) return route.abort();
    const action = url.pathname.slice((guest ? guestApi : domestic).length);
    const method = request.method();
    const body: Body = request.postData() ? request.postDataJSON() : {};
    const reply = guest
      ? await handleGuestFirstTime({ method, action, body, clientKey: user }, extras)
      : await handleLedgerApi(service, user, { method, segments: action.split("/"), body, query: url.searchParams }, extras);
    traffic.push({ action, method, guest, body, status: reply.status, reply: reply.body });
    return route.fulfill({ status: reply.status, json: reply.body });
  });
  if (options.legacy) {
    await p.goto(origin + "/login?next=/tools/risk-ledger");
    await p.evaluate(({ key, job }) => sessionStorage.setItem(key, JSON.stringify({ v: 1, savedAt: Date.now(),
      answers: { business: "90504", jobs: [job], presence: {} } })), { key: CARRY_KEY, job: beautyProcess });
    await member();
  } else if (options.guest) await p.goto(origin + "/#guest");
  else await member();
  const search = async (value: string) => {
    if (!(await industrySearch(p).isVisible())) await button(p, /^처음 만들어요/).click();
    await industrySearch(p).fill(value);
  };
  const preview = async (act: () => Promise<unknown>) => {
    const [response] = await Promise.all([
      p.waitForResponse(r => /\/(?:first-time-preview|first-time-guest\/preview)$/.test(new URL(r.url()).pathname)),
      act(),
    ]);
    expect(response.status(), JSON.stringify(await response.json())).toBe(200);
    return calls(options.guest ? "preview" : "first-time-preview").at(-1)!;
  };
  return { p, calls, member, search, preview, ledger, libraryFailures: () => libraryFailures,
    restoreLibrary: () => { libraryUnavailable = false; } };
}

type Fixture = Awaited<ReturnType<typeof open>>;
async function searchBeauty(f: Fixture, alias: string) {
  await f.search(alias);
  const result = button(f.p, new RegExp("^" + beauty));
  await result.waitFor();
  expect(await result.innerText()).toContain(personal);
  const call = await f.preview(() => result.click());
  await (call.guest ? draft(f.p) : make(f.p)).waitFor();
  expect(await prompt(f.p).count()).toBe(0);
  return call;
}

function jobIds(call: Call) {
  return (answers(call).jobs as string[]).slice().sort();
}

async function applyJobs(p: Page) {
  const apply = button(p, /^(다음|제안본 보기|적용|적용하기|선택 완료)$/);
  if (await apply.isVisible()) await apply.click();
}

describe("사업 유형으로 고른 일과 위험", { timeout: 30_000 }, () => {
  it.each(["미용실", "헤어샵"])("T01 %s 검색 결과는 미용실 일만 제안한다", async alias => {
    const f = await open();
    const preview = await searchBeauty(f, alias);
    expect(jobIds(preview)).toEqual([...beautyJobs].sort());
    expect(rows(preview).filter(row => row.job === "샴푸·머리 말리기").length).toBeGreaterThanOrEqual(2);
    for (const row of rows(preview)) expect(row.job + " " + row.hazard).not.toMatch(offTopic);
    expect(await text(f.p)).not.toMatch(offTopic);
  });

  it("T02 정식 업종명으로 고르면 유형을 한 화면에서 묻고 직접 적기를 마지막에 둔다", async () => {
    const f = await open();
    await f.search(personal);
    await button(f.p, new RegExp(personal)).click();
    await prompt(f.p).waitFor();
    expect(await prompt(f.p).count()).toBe(1);
    const choices = f.p.getByRole("button", { name: /^(미용실|네일숍|마사지숍|세탁소|가사서비스|방문돌봄|환자 이송|묘지 관리|목욕탕|장례식장|여기에 없어요)$/ });
    expect(await f.p.getByRole("group", { name: "사업 유형" }).getByRole("button").last().innerText()).toBe("여기에 없어요");
    expect(await choices.count()).toBeGreaterThan(1);
    expect(await button(f.p, all).count()).toBe(0);
    expect(f.calls("first-time-preview")).toHaveLength(0);
    const picked = await f.preview(() => button(f.p, beauty).click());
    await make(f.p).waitFor();
    expect(jobIds(picked)).toEqual([...beautyJobs].sort());
    expect(await prompt(f.p).count()).toBe(0);
  });

  it("T03 검수에서 추천한 사무 업무를 더하고 빼며 중복 린넨과 사우나는 제안하지 않는다", async () => {
    const f = await open();
    await f.search("호텔");
    const stay = button(f.p, /^숙박업소/);
    await stay.waitFor();
    const base = await f.preview(() => stay.click());
    await make(f.p).waitFor();
    expect(jobIds(base)).toEqual(stayJobs);
    await button(f.p, add).click();
    const linen = jobControl(f.p, /^세탁·린넨 관리$/);
    expect(await linen.isChecked()).toBe(true);
    expect(await jobControl(f.p, /^세탁과 린넨 관리$/).count()).toBe(0);
    expect(await jobControl(f.p, /사우나/).count()).toBe(0);
    const optional = jobControl(f.p, /^사무 업무$/);
    await optional.waitFor();
    expect(await optional.evaluate((element, other) => !!other && Boolean(element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING),
      await jobControl(f.p, /^바닥과 복도 청소$/).elementHandle())).toBe(true);
    const added = await f.preview(async () => { await optional.click(); await applyJobs(f.p); });
    expect(jobIds(added)).toEqual([...stayJobs, "T07308"].sort());
    expect(rows(added).length).toBeGreaterThan(rows(base).length);
    await make(f.p).waitFor();
    await button(f.p, add).click();
    const removed = await f.preview(async () => { await optional.click(); await applyJobs(f.p); });
    expect(jobIds(removed)).toEqual(jobIds(base));
    expect(rows(removed).map(r => r.key).sort()).toEqual(rows(base).map(r => r.key).sort());
  });

  it("T04 도매 입고를 빼면 남은 일 자체의 위험만 남고 다시 넣으면 처음과 같다", async () => {
    const f = await open();
    await f.search(wholesale);
    const type = button(f.p, /^납품 도매상/);
    await type.waitFor();
    const base = await f.preview(() => type.click());
    const receivingKeys = rows(base).filter(r => receiving.some(id => r.key.startsWith(id + ":"))).map(r => r.key).sort();
    expect(jobIds(base)).toEqual(wholesaleJobs);
    // delta_21 100항: 처음 위험은 33개이고 「입고 및 검수」를 빼면 30개다.
    expect(rows(base)).toHaveLength(33);
    expect(receivingKeys.length).toBeGreaterThan(0);
    await button(f.p, add).click();
    const group = jobControl(f.p, /^입고 및 검수(?:\s|$)/);
    await group.waitFor();
    expect(await group.count()).toBe(1);
    const off = await f.preview(async () => { await group.click(); await applyJobs(f.p); });
    const remaining = wholesaleJobs.filter(id => !receiving.includes(id));
    expect(jobIds(off)).toEqual(remaining);
    expect(rows(off)).toHaveLength(30);
    const independent: PreviewRow[] = [];
    for (const job of remaining) {
      const response = await f.ledger("POST", "first-time-preview", { answers: { ...answers(base), jobs: [job] } });
      expect(response.status, job).toBe(200);
      independent.push(...response.body.rows as PreviewRow[]);
    }
    const signature = ({ key, job, hazard, controlMeasure }: PreviewRow) => JSON.stringify([key, job, hazard, controlMeasure]);
    const available = new Set(independent.map(signature));
    expect.soft(rows(off).filter(row => !available.has(signature(row)))).toEqual([]);
    expect.soft(rows(off).map(r => r.hazard).sort()).toEqual([...new Set(independent.map(r => r.hazard))].sort());
    expect.soft(rows(off).filter(r => receivingKeys.includes(r.key))).toEqual([]);
    const shared = new Set(rows(base).filter(r => receivingKeys.includes(r.key)).map(r => r.hazard));
    const retained = rows(off).filter(r => shared.has(r.hazard)).length;
    expect.soft(retained).toBeGreaterThan(0);
    expect.soft(await f.p.getByText(`뺀 일에 있던 위험 중 ${retained}개는 다른 일에도 있어 남겨 두었어요`, { exact: true }).count()).toBe(1);
    await button(f.p, add).click();
    const on = await f.preview(async () => { await group.click(); await applyJobs(f.p); });
    expect(jobIds(on)).toEqual(wholesaleJobs);
    expect(rows(on)).toEqual(rows(base));
    expect(await f.p.getByText(/다른 일에도 있어 남겨 두었어요/u).count()).toBe(0);
  });

  it("T05 사업자번호로 찾은 사업장의 추천 업종에서도 유형을 한 번 고른다", async () => {
    const f = await open();
    const bizNo = "1234567891";
    await f.search(bizNo);
    await button(f.p, "사업자번호로 찾기").click();
    await expect.poll(() => f.calls("workplace")).toMatchObject([{ method: "POST", body: { bizNo }, status: 200 }]);
    await button(f.p, /^조회된 합성 사업장/).click();
    await f.p.getByRole("group", { name: "조회한 업종과 가까워요" }).getByRole("button", { name: new RegExp(personal) }).click();
    await prompt(f.p).waitFor();
    expect(await button(f.p, all).count()).toBe(0);
    expect(await button(f.p, "여기에 없어요").count()).toBe(1);
    const picked = await f.preview(() => button(f.p, beauty).click());
    await make(f.p).waitFor();
    expect(jobIds(picked)).toEqual([...beautyJobs].sort());
    expect(await prompt(f.p).count()).toBe(0);
  });

  it("T06 비회원 미용실 유형을 이 창에 보관하고 로그인 후 「여기에 저장」을 누르면 같은 답으로 저장한다", async () => {
    const f = await open({ guest: true });
    await searchBeauty(f, "헤어샵");
    await draft(f.p).click();
    const table = f.p.getByRole("table", { name: "평가표 초안" });
    await table.waitFor();
    expect(await table.innerText()).toContain(newHazard);
    const login = () => f.p.waitForURL("**/login?next=/tools/risk-ledger");
    await Promise.all([login(), button(f.p, "로그인하고 이어서 저장").click()]);
    const packet = await f.p.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? "null") as {
      requestId: string; answers: Body;
    } | null, CARRY_KEY);
    expect(packet).not.toBeNull();
    expect(packet!.answers).toMatchObject({ business: "90504", typeId: "beauty", jobs: beautyJobs });
    await f.member();
    // delta_21 116항: 로그인만으로는 만들지 않고 「여기에 저장」을 눌러야 만든다.
    await button(f.p, "여기에 저장").waitFor();
    expect(f.calls("first-time")).toHaveLength(0);
    await button(f.p, "여기에 저장").click();
    await decide(f.p);
    const saved = f.calls("first-time");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ status: 201, body: { requestId: packet!.requestId } });
    expect(answers(saved[0])).toMatchObject({ business: "90504", typeId: "beauty", jobs: beautyJobs });
    expect(await f.p.evaluate(key => sessionStorage.getItem(key), CARRY_KEY)).toBeNull();
  });

  it("T07 delta_12 §2 · 유형 없는 v1 이어쓰기를 폐기하고 업종을 다시 고르게 한다", async () => {
    const f = await open({ legacy: true });
    await f.p.getByText("사이트가 새로 바뀌어 고른 내용을 이어 쓰지 못했어요. 다시 골라 주세요.", { exact: true }).waitFor();
    expect(f.calls("first-time-preview")).toHaveLength(0);
    expect(f.calls("first-time")).toHaveLength(0);
    expect(await f.p.evaluate(key => sessionStorage.getItem(key), CARRY_KEY)).toBeNull();
    await button(f.p, /^처음 만들어요/u).click();
    await f.p.getByRole("searchbox", { name: "업종 검색" }).waitFor();
  });

  it("T08 유형 없는 창고업은 유형 질문 없이 기존 다섯 공정을 제안한다", async () => {
    const f = await open();
    await f.search("창고업");
    const preview = await f.preview(() => button(f.p, /창고업/).click());
    await make(f.p).waitFor();
    expect(await prompt(f.p).count()).toBe(0);
    expect(await button(f.p, all).count()).toBe(0);
    expect(jobIds(preview)).toEqual(warehouseJobs);
    expect(rows(preview).length).toBeGreaterThan(0);
  });

  it("T09 보강 위험과 대책을 제안·저장·재열기·엑셀에서 보존하고 내부 ID는 내보이지 않는다", async () => {
    const f = await open();
    const offered = await searchBeauty(f, "미용실");
    const newRow = rows(offered).find(row => row.hazard === newHazard);
    const linked = rows(offered).filter(row => row.hazard === libraryHazard);
    expect(newRow).toMatchObject({ controlMeasure: newMeasure });
    expect(linked).toHaveLength(1);
    expect(linked[0].controlMeasure).toBe(libraryMeasure);
    expect(linked[0].key).toContain(libraryId);
    expect(newRow!.key).not.toBe(linked[0].key);
    const internalIds = [newRow!.key, linked[0].key, libraryId, beautyProcess,
      newRow!.key.slice(newRow!.key.lastIndexOf(":") + 1)];
    expect(await text(f.p)).not.toContain(newRow!.key);
    await make(f.p).click();
    await decide(f.p);
    const write = f.calls("first-time")[0];
    expect(write.status).toBe(201);
    const id = String(write.reply.cycleId);
    const fromAssessment = (entry: Call) => entry.reply.assessments as Assessment[];
    const saved = fromAssessment(f.calls("assessments", "GET").at(-1)!);
    expect(saved.filter(r => r.fields.hazard === newHazard)).toMatchObject([{ fields: { hazard: newHazard, controlMeasure: newMeasure } }]);
    expect(saved.filter(r => r.fields.hazard === libraryHazard)).toMatchObject([{ fields: { hazard: libraryHazard, controlMeasure: libraryMeasure } }]);
    const quality = f.calls("quality", "GET").at(-1);
    expect(quality?.status).toBe(200);
    const supplement = saved.find(row => row.fields.hazard === newHazard)!;
    expect(quality?.reply.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "RQ-R16", target: expect.objectContaining({ assessmentId: supplement.id }) }),
    ]));
    await f.p.reload();
    await disclosure(f.p, /^저장한 평가표 열기$/).click();
    await f.p.getByRole("combobox", { name: /^(회차|평가표)$/ }).selectOption(id);
    const delivery = heading(f.p, "평가표가 준비됐어요");
    await heading(f.p, "정하기").or(delivery).waitFor();
    if (await delivery.isVisible()) await nav(f.p).getByRole("button", { name: /^정하기/ }).click();
    await decide(f.p);
    const reopened = fromAssessment(f.calls("assessments", "GET").at(-1)!);
    expect(reopened.map(r => r.fields)).toEqual(saved.map(r => r.fields));
    const group = button(f.p, /샴푸·머리 말리기.*위험/);
    if (await group.isVisible() && await group.getAttribute("aria-expanded") === "false") await group.click();
    await f.p.getByText(newHazard, { exact: true }).filter({ visible: true }).first().waitFor();
    for (const internal of internalIds) expect(await text(f.p)).not.toContain(internal);
    await button(f.p, "확인하고 받기").click();
    await finish(f.p);
    const [download] = await Promise.all([f.p.waitForEvent("download"), button(f.p, "초안 엑셀 받기").click()]);
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
    // The offline worker returns the actual export spec as its downloadable bytes.
    const { spec } = JSON.parse(await readFile(await download.path(), "utf8")) as { spec: XlsxSpec };
    const table = spec.sheets.find(sheet => /^3 위험성평가표/.test(sheet.name));
    const exported = table?.rows ?? [];
    expect(exported.filter(r => Object.values(r).includes(newHazard))).toEqual([expect.objectContaining({
      hazard: newHazard, controlMeasure: newMeasure,
    })]);
    expect(exported.filter(r => Object.values(r).includes(libraryHazard))).toEqual([expect.objectContaining({
      hazard: libraryHazard, controlMeasure: libraryMeasure,
    })]);
    for (const internal of internalIds) {
      expect(JSON.stringify(spec.sheets.map(sheet => sheet.rows))).not.toContain(internal);
    }
    const confirmed = await f.ledger("POST", "confirm", {
      cycleId: id, measuresCompletedOn: "2026-12-23", confirmedByName: "합성 담당자",
      overrideReason: "합성 평가에서 참여 기록은 추후 입력",
    });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    const next = await f.ledger("POST", "cycles", { cycleLabel: "다음 합성 평가", assessmentType: "regular", previousCycleId: id });
    expect(next.status, JSON.stringify(next.body)).toBe(201);
    const nextId = String((next.body.cycle as Body).id);
    expect((await f.ledger("POST", "carryover", { cycleId: nextId, fromCycleId: id })).status).toBe(201);
    const carried = await f.ledger("GET", "assessments", {}, nextId);
    expect(carried.status).toBe(200);
    const carriedRows = carried.body.assessments as Assessment[];
    expect(carriedRows.filter(r => r.fields.hazard === newHazard)).toMatchObject([{ fields: { hazard: newHazard, controlMeasure: newMeasure } }]);
    expect(carriedRows.filter(r => r.fields.hazard === libraryHazard)).toHaveLength(1);
  });

  it("T10 필요한 위험 라이브러리 조회가 실패하면 일부 제안을 내지 않고 다시 조회해 초안을 연다", async () => {
    const f = await open({ guest: true, failLibrary: true });
    const supplement = "고객 상담 창구에서 서류를 자르거나 봉투를 열다 커터칼이나 종이 모서리에 손을 벨 위험";
    const message = "위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요.";
    await f.search("감정 사무소");
    const appraisal = button(f.p, /^감정 사무소/);
    await appraisal.click();
    await f.p.getByText(message, { exact: true }).waitFor();
    expect(f.libraryFailures()).toBeGreaterThan(0);
    const failed = f.calls("preview");
    expect(failed).toHaveLength(1);
    expect(failed[0].status).toBe(500);
    expect(failed[0].reply).toEqual({ ok: false, code: "INTERNAL", message });
    expect(await draft(f.p).isVisible()).toBe(false);
    expect(f.calls("draft")).toHaveLength(0);
    expect(await industrySearch(f.p).inputValue()).toBe("감정 사무소");

    f.restoreLibrary();
    const preview = await f.preview(() => appraisal.click());
    expect(preview.body).toEqual(failed[0].body);
    expect(jobIds(preview)).toEqual(expect.arrayContaining(["T01148", "K90713-02"]));
    expect(rows(preview)).toEqual(expect.arrayContaining([
      expect.objectContaining({ job: "물품 감정" }),
      expect.objectContaining({ hazard: supplement }),
    ]));
    await draft(f.p).click();
    await f.p.getByRole("table", { name: "평가표 초안" }).getByText(supplement, { exact: true }).waitFor();
  });

  it("T11 검수 업종에 전체 선택이 없고 옛 44개 답에는 40개 한도를 적용한다", async () => {
    const f = await open({ guest: true });
    await f.search("음식및숙박업");
    await button(f.p, /음식및숙박업/).click();
    await prompt(f.p).waitFor();
    expect(await button(f.p, all).count()).toBe(0);
    await button(f.p, "여기에 없어요").waitFor();
    const legacy = await handleGuestFirstTime({ method: "POST", action: "preview", clientKey: randomUUID(),
      body: { answers: { business: "91002", typeId: "all", jobs: [], presence: {} } } },
    { enabled: true, allIndustries: true, hazards: supabaseHazardSuggestionReader(snapshotClient().client) });
    expect(legacy.status).toBe(400);
    expect(legacy.body.code).toBe("TOO_MANY_JOBS");
    expect(f.calls("preview")).toHaveLength(0);
    expect(f.calls("draft")).toHaveLength(0);
    expect(await draft(f.p).isVisible()).toBe(false);
  });

  it("T12 브라우저가 받는 스크립트에는 유형의 전체 공정 배열과 보강 위험 자료가 없다", async () => {
    const f = await open();
    const requests: Request[] = [];
    f.p.on("request", request => { if (request.resourceType() === "script") requests.push(request); });
    await f.p.reload();
    await f.search("미용실");
    await industrySearch(f.p).waitFor();
    expect(requests.length).toBeGreaterThan(0);
    const scripts = await Promise.all(requests.map(async request => {
      const response = await request.response();
      expect(response?.ok()).toBe(true);
      return (await response!.text()).replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
    }));
    const chunk = scripts.join("\n");
    for (const serverOnly of [newHazard, newMeasure, libraryHazard, libraryId]) expect(chunk).not.toContain(serverOnly);
    expect(chunk).not.toMatch(/["']T07298["']\s*,\s*["']T07303["']/);
  });
});
