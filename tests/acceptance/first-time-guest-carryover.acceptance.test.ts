import { memberBundle } from "./helpers/launch-ux-d-page";
import type { Page, Request } from "playwright";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import { connectLocalNextBrowserHarness } from "@/tests/helpers/isolated-next-browser-harness";

const business = "90101";
const industryName = "건물등의종합관리사업";
const scope = { organizationId: "org", siteId: "site" };
const guest = "/api/risk-v0/first-time-guest";
const login = "/login?next=/tools/risk-ledger";
const guestNotice =
  "저장하고 엑셀로 받으려면 로그인하세요. 이 창에서 로그인하면 고른 내용이 이어져요.";  // 문구 변경 261208 판정표 D5(Claude 직접)
const resumeNotice = "비회원으로 고른 내용을 이어서 열었어요.";
const job = { id: "QA-SORT", label: "합성 정리 작업" };
const extraJob = { id: "QA-MOVE", label: "합성 이동 작업" };

function row(work: typeof job, group: string, subject: string) {
  return {
    key: `${work.id}:${group}`,
    job: work.label,
    group,
    question: `합성 ${subject} 위험이 있나요?`,
    hazard: `합성 ${subject} 위험`,
    controlMeasure: `합성 ${subject} 상태를 확인해요`,
  };
}

const A = row(job, "QA-A", "미끄러짐");
const B = row(job, "QA-B", "끼임");
const C = row(extraJob, "QA-C", "부딪힘");
const D = row(job, "QA-D", "걸림");
const allRows = [A, B, C, D];
type Row = typeof A;
type Presence = Record<string, "yes" | "no" | "unknown">;
type Answers = {
  business: string;
  jobs: string[];
  typeId?: "all" | "guard";
  customJob?: string;
  customOnly?: boolean;
  presence: Presence;
};

const marks: Presence = { [A.key]: "no", [B.key]: "yes" };
const bothJobs = [job.id, extraJob.id];
const resumedAnswers: Answers = {
  business,
  jobs: bothJobs,
  customJob: "합성 선반 정리",
  customOnly: false,
  presence: { ...marks, [C.key]: "yes" },
};

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`객체가 필요합니다. 받은 값 ${JSON.stringify(value)}`);
  }
  return value as Record<string, unknown>;
}

// The two optional fields can be omitted when no custom job was entered.
// All supplied fields, including the entire presence map, participate in equality.
function expectAnswers(actual: unknown, expected: Answers): void {
  expect({ customJob: "", customOnly: false, ...object(actual) }).toStrictEqual({
    customJob: "",
    customOnly: false,
    ...expected,
  });
}

/** (QA 261211 PR A2) v2 rowAnswers → presence — 미응답은 빼고 값만 */
function v2AsPresence(actual: unknown): unknown {
  // delta_19 2항: 화면 밖 표시(lastAnswers)는 expectLastMarks 로 따로 본다.
  const { rowAnswers, lastAnswers: _, ...rest } = object(actual) as { rowAnswers?: Record<string, { value: string }>; lastAnswers?: unknown };
  const presence = Object.fromEntries(Object.entries(rowAnswers ?? {}).filter(([, a]) => a.value !== "unanswered").map(([k, a]) => [k, a.value]));
  return { ...rest, presence };
}

/** delta_19 2항: 화면에 없는 위험까지 마지막 표시가 보관본에 남는다. */
function expectLastMarks(actual: unknown, expected: Presence): void {
  const { presence } = v2AsPresence({ rowAnswers: object(object(actual).lastAnswers) }) as { presence: Presence };
  expect(presence).toStrictEqual(expected);
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function words(page: Page, value: string) {
  return page.getByText(value, { exact: true });
}

async function reveal(page: Page, item: Row) {
  if (!(await words(page, item.hazard).isVisible())) {
    await page.getByRole("button", { name: new RegExp(item.job + ".*위험") }).click();
  }
  await words(page, item.hazard).waitFor();
}

function mark(page: Page, item: Row, label: "있어요" | "빼기") {
  // The closest ancestor with both row actions excludes the group toolbar.
  const actions = words(page, item.hazard).locator(
    "xpath=ancestor::*[.//button[normalize-space(.)='있어요']" +
      " and .//button[normalize-space(.)='빼기']][1]",
  );
  return actions.getByRole("button", { name: label, exact: true });
}

async function expectMark(
  page: Page,
  item: Row,
  selected: "있어요" | "빼기" | null,
): Promise<void> {
  await reveal(page, item);
  for (const label of ["있어요", "빼기"] as const) {
    const control = mark(page, item, label);
    await control.waitFor({ state: "visible" });
    expect(await control.getAttribute("aria-pressed")).toBe(String(label === selected));
  }
}

/** delta_21 116항: 사업장이 하나여도 「여기에 저장」을 눌러야 만든다. */
async function agree(page: Page) {
  await page.getByRole("heading", { name: "합성 현장에 저장할까요?", exact: true }).waitFor();
  await button(page, "여기에 저장").click();
}

function stored(page: Page) {
  return page.evaluate(key => sessionStorage.getItem(key), CARRY_KEY);
}

function localEntries(page: Page) {
  return page.evaluate(() => Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, i) => {
      const key = localStorage.key(i)!;
      return [key, localStorage.getItem(key)];
    }),
  ));
}

const ledger = "/api/risk-v0/ledger";
function calls(requests: Request[], path: string) {
  return requests.filter(request => new URL(request.url()).pathname.replace(ledger, "") === path);
}

describe("비회원 초안에서 회원 제안본으로 이어 쓰기", () => {
  let harness: Awaited<ReturnType<typeof connectLocalNextBrowserHarness>>;
  let html: string;

  beforeAll(async () => {
    const { css, js } = await memberBundle();
    html = '<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="icon" href="data:,"><style>' +
      css.toString() + '</style><div id="root"></div><script>window.process={env:{},browser:true};</script><script>' +
      js.replace(/<\/script/gi, "<\\/script") + '</script></html>';
    harness = await connectLocalNextBrowserHarness("http://127.0.0.1");
  }, 60_000);

  afterAll(async () => { await harness?.stop(); }, 60_000);

  async function setup(page: Page) {
    const requests: Request[] = [];
    const errors: string[] = [];
    const cycle = { id: "qa-cycle", cycle_label: "합성 최초 평가", assessment_type: "initial", status: "draft" };
    let created = false;
    const state = { rejectOnce: false, guestRows: [...allRows], memberRows: [A, B, D],
      beforeCreate: undefined as Promise<void> | undefined };
    page.setDefaultTimeout(15_000);
    page.on("request", request => requests.push(request));
    page.on("pageerror", error => errors.push(error.message));

    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(harness.baseUrl).origin) return route.abort();
      switch (url.pathname.replace(ledger, "")) {
        case "/fixture-session": return route.fulfill({ json: {
          access_token: "synthetic", refresh_token: "fixture", expires_at: 4102444800,
          user: { id: "worker", aud: "authenticated", user_metadata: { name: "합성 담당" }, app_metadata: {} },
        } });
        case "/context": return route.fulfill({ json: { organizations: [{ id: "org", name: "합성 조직", sites: [{ id: "site", name: "합성 현장" }] }] } });
        case "/cycles": return route.fulfill({ json: { cycles: created ? [cycle] : [] } });
        case "/assessments": return route.fulfill({ json: { cycle, bindings: [], scales: [],
          assessments: [B, D].map(item => ({ id: item.key, firstTime: true, scale: { riskLevel: "하" },
            acceptable: "acceptable", anchorRow: null, anchorSheet: null, scaleId: null,
            fields: { hazard: item.hazard, process: item.job, controlMeasure: item.controlMeasure, owner: "합성 담당", due: "2030-01-15" } })) } });
        case "/scales": return route.fulfill({ json: { builtins: [], registered: [] } });
        case "/actions": return route.fulfill({ json: { actions: [] } });
        case "/decisions": return route.fulfill({ json: { decisions: [] } });
        case "/records": return route.fulfill({ json: { participation: [], sharing: [], tbmCards: [] } });
        case "/quality": return route.fulfill({ json: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] } });
        case "/usage": return route.fulfill({ json: {} });
        case "/":
          return route.fulfill({ contentType: "text/html", body: html });
        case "/login":
          return route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: '<link rel="icon" href="data:,"><h1>합성 로그인 화면</h1>',
          });
        case "/brand/ClawMark.svg":
          return route.fulfill({ path: "public/brand/ClawMark.svg" });
        case "/workplace":
          return route.fulfill({ json: { ok: true, rows: [{
            name: "합성 사업장", address: "합성 주소", headcount: 7,
            band: "5to49", industry: industryName, restaurant: false,
          }] } });
        case `${guest}/jobs`:
        case "/first-time-jobs":
          return route.fulfill({ json: { jobs: [job, extraJob].map(item => ({ ...item, initial: true })) } });
        case `${guest}/preview`:
          return route.fulfill({ json: { rows: state.guestRows, customJobCandidates: [] } });
        case "/first-time-preview":
          return route.fulfill({ json: { rows: state.memberRows, customJobCandidates: [] } });
        case `${guest}/draft`:
          return route.fulfill({ json: { rows: state.guestRows } });
        case "/first-time":
          await state.beforeCreate;
          if (state.rejectOnce) {
            state.rejectOnce = false;
            return route.fulfill({ status: 422, json: { message: "합성 저장 거절" } });
          }
          created = true;
          return route.fulfill({ json: {
            cycleId: "qa-cycle", cycleLabel: "합성 최초 평가",
            rowCount: 2, needsCheck: 2, unreviewedCount: 2, excluded: 1,
          } });
        default:
          return route.abort();
      }
    });
    return { page, requests, errors, state };
  }

  type Fixture = Awaited<ReturnType<typeof setup>>;

  async function run(check: (fixture: Fixture) => Promise<void>): Promise<void> {
    const context = await harness.browser.newContext({ serviceWorkers: "block" });
    try {
      const fixture = await setup(await context.newPage());
      await check(fixture);
      expect(fixture.errors).toStrictEqual([]);
    } finally {
      await context.close();
    }
  }

  async function openGuest(f: Fixture): Promise<void> {
    const { page } = f;
    await page.goto(`${harness.baseUrl}/#guest`);
    const start = page.getByRole("button", { name: /^처음 만들어요/ });
    const picker = words(page, "어떤 업종인가요?");
    await start.or(picker).first().waitFor();
    if (await start.isVisible()) await start.click();
    await picker.waitFor();
    await page.getByRole("searchbox", { name: "업종 검색" }).fill(industryName);
    await page.getByRole("button", { name: new RegExp(industryName) }).click();
    await page.getByRole("heading", { name: "어떤 곳인가요?", exact: true }).waitFor();
    await page.getByRole("group", { name: "사업 유형" }).getByRole("button").first().click();
    await button(page, "일 더하거나 빼기").waitFor();
    expect(calls(f.requests, `${guest}/preview`)).toHaveLength(1);
    await reveal(page, A);
    await mark(page, A, "빼기").click();
    await mark(page, B, "있어요").click();
    await expectMark(page, A, "빼기");
    await expectMark(page, B, "있어요");
    await expectMark(page, D, null);
  }

  async function saveGuest(f: Fixture, expected: Answers, last: Presence = expected.presence): Promise<unknown> {
    const { page, requests } = f;
    await button(page, "평가표 초안 보기").click();
    await page.getByRole("heading", { name: "평가표 초안", exact: true }).waitFor();
    await page.getByRole("table", { name: "평가표 초안", exact: true }).waitFor();
    await words(page, guestNotice).waitFor();
    await words(page, "고른 내용은 이 창에 10분 동안 보관돼요.").waitFor();
    const save = button(page, "로그인하고 이어서 저장");
    await save.waitFor();
    expect(await page.getByRole("link", { name: "로그인", exact: true }).count()).toBe(0);
    expect(await words(page,
      "저장하고 엑셀로 받으려면 로그인하세요. 로그인하면 처음부터 다시 답해요.",
    ).count()).toBe(0);
    expect(calls(requests, `${guest}/draft`)).toHaveLength(1);
    expect(await stored(page)).toBeNull();

    const localBefore = await localEntries(page);
    const cookiesBefore = await page.context().cookies();
    const before = await page.evaluate(() => Date.now());
    const start = requests.length;
    const destination = new URL(login, harness.baseUrl).href;
    await Promise.all([page.waitForURL(destination), save.click()]);
    await words(page, "합성 로그인 화면").waitFor();

    // Record every resource type and origin, including rejected requests and beacons.
    expect(requests.slice(start).map(request => ({
      url: request.url(),
      method: request.method(),
      resource: request.resourceType(),
      navigation: request.isNavigationRequest(),
      body: request.postData(),
    }))).toStrictEqual([{
      url: destination, method: "GET", resource: "document", navigation: true, body: null,
    }]);
    expect(page.url()).toBe(destination);
    expect(await localEntries(page)).toStrictEqual(localBefore);
    expect(await page.context().cookies()).toStrictEqual(cookiesBefore);

    const raw = await stored(page);
    if (raw === null) throw new Error("로그인 문서에 이어 쓸 답이 없습니다.");
    const saved = object(JSON.parse(raw));
    expect(saved.requestId).toEqual(expect.stringMatching(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i));
    // delta_11 §18: the new packet still carries the exact row values and sources.
    expect(saved.v).toBe(3);
    expect(Number.isSafeInteger(saved.savedAt)).toBe(true);
    expect(saved.savedAt).toBeGreaterThanOrEqual(before);
    expect(saved.savedAt).toBeLessThanOrEqual(await page.evaluate(() => Date.now()));
    expectAnswers(v2AsPresence(saved.answers), expected);
    expectLastMarks(saved.answers, last);
    return saved.requestId;
  }

  async function openResume(page: Page, raw: string): Promise<void> {
    // addInitScript also runs on reload. Seed only the first #workspace-resume document.
    await page.addInitScript(({ key, value }) => {
      if (location.hash !== "#workspace-resume" || sessionStorage.getItem("qa-seeded") !== null) return;
      sessionStorage.setItem("qa-seeded", "1");
      sessionStorage.setItem(key, value);
    }, { key: CARRY_KEY, value: raw });
    await page.goto(`${harness.baseUrl}/#workspace-resume`);
  }

  function validPacket(savedAt = Date.now()): string {
    // delta_12 §2: exercise carryover and expiration with a current, valid packet.
    const { presence, ...answers } = resumedAnswers;
    const rowAnswers = Object.fromEntries(Object.entries(presence).map(([key, value]) =>
      [key, value === "unknown" ? { value, source: "question" } : { value, source: "proposal" }]));
    return JSON.stringify({ v: 3, savedAt, requestId: crypto.randomUUID(), answers: { ...answers, rowAnswers } });
  }

  async function expectPicker(f: Fixture, offset: number): Promise<void> {
    const { page } = f;
    await page.getByRole("button", { name: /^처음 만들어요/ }).waitFor();
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    await words(page, "어떤 업종인가요?").waitFor();
    expect(await stored(page)).toBeNull();
    expect(await words(page, resumeNotice).count()).toBe(0);
    expect(await button(page, "일 고치기").count()).toBe(0);
    expect(await button(page, "일 더하거나 빼기").count()).toBe(0);
    expect(await button(page, "평가표 만들기").count()).toBe(0);
    expect(await page.getByRole("alert").filter({ hasText: /\S/ }).count()).toBe(0);
    expect(calls(f.requests.slice(offset), "/first-time-preview")).toHaveLength(0);
    expect(calls(f.requests.slice(offset), "/first-time")).toHaveLength(0);
  }

  it("비회원 초안에서 이어서 저장하면 현재 답을 탭에 남기고 로그인 문서만 요청한다", () =>
    run(async f => {
      await openGuest(f);
      const requestId = await saveGuest(f, { business, jobs: bothJobs, typeId: "guard", presence: marks });
      const gate = Promise.withResolvers<void>();
      f.state.beforeCreate = gate.promise;
      try {
        await f.page.goto(`${harness.baseUrl}/#workspace-resume`);
        await agree(f.page);
        await expect.poll(() => calls(f.requests, "/first-time").length, { timeout: 15_000 }).toBe(1);
        // delta_11 §12: even a request already sent must not consume the packet before success.
        const pending = await stored(f.page);
        expect(pending).not.toBeNull();
        expect(object(JSON.parse(pending!)).requestId).toBe(requestId);
      } finally {
        gate.resolve();
      }
      await f.page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
      const writes = calls(f.requests, "/first-time");
      expect(writes).toHaveLength(1);
      expect(object(writes[0].postDataJSON()).requestId).toBe(requestId);
      expect(await stored(f.page)).toBeNull();
    }), 60_000);

  it("비회원이 일을 빼고 제안본을 다시 받으면 사라진 행의 표시를 저장하지 않는다", () =>
    run(async f => {
      const { page } = f;
      await openGuest(f);
      await reveal(page, C);
      await mark(page, C, "있어요").click();
      await expectMark(page, C, "있어요");
      await button(page, "일 더하거나 빼기").click();
      const byName = { name: extraJob.label, exact: true };
      await page.getByRole("checkbox", byName).or(page.getByRole("button", byName)).click();

      f.state.guestRows = [A, B, D];
      const offset = f.requests.length;
      await button(page, "다음").click();
      const similar = words(page, "비슷한 위험이 있나요?");
      const proposal = button(page, "일 더하거나 빼기");
      await proposal.waitFor();
      expect(await similar.count()).toBe(0);
      expect(calls(f.requests.slice(offset), `${guest}/preview`)).toHaveLength(1);
      expect(await words(page, C.hazard).count()).toBe(0);
      await expectMark(page, A, "빼기");
      await expectMark(page, B, "있어요");
      await saveGuest(f, { business, jobs: [job.id], typeId: "guard", presence: marks }, { ...marks, [C.key]: "yes" });
    }), 60_000);

  it("회원은 남은 표시와 직접 적은 일을 한 번 자동 저장하고 생성한 평가표의 정하기로 간다", () =>
    run(async f => {
      const { page, requests } = f;
      await openResume(page, validPacket());
      await agree(page);
      await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
      expect(await words(page, "어떤 업종인가요?").count()).toBe(0);
      const rowCard = (row: Row) => page.getByRole("article")
        .getByRole("button", { name: new RegExp(row.hazard) });
      if (!(await rowCard(B).isVisible())) {
        await page.getByRole("button", { name: new RegExp(`${B.job}.*위험\\s*2개`) }).click();
      }
      await rowCard(B).waitFor();
      await rowCard(D).waitFor();
      expect(await page.getByText(A.hazard).count()).toBe(0);
      expect(await words(page, C.hazard).count()).toBe(0);
      expect(await stored(page)).toBeNull();

      const previews = calls(requests, "/first-time-preview");
      expect(previews).toHaveLength(1);
      const body = object(previews[0].postDataJSON());
      const input = object(body.answers ?? body);
      expect({
        business: input.business, jobs: input.jobs, customJob: input.customJob,
      }).toStrictEqual({ business, jobs: bothJobs, customJob: resumedAnswers.customJob });
      expect(calls(requests, `${guest}/preview`)).toHaveLength(0);
      const reads = calls(requests, "/assessments");
      expect(reads.map(req => new URL(req.url()).searchParams.get("cycleId"))).toEqual(["qa-cycle"]);
      expect(await words(page, "평가표 초안이 생겼어요").count()).toBe(0);
      const creates = calls(requests, "/first-time");
      expect(creates).toHaveLength(1);
      expect(creates[0].method()).toBe("POST");
      const created = object(creates[0].postDataJSON());
      const { answers: sent, defaults, requestId, ...sentScope } = created;
      expect(sentScope).toStrictEqual(scope);
      expectAnswers(sent, { ...resumedAnswers, presence: marks });
      expect(requestId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/i));
      expect(defaults).toMatchObject({ owner: "합성 담당", personInCharge: "합성 담당", due: expect.any(String), conductedFrom: expect.any(String) });
      expect(await page.getByRole("heading", { name: "정하기", exact: true }).count()).toBe(1);
      expect(await stored(page)).toBeNull();
    }), 60_000);

  it("자동 저장 거절 시 제외·포함·미응답을 모두 복원하고 사라진 일은 제외한다", () =>
    run(async f => {
      f.state.rejectOnce = true;
      await openResume(f.page, validPacket());
      await agree(f.page);
      await button(f.page, "다시 저장").waitFor();
      await f.page.getByText(/합성 저장 거절/).first().waitFor();
      await expectMark(f.page, A, "빼기");
      await expectMark(f.page, B, "있어요");
      await expectMark(f.page, D, null);
      expect(await words(f.page, C.hazard).count()).toBe(0);
      const writes = calls(f.requests, "/first-time");
      expect(writes).toHaveLength(1);
      const first = object(writes[0].postDataJSON());
      expectAnswers(first.answers, { ...resumedAnswers, presence: marks });

      // delta_12 §1: preserve semantic answers without restoring defaults or type from attempt.
      const raw = await stored(f.page);
      expect(raw).not.toBeNull();
      const kept = object(JSON.parse(raw!));
      expect(kept).toMatchObject({ v: 3, requestId: first.requestId });
      expect(kept).not.toHaveProperty("attempt");
      expectAnswers(v2AsPresence(kept.answers), { ...resumedAnswers, presence: marks });
      // 넘겨받은 보관본에 화면 밖 표시가 없었으므로 화면에 있던 표시만 잇는다.
      expectLastMarks(kept.answers, marks);
      await f.page.reload();
      const manual = button(f.page, "평가표 만들기");
      const landed = f.page.getByRole("heading", { name: "정하기", exact: true });
      await manual.or(landed).first().waitFor();
      expect(calls(f.requests, "/first-time")).toHaveLength(1);
      await expectMark(f.page, A, "빼기");
      await expectMark(f.page, B, "있어요");
      await expectMark(f.page, D, null);
      expect(await words(f.page, C.hazard).count()).toBe(0);
      await manual.click();
      await landed.waitFor();
      const retries = calls(f.requests, "/first-time");
      expect(retries).toHaveLength(2);
      expect(retries[1].postDataJSON()).toMatchObject({ requestId: first.requestId, answers: first.answers });
      expect(await stored(f.page)).toBeNull();
    }), 60_000);

  it("회원이 한 번 이어 연 뒤 새로 고치면 업종 화면을 열고 제안본을 다시 요청하지 않는다", () =>
    run(async f => {
      await openResume(f.page, validPacket());
      await agree(f.page);
      await f.page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
      const writes = calls(f.requests, "/first-time");
      expect(writes).toHaveLength(1);
      expectAnswers(object(writes[0].postDataJSON()).answers, { ...resumedAnswers, presence: marks });
      expect(calls(f.requests, "/first-time-preview")).toHaveLength(1);
      expect(await stored(f.page)).toBeNull();
      const offset = f.requests.length;
      await f.page.reload();
      await expectPicker(f, offset);
      expect(calls(f.requests, "/first-time")).toHaveLength(1);
    }), 60_000);

  it.each([
    ["깨진 JSON", "{"],
    ["버전 2만 있는 값", '{"v":2}'],
    ["버전 1만 있는 값", '{"v":1}'],
    ["11분이 지난 현재 답", validPacket(Date.now() - 11 * 60_000)],
  ])("%s으로 회원 화면을 열면 업종 화면을 보이고 제안본은 요청하지 않는다",
    async (_label, raw) => run(async f => {
      await openResume(f.page, raw);
      await expectPicker(f, 0);
    }), 60_000);

  it("음식점판은 음식점 세 가지와 한식 음식점의 일곱 가지 일을 표시한다", () =>
    run(async f => {
      const { page } = f;
      await page.goto(`${harness.baseUrl}/#off`);
      const skip = button(page, "건너뛰기");
      const kinds = words(page, "어떤 음식점인가요?");
      await skip.or(kinds).first().waitFor();
      if (await skip.isVisible()) await skip.click();
      await kinds.waitFor();
      const toggles = page.getByRole("button").and(page.locator("[aria-pressed]"));
      expect(await toggles.count()).toBe(3);
      for (const name of ["한식 음식점", "중식 음식점", "그 밖의 음식점"]) {
        await toggles.and(button(page, name)).waitFor();
      }
      await button(page, "한식 음식점").click();
      if (await kinds.isVisible()) await button(page, "다음").click();

      const jobs = words(page, "가게에서 어떤 일을 하나요?").or(words(page, "어떤 일을 하나요?"));
      const edit = button(page, "일 고치기");
      await edit.or(jobs).first().waitFor();
      if (await edit.isVisible()) await edit.click();
      await jobs.waitFor();
      const group = page.getByRole("group", { name: "하는 일", exact: true });
      const area = await group.isVisible() ? group : page;
      const choices = area.getByRole("checkbox")
        .or(area.getByRole("button").and(page.locator("[aria-pressed]")));
      await expect.poll(() => choices.count()).toBe(7);
      for (const choice of await choices.all()) await choice.waitFor({ state: "visible" });
      expect(await stored(page)).toBeNull();
      expect(calls(f.requests, "/first-time")).toHaveLength(0);
    }), 60_000);
});
