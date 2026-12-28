import { randomUUID } from "node:crypto";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import { sheetInfo } from "../helpers/risk-ledger-fakes";
import { memberBundle } from "./helpers/launch-ux-d-page";
import { ledgerFixture, org } from "./helpers/launch-ux-d2-ledger";
import { button, decide, disclosure, heading, nav, origin, text } from "./one-path-fixture";

const A = { id: org.organizationId, name: "서해기계", sites: [{ id: org.siteId, name: "서부공장" }] };
const B = { id: "00000000-0000-4000-8000-000000000002", name: "동해산업",
  sites: [{ id: "00000000-0000-4000-8000-000000000003", name: "동부공장" }] };
const a = "서해기계 · 서부공장", b = "동해산업 · 동부공장";
const blocked = "작성 중에는 사업장을 바꿀 수 없어요. 먼저 저장하거나 처음 화면으로 돌아가 주세요.";
const row = { key: "T00001:C1", group: "C1", question: "선반이 있나요?", job: "현장 정리",
  hazard: "선반 상자 낙하", controlMeasure: "고정띠 확인" };
const carry = { business: "90101", jobs: ["T00001"], rowAnswers: { [row.key]: { value: "yes", source: "proposal" } } };
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
type Json = Record<string, unknown>;
type Organization = { id: string; name: string; sites: { id: string; name: string }[] };
type RequestLog = { path: string; method: string; body: Json; siteId: string; organizationId: string };
type Options = {
  organizations?: Organization[]; member?: string; account?: boolean; resume?: boolean; earlier?: boolean;
  storage?: Record<string, string>; denied?: boolean; upload?: boolean;
  intercept?: (request: RequestLog, count: number) => Promise<{ status: number; json: Json } | undefined>;
};

const carryRequestId = randomUUID();
const destination = "어느 사업장에 저장할까요?";
let bundle: Awaited<ReturnType<typeof memberBundle>>;
let browser: Browser;
const pages = new Set<Page>();

beforeAll(async () => {
  bundle = await memberBundle();
  browser = await chromium.launch();
}, 90_000);
afterEach(async () => {
  for (const page of pages) await page.context().close();
  pages.clear();
});
afterAll(async () => { await browser?.close(); });

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}
const json = (body: Json, status = 200) => ({ status, json: body });
const frame = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
}));

// 가짜 판독기가 읽는 「파일」 모양(risk-ledger-fakes)
const uploadedBook = {
  sheets: [sheetInfo("평가표", "A1:C2")],
  extracts: { "평가표": { ok: true, warnings: [], headers: ["A", "B", "C"], rows: [
    { rowNumber: 1, cells: { A: { cell: "A1", raw: "작업" }, B: { cell: "B1", raw: "유해위험요인" }, C: { cell: "C1", raw: "감소대책" } } },
    { rowNumber: 2, cells: { A: { cell: "A2", raw: "운반" }, B: { cell: "B2", raw: "통로에 놓인 자재에 걸려 넘어짐" }, C: { cell: "C2", raw: "통로를 비운다" } } },
  ] } },
};
async function open(opts: Options = {}) {
  const member = opts.member ?? "member-one";
  const organizations = structuredClone(opts.organizations ?? [A, B]);
  const requests: RequestLog[] = [];
  const created: { organizationId: string; siteId: string }[] = [];
  const errors: string[] = [];
  const saved = new Set<string>();
  const calls = (path: string) => requests.filter(r => r.path === path);
  const upload = opts.upload ? ledgerFixture() : null;
  let received = false;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  pages.add(page);
  page.setDefaultTimeout(7_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(({ storage, resume, key, answers, requestId, denied }) => {
    Object.assign(window, { process: { env: {}, browser: true } });
    for (const [name, value] of Object.entries(storage)) localStorage.setItem(name, value);
    // delta_12 §2: use the current packet to retain the site selection and exact submitted answer checks.
    if (resume) sessionStorage.setItem(key, JSON.stringify({ v: 3, savedAt: Date.now(), requestId, answers }));
    if (denied) {
      for (const name of ["getItem", "setItem", "removeItem"] as const) {
        const original = Storage.prototype[name];
        Object.defineProperty(Storage.prototype, name, { value(this: Storage, ...args: string[]) {
          if (args[0]?.startsWith("safeclaw")) throw new DOMException("Denied", "SecurityError");
          return Reflect.apply(original, this, args);
        } });
      }
    }
  }, { storage: opts.storage ?? {}, resume: Boolean(opts.resume), key: CARRY_KEY, answers: carry,
    requestId: carryRequestId, denied: Boolean(opts.denied) });
  const unknown = (path: string) => {
    errors.push("Unexpected request " + path);
    return json({ message: "Unexpected request " + path }, 500);
  };
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const method = request.method();
    switch (url.pathname) {
      case "/":
      case "/account":
        return route.fulfill({ contentType: "text/html", body:
          '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script></html>' });
      case "/app.js": return route.fulfill({ contentType: "text/javascript", body: bundle.js });
      case "/app.css": return route.fulfill({ contentType: "text/css", body: bundle.css });
      case "/brand/Wordmark.svg": return route.fulfill({ path: "public/brand/Wordmark.svg" });
      case "/fixture-session": return route.fulfill({ json: {
        access_token: "synthetic-" + member, refresh_token: "fixture", expires_at: 4102444800,
        user: { id: member, email: member + "@example.test", aud: "authenticated",
          user_metadata: { full_name: "합성 담당자" }, app_metadata: {} },
      } });
      case "/api/operator-session": return route.fulfill({ status: 204 });
    }
    if (upload && url.pathname.startsWith("/mem/") && method === "PUT") {
      upload.files.put(url.href, Buffer.from(JSON.stringify(uploadedBook)));
      return route.fulfill({ json: {} });
    }
    const prefix = "/api/risk-v0/ledger/";
    if (!url.pathname.startsWith(prefix)) return route.fulfill(unknown(url.pathname));
    const path = url.pathname.slice(prefix.length);
    const body: Json = request.postData() ? request.postDataJSON() : {};
    const siteId = String(body.siteId ?? url.searchParams.get("siteId") ?? "");
    const organizationId = String(body.organizationId ?? url.searchParams.get("organizationId") ?? "");
    const req = { path, method, body, siteId, organizationId };
    requests.push(req);
    const override = await opts.intercept?.(req, calls(path).length);
    if (override) return route.fulfill(override);
    const reply = (value: Json, status = 200) => route.fulfill({ status, json: value });
    if (path === "context" && method === "GET") return reply({ ok: true, organizations });
    if (path === "workspaces" && method === "POST") {
      const company = body.organizationId ? organizations.find(o => o.id === body.organizationId)
        : { id: randomUUID(), name: String(body.companyName), sites: [] as Organization["sites"] };
      if (!company) return route.fulfill(unknown("company"));
      if (!body.organizationId) organizations.push(company);
      const site = { id: randomUUID(), name: String(body.siteName) };
      company.sites.push(site);
      const workspace = { organizationId: company.id, siteId: site.id };
      created.push(workspace);
      return reply({ ok: true, organizations, created: workspace });
    }
    if (upload && ["cycles", "uploads", "sources", "preview", "assessments", "quality", "records", "scales"].includes(path)) {
      const result = await upload.api(method, path, body, url.searchParams);
      if (path === "sources" && result.status === 201) received = true;
      return route.fulfill({ status: result.status, json: result.body });
    }
    const marker = siteId === org.siteId ? "구름" : "바다";
    const cycle = { id: marker + "-cycle", cycle_label: marker + "정기평가", status: "draft", assessment_type: "regular" };
    const firstCycle = { ...cycle, id: siteId + "-first", cycle_label: marker + "최초평가", assessment_type: "initial" };
    const finding = { ruleId: "RQ-R01", level: "required", message: marker + "담당자를 정해 주세요.", basis: [],
      target: { kind: "row", assessmentId: "row", hazardId: null, anchorRow: null } };
    switch (path) {
      case "cycles": return reply({ cycles: saved.has(siteId) ? [firstCycle] : opts.resume && !opts.earlier ? [] : [cycle] });
      case "assessments": {
        const firstTime = url.searchParams.get("cycleId") === firstCycle.id;
        const fields = firstTime
          ? { process: row.job, hazard: row.hazard, controlMeasure: row.controlMeasure, owner: "합성 담당자", due: "2027-01-06" }
          : { process: "정리", hazard: marker + "끼임", controlMeasure: "덮개 확인" };
        return reply({ cycle: firstTime ? firstCycle : cycle, assessments: [{ id: "row", firstTime, fields,
          scale: firstTime ? { riskLevel: "중" } : {}, acceptable: firstTime ? "unacceptable" : null, scaleId: null }], scales: [], bindings: [] });
      }
      case "quality": return reply({ policy: "reason", summary: { required: 1, warning: 0 }, findings: [finding] });
      case "actions": return reply({ actions: [] });
      case "records": return reply({ participation: [], sharing: [], tbmCards: [] });
      case "decisions": return reply({ decisions: [] });
      case "scales": return reply({ builtins: [], registered: [] });
      case "usage": return reply({});
      case "first-time-jobs": return reply({ jobs: [{ id: "T00001", label: row.job,
        initial: true }] });
      case "first-time-preview": return reply({ rows: [row], hasEarlierCycles: opts.earlier ?? false, customJobCandidates: [] });
      case "first-time":
        saved.add(siteId);
        return reply({ cycleId: firstCycle.id, cycleLabel: firstCycle.cycle_label, rowCount: 1, needsCheck: 1, excluded: 0 }, 201);
      default: return route.fulfill(unknown(path));
    }
  });
  await page.goto(origin + (opts.account ? "/account" : "/") + "#workspace-resume");

  const combo = (name: string | RegExp) => page.getByRole("combobox", { name, exact: true });
  const currentSite = combo("지금 사업장");
  const input = (name: string) => page.getByRole("textbox", { name, exact: true });
  const selected = (name = "지금 사업장") => combo(name).locator("option:checked").innerText();
  const cycleChoice = combo(/^(회차|평가표)$/);
  const resumeList = async () => {
    await disclosure(page, /^저장한 평가표 열기$/).click();
    await cycleChoice.waitFor();
  };
  const ready = async (label = a) => {
    await currentSite.waitFor();
    await expect.poll(() => selected()).toBe(label);
    await expect.poll(() => currentSite.isEnabled()).toBe(true);
  };
  const lock = async (label = a) => {
    await expect.poll(() => currentSite.isDisabled()).toBe(true);
    const add = button(page, "사업장 추가");
    expect(await add.isDisabled()).toBe(true);
    const reason = page.getByText(blocked, { exact: true });
    expect(await reason.isVisible()).toBe(false);
    const id = await reason.getAttribute("id");
    expect(id).toBeTruthy();
    expect(await currentSite.getAttribute("aria-describedby")).toBe(id);
    expect(await add.getAttribute("aria-describedby")).toBe(id);
    await add.focus();
    await reason.waitFor();
    await add.press("Escape");
    expect(await reason.isVisible()).toBe(false);
    expect(await selected()).toBe(label);
  };
  const snapshot = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  return { page, combo, currentSite, input, selected, cycleChoice, resumeList, ready, lock, snapshot,
    calls, created, received: () => received, bodyText: () => text(page),
    click: (name: string | RegExp) => button(page, name).click(),
    choose: (label: string, name = "지금 사업장") => combo(name).selectOption({ label }),
    clean: () => expect(errors).toEqual([]) };
}

type SitePage = Awaited<ReturnType<typeof open>>;
const riskCard = (p: SitePage) => p.page.getByRole("article").filter({ hasText: row.hazard });
async function proposal(p: SitePage) {
  await p.click(/^처음 만들어요/);
  await p.page.getByRole("searchbox", { name: "업종 검색" }).fill("건물등의종합관리사업");
  await p.click(/건물등의종합관리사업/);
  await p.page.getByRole("heading", { name: "어떤 곳인가요?", exact: true }).waitFor();
  await p.page.getByRole("group", { name: "사업 유형" }).getByRole("button").first().click();
  await button(p.page, "평가표 만들기").waitFor();
}

describe("회원 원장의 사업장 전환", { timeout: 30_000 }, () => {
  it("U01 한 곳이면 도구 위에 이름과 추가 버튼만 보이고 100자 회사명도 보존한다", async () => {
    const name = "가".repeat(100);
    const p = await open({ organizations: [{ ...A, name }] });
    const add = button(p.page, "사업장 추가");
    await add.waitFor();
    expect(await p.bodyText()).toContain(name + " · 서부공장");
    expect(await p.currentSite.count()).toBe(0);
    const start = button(p.page, /^처음 만들어요/);
    expect((await add.boundingBox())!.y).toBeLessThan((await start.boundingBox())!.y);
    expect(await p.page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await add.click();
    const companies = p.combo("어느 회사인가요?");
    expect(await p.selected("어느 회사인가요?")).toBe("새 회사");
    expect(await companies.getByRole("option", { name, exact: true }).count()).toBe(1);
    expect(await p.input("사업장 이름").inputValue()).toBe("본사");
    await p.input("회사(고객사) 이름").fill("취소할회사");
    await p.click("취소");
    expect(await button(p.page, "추가하기").count()).toBe(0);
    expect(p.calls("workspaces")).toHaveLength(0);
    p.clean();
  });

  it("U02 여러 곳이면 도구 위에 선택 칸 하나만 두고 회차 목록 안에 중복하지 않는다", async () => {
    const p = await open();
    await p.ready();
    expect((await p.currentSite.boundingBox())!.y).toBeLessThan((await button(p.page, /^처음 만들어요/).boundingBox())!.y);
    for (const label of [a, b]) expect(await p.currentSite.getByRole("option", { name: label, exact: true }).count()).toBe(1);
    await p.resumeList();
    expect(await p.page.getByRole("combobox", { name: /사업장/ }).count()).toBe(1);
    expect(await p.page.getByRole("combobox").filter({
      has: p.page.getByRole("option", { name: b, exact: true }),
    }).count()).toBe(1);
    p.clean();
  });

  it("U03 실패한 이름과 이유를 남기고 같은 번호로 재전송한 뒤 새 회사에 저장한다", async () => {
    const p = await open({ intercept: async (r, n) => r.path === "workspaces" && n === 1
      ? json({ ok: false, message: "저장 연결이 끊겼어요." }, 503) : undefined });
    await p.ready();
    await p.click("사업장 추가");
    await p.input("회사(고객사) 이름").fill("한빛기계");
    await p.input("사업장 이름").fill("남부공장");
    await p.click("추가하기");
    await expect.poll(p.bodyText).toContain("저장 연결이 끊겼어요.");
    expect(await p.input("회사(고객사) 이름").inputValue()).toBe("한빛기계");
    expect(await p.input("사업장 이름").inputValue()).toBe("남부공장");
    expect(await p.selected()).toBe(a);
    await p.click("추가하기");
    const label = "한빛기계 · 남부공장";
    await p.ready(label);
    await expect.poll(p.bodyText).toContain(label + "을 추가했어요. 이제 이 사업장에 저장돼요.");
    const attempts = p.calls("workspaces");
    expect(attempts).toHaveLength(2);
    const request = { requestId: expect.stringMatching(uuid), companyName: "한빛기계", siteName: "남부공장" };
    expect(attempts[0]).toMatchObject({ method: "POST", body: request });
    expect(attempts[0].body).not.toHaveProperty("organizationId");
    expect(attempts[1].body).toEqual(attempts[0].body);
    await proposal(p);
    await p.click("평가표 만들기");
    await decide(p.page);
    expect(p.calls("first-time")).toHaveLength(1);
    const written = p.calls("first-time")[0];
    expect(written.siteId).toMatch(uuid);
    expect(written.organizationId).toMatch(uuid);
    expect([org.siteId, B.sites[0].id]).not.toContain(written.siteId);
    expect([A.id, B.id]).not.toContain(written.organizationId);
    expect(p.created).toEqual([{ siteId: written.siteId, organizationId: written.organizationId }]);
    p.clean();
  });

  it("U04 가진 회사에 사업장만 추가하고 전환하면 성공 안내를 지운다", async () => {
    const p = await open();
    await p.ready();
    await p.click("사업장 추가");
    await p.choose(B.name, "어느 회사인가요?");
    await p.input("사업장 이름").fill("제이공장");
    await p.click("추가하기");
    await p.ready("동해산업 · 제이공장");
    expect(p.calls("workspaces")).toHaveLength(1);
    expect(p.calls("workspaces")[0]).toMatchObject({ method: "POST",
      body: { requestId: expect.stringMatching(uuid), organizationId: B.id, siteName: "제이공장" } });
    expect(p.calls("workspaces")[0].body).not.toHaveProperty("companyName");
    expect(await p.bodyText()).toContain("동해산업 · 제이공장을 추가했어요. 이제 이 사업장에 저장돼요.");
    await p.choose(a);
    await expect.poll(p.bodyText).not.toContain("추가했어요");
    p.clean();
  });

  it("U05 전환 직후 이전 회차·평가 행·점검 결과를 지우고 새 회차만 연다", async () => {
    const p = await open();
    await p.ready();
    await p.resumeList();
    await p.cycleChoice.selectOption("구름-cycle");
    await expect.poll(() => p.calls("quality").some(r => r.siteId === org.siteId)).toBe(true);
    await nav(p.page).getByRole("button", { name: /평가표\s*확인/ }).click();
    const view = async () => [await p.bodyText(), ...(await p.page.getByRole("textbox").evaluateAll(elements =>
      elements.map(el => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : "")))].join(" ");
    await expect.poll(view).toContain("구름끼임");
    await button(p.page, "점검 결과 보기").click();
    await expect.poll(view).toContain("구름담당자를 정해 주세요.");
    await p.ready();
    await p.choose(b);
    expect(await view()).not.toMatch(/구름정기평가|구름끼임|구름담당자/);
    if (!(await p.cycleChoice.isVisible())) await p.resumeList();
    await expect.poll(() => p.cycleChoice.getByRole("option", { name: /바다정기평가/ }).count()).toBe(1);
    expect(await view()).not.toContain("구름");
    expect(p.calls("cycles").at(-1)).toMatchObject({ organizationId: B.id, siteId: B.sites[0].id });
    p.clean();
  });

  it.each(["success", "error"])("U06 A의 늦은 회차 응답이 B를 덮지 않는다 (%s)", async mode => {
    const delayed = gate();
    const p = await open({ intercept: async r => {
      if (r.path !== "cycles" || r.siteId !== org.siteId) return;
      await delayed.wait;
      return mode === "error" ? json({ message: "구름조회실패" }, 503)
        : json({ cycles: [{ id: "late", cycle_label: "구름지연회차", status: "draft", assessment_type: "regular" }] });
    } });
    try {
      await p.currentSite.waitFor();
      await expect.poll(() => p.calls("cycles").some(r => r.siteId === org.siteId)).toBe(true);
      const delivered = p.page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname.endsWith("/cycles") && url.searchParams.get("siteId") === org.siteId;
      });
      if (await p.currentSite.isDisabled()) {
        // During a blocking read the user cannot switch until the response arrives.
        await p.lock();
        delayed.release();
        await delivered;
        await p.ready();
      }
      await p.choose(b);
      await expect.poll(() => p.calls("cycles").some(r => r.siteId === B.sites[0].id)).toBe(true);
      if (!(await p.cycleChoice.isVisible())) await p.resumeList();
      await expect.poll(() => p.cycleChoice.getByRole("option", { name: /바다정기평가/ }).count()).toBe(1);
      delayed.release();
      await delivered;
      await frame(p.page);
      expect(await p.selected()).toBe(b);
      expect(await p.bodyText()).not.toMatch(/구름지연회차|구름조회실패/);
      expect(await p.cycleChoice.getByRole("option", { name: /바다정기평가/ }).count()).toBe(1);
      p.clean();
    } finally { delayed.release(); }
  });

  it("U07 위험을 고를 때 잠그고 정하기로 가면 전환과 추가가 가능하며 답을 넘기지 않는다", async () => {
    const p = await open();
    await p.ready();
    await proposal(p);
    const mark = () => riskCard(p).getByRole("button", { name: "있어요", exact: true });
    await mark().click();
    await p.lock();
    await p.click("평가표 만들기");
    await decide(p.page);
    await p.ready();
    expect(await button(p.page, "사업장 추가").isEnabled()).toBe(true);
    expect(p.calls("first-time")).toHaveLength(1);
    expect(p.calls("first-time")[0]).toMatchObject({ siteId: org.siteId,
      body: { answers: { business: carry.business, jobs: carry.jobs, presence: { [row.key]: "yes" } } } });
    await p.choose(b);
    await button(p.page, /^처음 만들어요/).waitFor();
    expect(await heading(p.page, "정하기").isVisible()).toBe(false);
    expect(await p.bodyText()).not.toContain(row.hazard);
    await proposal(p);
    await mark().waitFor();
    expect(await mark().getAttribute("aria-pressed")).toBe("false");
    p.clean();
  });

  it("U08 로그인 이어쓰기 자동 저장 요청 중에는 전환과 추가를 막고 저장 뒤 풀어 준다", async () => {
    const waiting = gate();
    const p = await open({ resume: true, intercept: async r => {
      if (r.path === "first-time") await waiting.wait;
      return undefined;
    } });
    try {
      await p.combo(destination).waitFor();
      await p.choose(a, destination);
      await expect.poll(() => p.calls("first-time").length).toBe(1);
      await p.lock();
      waiting.release();
      await decide(p.page);
      await p.ready();
      expect(p.calls("first-time")).toHaveLength(1);
      p.clean();
    } finally { waiting.release(); }
  });

  it("U09 올린 엑셀을 접수하고 아직 원장에 저장하지 않았을 때 잠근다", async () => {
    const p = await open({ upload: true });
    await p.ready();
    await p.click(/(?:쓰던|갖고\s*있는|가지고\s*있는|기존)\s*서식/);
    await p.page.locator('input[type="file"]').setInputFiles({ name: "서부자료.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("fixture") });
    await frame(p.page);
    if (!p.calls("uploads").length) {
      const submit = button(p.page, /올리기|불러오기|업로드|파일 확인|서식 확인/).filter({ visible: true });
      if (await submit.count() === 1 && await submit.isEnabled()) await submit.click();
    }
    await expect.poll(() => p.calls("sources").length).toBe(1);
    await expect.poll(p.received).toBe(true);
    await expect.poll(() => p.currentSite.isDisabled()).toBe(true);
    await p.lock();
    expect(p.calls("bindings")).toHaveLength(0);
    p.clean();
  });

  it("U10 마지막 선택은 브라우저에서 회원별로 기억한다", async () => {
    const x = await open();
    await x.ready();
    await x.choose(b);
    await x.ready(b);
    x.clean();
    const y = await open({ member: "member-two", storage: await x.snapshot() });
    await y.ready(a);
    y.clean();
    const again = await open({ storage: await y.snapshot() });
    await again.ready(b);
    await expect.poll(() => again.calls("cycles").at(-1)).toMatchObject({ organizationId: B.id, siteId: B.sites[0].id });
    again.clean();
  });

  it("U11 기억한 사업장이 사라졌으면 남은 첫 사업장을 연다", async () => {
    const p = await open();
    await p.ready();
    await p.choose(b);
    await p.ready(b);
    p.clean();
    const again = await open({ storage: await p.snapshot(), organizations: [A,
      { ...B, sites: [{ id: "other", name: "다른공장" }] }] });
    await again.ready(a);
    await expect.poll(() => again.calls("cycles").length).toBeGreaterThan(0);
    expect(again.calls("cycles").every(r => r.siteId === org.siteId)).toBe(true);
    again.clean();
  });

  it("U12 브라우저 저장소를 읽거나 쓰지 못해도 전환한다", async () => {
    const p = await open({ denied: true });
    await p.ready();
    await p.choose(b);
    await p.ready(b);
    await expect.poll(() => p.calls("cycles").at(-1)?.siteId).toBe(B.sites[0].id);
    p.clean();
  });

  it("U13 로그인 이어쓰기는 사업장을 명시적으로 고른 뒤 그곳에만 답을 자동 저장한다", async () => {
    const p = await open({ resume: true, storage: { "safeclaw:risk-site:member-one": org.siteId } });
    const picker = p.combo(destination);
    await picker.waitFor();
    expect(await picker.inputValue()).toBe("");
    expect(await p.selected(destination)).toBe("사업장을 골라 주세요");
    for (const label of [a, b]) expect(await picker.getByRole("option", { name: label, exact: true }).count()).toBe(1);
    expect(await button(p.page, "평가표 만들기").count()).toBe(0);
    expect(p.calls("first-time")).toHaveLength(0);
    await p.choose(b, destination);
    await decide(p.page);
    await p.ready(b);
    expect(p.calls("first-time")).toHaveLength(1);
    expect(p.calls("first-time")[0]).toMatchObject({ method: "POST", organizationId: B.id,
      siteId: B.sites[0].id, body: { requestId: carryRequestId,
        answers: { business: carry.business, jobs: carry.jobs, presence: { [row.key]: "yes" } } } });
    p.clean();
  });

  it("U14 계정의 내 사업장에 모든 회사를 표시하고 평가표에서 추가하도록 안내한다", async () => {
    const p = await open({ account: true, organizations: [{ ...A, sites: [...A.sites, { id: "third", name: "남부공장" }] }, B] });
    await p.page.getByText("내 사업장", { exact: true }).waitFor();
    const main = p.page.getByRole("main");
    for (const value of [A.name, B.name, "서부공장", "동부공장", "남부공장"]) {
      await expect.poll(() => main.innerText()).toContain(value);
    }
    expect(await main.innerText()).toMatch(/위험성평가표 열기[\s\S]{0,60}추가|추가[\s\S]{0,60}위험성평가표 열기/);
    expect(await main.getByRole("button", { name: "사업장 추가" }).count()).toBe(0);
    p.clean();
  });
});
