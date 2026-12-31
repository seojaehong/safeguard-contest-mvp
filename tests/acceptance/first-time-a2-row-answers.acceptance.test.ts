import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const origin = "http://127.0.0.1";
const business = "90101";
const guestApi = "/api/risk-v0/first-time-guest/";
const ledger = "/api/risk-v0/ledger/";
const industry = "건물등의종합관리사업";
const jobs = [
  { id: "T00001", label: "합성 준비" },
  { id: "T00002", label: "합성 마무리" },
  { id: "T00003", label: "합성 정리" },
  { id: "T00004", label: "합성 보조" },
  { id: "T00005", label: "합성 추가" },
];
const [prep, finish, cleanup, filler, extension] = jobs;
const slip = "합성 넘어짐";
const other = "합성 보조 위험";
function row(job: typeof prep, n: number, harmLabel = slip) {
  return {
    jobId: job.id, job: job.label, originalJob: "합성 공통 작업",
    key: `${job.id}:C-${n}`, group: `C-${n}`, question: `합성 질문 ${n}인가요?`,
    harmCode: harmLabel === slip ? "SLIP" : "QA-AUX", harmLabel,
    hazard: `합성 위험 문장 (${n})`, controlMeasure: `${job.label}의 합성 대책 ${n}`,
  };
}
const A = row(prep, 0);
const B = row(finish, 0);
const C = row(cleanup, 1);
const D = row(prep, 2);
type Row = typeof A;
type Presence = Record<string, "yes" | "no" | "unknown">;
type Body = { answers: { jobs: string[]; presence: Presence } };

// Group 40 belongs to an independently selectable job. Removing it produces exactly 40 groups.
function catalog(targets: Row[], additional: Row[] = []) {
  const existing = [...targets, ...additional];
  return [...existing, ...Array.from({ length: 41 }, (_, n) =>
    row(n === 40 ? extension : filler, n, other),
  ).filter(item => !existing.some(r => r.group === item.group))];
}

describe("처음 만들어요 A2 행별 답", { timeout: 45_000 }, () => {
  let browser: Browser;
  let script: string;
  let css: string;
  let page: Page;
  let rows: Row[];
  let shown: Row[];
  let errors: string[];
  let rejectResume = false;
  let creates: Body[];
  beforeAll(async () => {
    const result = await build({
      envDir: false, configFile: false, publicDir: false, logLevel: "error",
      resolve: { alias: { "@": resolve(".") } },
      oxc: { jsx: { runtime: "automatic", development: false } },
      define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
        "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(origin),
        "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
      },
      build: { write: false, lib: {
        entry: resolve("tests/helpers/first-time-industry-page.ts"), name: "Workspace", formats: ["iife"],
      } },
    });
    const bundle = Array.isArray(result) ? result[0] : result;
    const chunk = "output" in bundle && bundle.output.find(item => item.type === "chunk");
    const style = "output" in bundle && bundle.output.find(item => item.type === "asset" && item.fileName.endsWith(".css"));
    if (!chunk || !style || style.type !== "asset") throw new Error("Missing first-time UI bundle or stylesheet");
    script = chunk.code;
    css = typeof style.source === "string" ? style.source : new TextDecoder().decode(style.source);
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 60_000);
  beforeEach(async () => {
    const cycle = { id: "qa-cycle", cycle_label: "합성 회차", status: "draft", assessment_type: "initial" };
    let saved: Row[] = [];
    rows = [A, B, C, D]; // delta_12 §5: three distinct risk sentences.
    shown = [];
    errors = [];
    rejectResume = false;
    creates = [];
    page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(15_000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const { pathname, origin: host } = new URL(route.request().url());
      if (host !== origin) return route.abort();
      switch (pathname) {
        case "/":
          return route.fulfill({ contentType: "text/html; charset=utf-8", body:
            '<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></html>' });
        case "/app.css": return route.fulfill({ contentType: "text/css", body: css });
        case "/app.js": return route.fulfill({ contentType: "application/javascript", body: script });
        case "/login": return route.fulfill({ contentType: "text/html", body: "<h1>Fixture login</h1>" });
        case "/fixture-session": return route.fulfill({ json: {
          access_token: "synthetic", refresh_token: "fixture", expires_at: 4102444800,
          user: { id: "worker", aud: "authenticated", user_metadata: {}, app_metadata: {} },
        } });
        case ledger + "context": return route.fulfill({ json: { organizations: [{
          id: "org", name: "합성 조직", sites: [{ id: "site", name: "합성 현장" }],
        }] } });
        case ledger + "cycles": return route.fulfill({ json: { cycles: saved.length ? [cycle] : [] } });
        case guestApi + "jobs":
        case ledger + "first-time-jobs": return route.fulfill({ json: {
          jobs: jobs.map(job => ({ ...job, initial: true })),
        } });
        case guestApi + "preview":
        case ledger + "first-time-preview": {
          const { answers } = route.request().postDataJSON() as Body;
          shown = rows.filter(r => answers.jobs.includes(r.jobId));
          return route.fulfill({ json: { rows: shown, customJobCandidates: [] } });
        }
        case guestApi + "draft": {
          const { answers } = route.request().postDataJSON() as Body;
          return route.fulfill({ json: { rows: shown.filter(r => answers.presence[r.key] !== "no")
            .map(r => ({ ...r, needsCheck: answers.presence[r.key] !== "yes" })) } });
        }
        case ledger + "first-time": {
          const { answers } = route.request().postDataJSON() as Body;
          creates.push(route.request().postDataJSON() as Body);
          if (rejectResume) {
            rejectResume = false;
            return route.fulfill({ status: 422, json: { message: "합성 자동 저장 실패" } });
          }
          saved = shown.filter(r => answers.presence[r.key] !== "no");
          return route.fulfill({ json: { cycleId: cycle.id, cycleLabel: cycle.cycle_label, rowCount: saved.length,
            needsCheck: saved.filter(r => answers.presence[r.key] !== "yes").length, excluded: shown.length - saved.length } });
        }
        case ledger + "assessments": return route.fulfill({ json: { cycle, bindings: [], scales: [],
          assessments: saved.map(r => ({ id: r.key, firstTime: true, anchorRow: null, anchorSheet: null,
            scaleId: null, acceptable: "acceptable", scale: { riskLevel: "하" },
            fields: { process: r.job, hazard: r.hazard, controlMeasure: r.controlMeasure, owner: "반장", due: "2026-12-23" } })) } });
        case ledger + "scales": return route.fulfill({ json: { builtins: [], registered: [] } });
        case ledger + "actions": return route.fulfill({ json: { actions: [] } });
        case ledger + "decisions": return route.fulfill({ json: { decisions: [] } });
        case ledger + "records": return route.fulfill({ json: { participation: [], sharing: [], tbmCards: [] } });
        case ledger + "quality": return route.fulfill({ json: { policy: "reason", summary: { required: 1, warning: 0 },
          findings: [{ ruleId: "RQ-P01", level: "required", target: { kind: "cycle" }, basis: [], message: "근로자 참여 기록이 없습니다." }] } });
        case ledger + "usage": return route.fulfill({ json: {} });
        default: return route.abort();
      }
    });
  });
  afterEach(async () => {
    await page?.close();
    expect(errors).toEqual([]);
  });

  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  const click = (name: string | RegExp) => button(name).click();
  const start = () => button(/^처음 만들어요/);
  const enter = () => click("질문으로 하나씩 확인하기");
  const back = () => click("이전");
  const next = () => click("다음 질문");
  const defer = () => click(/^모르겠어요/);
  const article = (r: Row) => page.getByRole("article")
    .filter({ has: page.getByText(r.hazard, { exact: true }) }).filter({ hasText: r.job });
  async function reveal(r: Row) {
    if (!(await article(r).isVisible())) await click(new RegExp(r.job + ".*위험"));
    await article(r).waitFor();
  }
  const mark = async (r: Row, action: "빼기" | "있어요") => {
    await reveal(r);
    await article(r).getByRole("button", { name: action, exact: true }).click();
  };
  async function guest() {
    await page.goto(origin + "/#guest");
    const picker = page.getByRole("searchbox", { name: "업종 검색" });
    await start().or(picker).first().waitFor();
    if (await start().isVisible()) await start().click();
    await picker.fill(industry);
    await click(new RegExp(industry));
    await page.getByRole("heading", { name: "어떤 곳인가요?", exact: true }).waitFor();
    await page.getByRole("group", { name: "사업 유형" }).getByRole("button").first().click();
    await button("일 더하거나 빼기").waitFor();
  }
  async function editJobs(changes: [typeof prep, boolean][]) {
    await click("일 더하거나 빼기");
    for (const [job, selected] of changes) {
      await page.getByRole("checkbox", { name: job.label, exact: true }).setChecked(selected);
    }
    await click("다음");
    await button("일 더하거나 빼기").waitFor();
  }
  async function proposal(editLabel = "일 더하거나 빼기") {
    // Walk the actual question history, including a reopened summary.
    for (let i = 0; i < 45 && !(await button(editLabel).isVisible()); i++) await back();
    await button(editLabel).waitFor();
  }
  async function expectRow(r: Row, value: "yes" | "no" | "unknown" | "unanswered") {
    await reveal(r);
    const card = article(r);
    await card.waitFor();
    for (const [label, pressed] of [["있어요", value === "yes"], ["빼기", value === "no"]] as const) {
      expect.soft(await card.getByRole("button", { name: label, exact: true }).getAttribute("aria-pressed"), r.key + " " + label)
        .toBe(String(pressed));
    }
    if (value === "unknown" || value === "unanswered") {
      expect.soft(await card.innerText(), r.key).toMatch(value === "unknown" ? /현장\s*확인/ : /제안|미응답|답하지 않|아직 답/);
    }
  }

  // delta_12 §5: open and edit the answer for a single risk sentence.
  const summary = () => page.getByTestId("first-time-review");
  const prompt = (r: Row) => new RegExp(r.hazard.replace(/[()]/g, "\\$&") + "|" + r.question.replace("?", "\\?"), "u");
  const group = (r: Row) => page.getByRole("group", { name: prompt(r) });
  async function revisit(r: Row) {
    await summary().getByRole("button", { name: prompt(r) }).click();
    await group(r).waitFor();
  }
  async function finishQuestions() {
    for (let i = 0; i < 43 && !(await summary().isVisible()); i++) await defer();
    await summary().waitFor();
  }
  async function submit(expected: Presence, member = false, skip = false) {
    const endpoint = member ? ledger + "first-time" : guestApi + "draft";
    const [request] = await Promise.all([
      page.waitForRequest(req => new URL(req.url()).pathname === endpoint && req.method() === "POST"),
      click(skip ? /^남은 질문/ : member ? (await button("다시 저장").isVisible() ? "다시 저장" : "평가표 만들기") : "평가표 초안 보기"),
    ]);
    expect.soft((request.postDataJSON() as Body).answers.presence, endpoint).toStrictEqual(expected);
    if (member) {
      await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
      expect(creates).toHaveLength(2);
      expect(creates[1].answers.presence).toStrictEqual(expected);
      expect(await page.getByText("평가표 초안이 생겼어요").count()).toBe(0);
    }
    else await page.getByRole("table", { name: "평가표 초안" }).waitFor();
  }
  async function saveForLogin() {
    await Promise.all([page.waitForURL(origin + "/login?next=/tools/risk-ledger"), click("로그인하고 이어서 저장")]);
  }
  const memberPage = (query = "") => page.goto(origin + "/" + query + "#workspace-resume");
  // Exercise all edit and provenance assertions after a rejected automatic save.
  async function resume(expected: Presence = {}) {
    rejectResume = true;
    await memberPage();
    // delta_21 116항: 로그인만으로는 만들지 않고 「여기에 저장」을 눌러야 만든다.
    await button("여기에 저장").waitFor();
    expect(creates).toHaveLength(0);
    await click("여기에 저장");
    await page.getByText(/합성 자동 저장 실패/).first().waitFor();
    await button("다시 저장").waitFor();
    await button("일 더하거나 빼기").waitFor();
    expect(creates).toHaveLength(1);
    expect(creates[0].answers.presence).toStrictEqual(expected);
  }
  async function chooseShort(keep: Row[]) {
    await click("있어요");
    const choice = page.getByRole("group", { name: "이 위험이 있는 일" });
    for (const r of [A, B]) {
      const item = choice.getByRole("button", { name: r.job, exact: true });
      const wanted = keep.includes(r);
      if ((await item.getAttribute("aria-pressed") === "true") !== wanted) await item.click();
      expect(await item.getAttribute("aria-pressed")).toBe(String(wanted));
    }
    await next();
  }

  it("1 · 상반된 제안본 표시를 보존하고 같은 문장에 직접 답한 뒤에만 함께 바꾼다", async () => {
    rows = [A, B];
    await guest();
    await mark(A, "있어요");
    await mark(B, "빼기");
    await enter();
    await revisit(A);
    await defer();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, "no");
    await submit({ [A.key]: "yes", [B.key]: "no" });
    await click("답 다시 보기");
    await enter();
    await revisit(A);
    await click("없어요");
    await proposal();
    await expectRow(A, "no");
    await expectRow(B, "no");
    await submit({ [A.key]: "no", [B.key]: "no" });
    await click("답 다시 보기");
    await enter();
    await revisit(A);
    await defer();
    await proposal();
    await expectRow(A, "unknown");
    await expectRow(B, "unknown");
    await submit({ [A.key]: "unknown", [B.key]: "unknown" });
  });

  it("2 · 같은 문장의 답을 다시 확정해도 다른 두 문장의 표시와 네 행의 요청이 유지된다", async () => {
    await guest();
    await mark(D, "있어요");
    await enter();
    await chooseShort([A]);
    await group(C).waitFor();
    await click("있어요");
    await revisit(A);
    await chooseShort([A]);
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, "no");
    await expectRow(C, "yes");
    await expectRow(D, "yes");
    await submit({ [A.key]: "yes", [B.key]: "no", [C.key]: "yes", [D.key]: "yes" });
  });

  it.each(["같은 화면", "로그인 이어 쓰기"])("3 · %s에서 전부 현장 확인인 질문을 다시 연다", async variant => {
    await guest();
    await enter();
    await finishQuestions();
    const unknown = Object.fromEntries([A, B, C, D].map(r => [r.key, "unknown" as const]));
    if (variant === "로그인 이어 쓰기") {
      await submit(unknown);
      await saveForLogin();
      await resume(unknown);
      await enter();
    }
    await revisit(A);
    await click("있어요");
    const scope = page.getByRole("group", { name: "이 위험이 있는 일" });
    expect(await scope.getByRole("button").count()).toBe(2);
    for (const r of [A, B]) {
      expect(await scope.getByRole("button", { name: r.job, exact: true }).count()).toBe(1);
    }
    await back();
    await defer();
    await revisit(A);
    await click("없어요");
    await revisit(A);
    await defer();
    for (const r of [C, D]) {
      await revisit(r);
      await defer();
    }
    await proposal();
    for (const r of [A, B, C, D]) await expectRow(r, "unknown");
    await submit(unknown, variant === "로그인 이어 쓰기");
  });

  it("4 · 모르겠어요는 제안본 두 표시를 보존하고 질문에서 뺀 행을 초안에 돌려놓는다", async () => {
    await guest();
    await mark(A, "빼기");
    await mark(B, "있어요");
    await enter();
    await group(C).waitFor();
    await click("없어요");
    await defer(); // D
    await revisit(A);
    const before = await page.locator("body").innerText();
    await defer();
    const after = await page.locator("body").innerText();
    expect([before, after].some(text => text.split("\n").some(line =>
      /2\s*(개|행)/.test(line) && /그대로|유지|보존/.test(line)))).toBe(true);
    await revisit(C);
    await defer();
    await proposal();
    await expectRow(A, "no");
    await expectRow(B, "yes");
    await expectRow(C, "unknown");
    await expectRow(D, "unknown");
    await submit({ [A.key]: "no", [B.key]: "yes", [C.key]: "unknown", [D.key]: "unknown" });
    const table = page.getByRole("table", { name: "평가표 초안" });
    const draftRow = (r: Row) => table.getByRole("row").filter({ hasText: r.controlMeasure });
    expect(await draftRow(A).count()).toBe(0);
    for (const r of [B, C, D]) expect(await draftRow(r).isVisible()).toBe(true);
  });

  it("5 · 일을 교체하면 같은 문장의 새 행에만 새 답을 기록한다", async () => {
    rows = [A, B, C];
    await guest();
    await editJobs([[finish, false]]);
    await mark(A, "빼기");
    await enter();
    await group(C).waitFor();
    await defer();
    await proposal();
    await expectRow(C, "unknown");
    await editJobs([[finish, true], [cleanup, false]]);
    await expectRow(A, "no");
    await expectRow(B, "unanswered");
    expect(await article(C).count()).toBe(0);
    await enter();
    await group(B).waitFor();
    await click("있어요");
    await proposal();
    await expectRow(A, "no");
    await expectRow(B, "yes");
    await submit({ [A.key]: "no", [B.key]: "yes" });
    await click("답 다시 보기");
    await enter();
    await revisit(A);
    await defer();
    await submit({ [A.key]: "no", [B.key]: "unknown" });
  });

  it.each(["이전 후 생성", "복원한 출처 확인"])("6 · 비회원 초안에서 로그인한 뒤 %s", async action => {
    await guest();
    await mark(A, "빼기");
    await enter();
    await click("있어요"); // B is the only unanswered row in the current question.
    await defer(); // C is unknown and D is unanswered.
    await proposal();
    const expected: Presence = { [A.key]: "no", [B.key]: "yes", [C.key]: "unknown" };
    await submit(expected);
    await saveForLogin();
    await resume(expected);
    await expectRow(A, "no");
    await expectRow(B, "yes");
    await expectRow(C, "unknown");
    await expectRow(D, "unanswered");
    await enter();
    await group(D).waitFor();
    if (action === "복원한 출처 확인") {
      await defer();
      await revisit(A);
      await defer();
      await proposal();
      await expectRow(A, "no");
      for (const r of [B, C, D]) await expectRow(r, "unknown");
      await submit({ [A.key]: "no", [B.key]: "unknown", [C.key]: "unknown", [D.key]: "unknown" }, true);
    } else {
      await proposal();
      await expectRow(C, "unknown");
      await expectRow(D, "unanswered");
      await submit(expected, true);
    }
  });

  it.each(["두 번째 열기", "10분 만료", "미허용 업종"])("6 · 화면에서 저장한 답을 %s에서 복원하지 않는다", async reason => {
    await guest();
    await mark(A, "빼기");
    const savedAt = new Date("2030-01-01T01:00:00Z");
    await page.clock.setFixedTime(savedAt);
    await submit({ [A.key]: "no" });
    await saveForLogin();
    if (reason === "두 번째 열기") {
      await memberPage();
      // delta_21 116항: 로그인만으로는 만들지 않고 「여기에 저장」을 눌러야 만든다.
      await button("여기에 저장").waitFor();
      expect(creates).toHaveLength(0);
      await click("여기에 저장");
      await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
      expect(creates).toHaveLength(1);
      expect(creates[0].answers.presence).toStrictEqual({ [A.key]: "no" });
    }
    if (reason === "10분 만료") await page.clock.setFixedTime(new Date(savedAt.getTime() + 600_000));
    // Wait for the scoped workspace before checking whether it chose the resume path.
    const previews: string[] = [];
    page.on("request", req => {
      if (new URL(req.url()).pathname === ledger + "first-time-preview") previews.push(req.url());
    });
    await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === ledger + "cycles"),
      reason === "두 번째 열기" ? page.reload() : memberPage(reason === "미허용 업종" ? "?restaurant=1" : ""),
    ]);
    await start().waitFor();
    expect(await button("일 고치기").isVisible()).toBe(false);
    expect(await button("일 더하거나 빼기").isVisible()).toBe(false);
    expect(await page.getByText("비회원으로 고른 내용을 이어서 열었어요.").isVisible()).toBe(false);
    expect(previews).toHaveLength(0);
    expect(creates).toHaveLength(reason === "두 번째 열기" ? 1 : 0);
  });

  it.each([1, 2])("7 · delta_12 §2 · 구버전 v%i의 제외·현장 확인 표시는 되살리지 않는다", async version => {
    await page.goto(origin + "/login");
    await page.evaluate(({ business, jobs, version, a, c }) => {
      const marks = version === 1 ? { presence: { [a]: "no", [c]: "unknown" } }
        : { rowAnswers: { [a]: { value: "no", source: "proposal" }, [c]: { value: "unknown", source: "question" } } };
      sessionStorage.setItem("safeclaw:first-time-carry", JSON.stringify({
        v: version, savedAt: Date.now(), answers: { business, jobs, ...marks },
      }));
    }, { business, jobs: jobs.map(job => job.id), version, a: A.key, c: C.key });
    await memberPage();
    await page.getByText("사이트가 새로 바뀌어 고른 내용을 이어 쓰지 못했어요. 다시 골라 주세요.", { exact: true }).waitFor();
    expect(await page.evaluate(() => sessionStorage.getItem("safeclaw:first-time-carry"))).toBeNull();
    expect(creates).toEqual([]);
    expect(await button("평가표 만들기").count()).toBe(0);
    await start().click();
    await page.getByRole("searchbox", { name: "업종 검색" }).waitFor();
  });

  it("8 · 같은 위험의 선택을 바꿔도 이전을 누르면 제안본 표시와 출처가 남는다", async () => {
    rows = [A, B];
    await guest();
    await mark(A, "있어요");
    await mark(B, "빼기");
    await enter();
    await revisit(A);
    await click("있어요");
    const choice = page.getByRole("group", { name: "이 위험이 있는 일" });
    const retained = choice.getByRole("button", { name: A.job, exact: true });
    const extra = choice.getByRole("button", { name: B.job, exact: true });
    expect(await retained.getAttribute("aria-pressed")).toBe("true");
    expect(await extra.getAttribute("aria-pressed")).toBe("false");
    await extra.click();
    expect(await extra.getAttribute("aria-pressed")).toBe("true");
    await back();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, "no");
    await submit({ [A.key]: "yes", [B.key]: "no" });
    await click("답 다시 보기");
    await enter();
    await revisit(A);
    await defer();
    await submit({ [A.key]: "yes", [B.key]: "no" });
  });

  it.each(["이전 후 건너뛰기", "다음 질문으로 확정"])("8 · 미응답 두 행을 열고 %s", async action => {
    rows = [A, B];
    await guest();
    await enter();
    await click("있어요");
    const choice = page.getByRole("group", { name: "이 위험이 있는 일" });
    for (const r of [A, B]) {
      expect(await choice.getByRole("button", { name: r.job, exact: true }).getAttribute("aria-pressed")).toBe("true");
    }
    if (action === "이전 후 건너뛰기") {
      await back();
      await proposal();
      await expectRow(A, "unanswered");
      await expectRow(B, "unanswered");
      await enter();
      await submit({}, false, true);
      for (const r of [A, B]) expect(await page.getByRole("table").getByRole("row").filter({ hasText: r.controlMeasure }).isVisible()).toBe(true);
    } else {
      await next();
      await proposal();
      await expectRow(A, "yes");
      await expectRow(B, "yes");
      await submit({ [A.key]: "yes", [B.key]: "yes" });
    }
  });

  async function shortDraft(one: boolean) {
    rows = catalog([A, B, C]);
    await guest();
    await editJobs([[extension, false]]);
    await enter();
    await group(A).waitFor();
    await chooseShort(one ? [A] : []);
    await group(C).waitFor();
    await defer();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, one ? "no" : "yes");
    await submit({ [A.key]: "yes", [B.key]: one ? "no" : "yes", [C.key]: "unknown" });
  }
  const shortCases = [{ label: "A만 선택", one: true }, { label: "선택 없음", one: false }];
  it.each(shortCases)("9 · 짧은 질문의 $label 결과와 명시적 현장 확인을 전송한다", async ({ one }) => {
    await shortDraft(one);
  });
  it.each(shortCases)("9 · delta_12 §5 · 40→41개여도 $label 답과 다른 위험의 출처가 섞이지 않는다", async ({ one }) => {
    await shortDraft(one);
    await click("답 다시 보기");
    await editJobs([[extension, true]]);
    await expectRow(A, "yes");
    await expectRow(B, one ? "no" : "yes");
    await expectRow(C, "unknown");
    await enter();
    const progress = page.getByTestId("first-time-progress");
    expect(await progress.innerText()).toMatch(/\/\s*41$/u);
    await finishQuestions();
    await revisit(A);
    await defer();
    await proposal();
    await expectRow(A, "unknown");
    await expectRow(B, "unknown");
    await expectRow(C, "unknown");
    await submit(Object.fromEntries(shown.map(r => [r.key, "unknown" as const])));
  });
});
