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
const question = (label: string) => `${label} 위험이 있나요?`;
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
  afterAll(async () => { await browser?.close(); });
  beforeEach(async () => {
    rows = catalog([A, B, C, D]);
    shown = [];
    errors = [];
    page = await browser.newPage({ serviceWorkers: "block" });
    page.setDefaultTimeout(4_000);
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
        case ledger + "cycles": return route.fulfill({ json: { cycles: [] } });
        case guestApi + "jobs":
        case ledger + "first-time-jobs": return route.fulfill({ json: { jobs } });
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
        case ledger + "first-time": return route.fulfill({ json: {
          cycleId: "qa-cycle", cycleLabel: "합성 회차", rowCount: 2, needsCheck: 1, excluded: 1,
        } });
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
  const mark = (r: Row, action: "빼기" | "있어요") => article(r).getByRole("button", { name: action, exact: true }).click();
  const review = () => button(new RegExp(question(slip).slice(0, -1)));
  const box = (r: Row) => page.getByRole("checkbox", { name: new RegExp(r.hazard.replace(/[()]/g, "\\$&")) });
  async function guest() {
    await page.goto(origin + "/#guest");
    const picker = page.getByRole("searchbox", { name: "업종 검색" });
    await start().or(picker).first().waitFor();
    if (await start().isVisible()) await start().click();
    await picker.fill(industry);
    await click(new RegExp(industry));
    await button("일 고치기").waitFor();
  }
  async function editJobs(changes: [typeof prep, boolean][]) {
    await click("일 고치기");
    for (const [job, selected] of changes) {
      await page.getByRole("checkbox", { name: job.label, exact: true }).setChecked(selected);
    }
    await click("다음");
    await button("일 고치기").waitFor();
  }
  async function proposal() {
    // Walk the actual question history, including a reopened summary.
    for (let i = 0; i < 12 && !(await button("일 고치기").isVisible()); i++) await back();
    await button("일 고치기").waitFor();
  }
  async function expectRow(r: Row, value: "yes" | "no" | "unknown" | "unanswered") {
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
  async function summary() {
    // Auxiliary risks form a separate long question and never contribute yes/no to the request.
    if (await page.getByRole("group", { name: question(other), exact: true }).isVisible()) await defer();
    await review().waitFor();
  }
  async function slipQuestion() {
    await enter();
    if (!(await page.getByRole("group", { name: question(slip), exact: true }).isVisible())) {
      await summary();
      await review().click();
    }
    await page.getByRole("group", { name: question(slip), exact: true }).waitFor();
  }
  async function detail(mode: "있어요" | "없어요") {
    await click(mode);
    await button("다음 질문").waitFor();
    for (const disclosure of await page.locator("details:not([open]) > summary:visible").all()) await disclosure.click();
  }
  async function mixed(r: Row) {
    const control = box(r);
    expect.soft(await control.getAttribute("aria-checked"), "공유 칸의 접근성 상태").toBe("mixed");
    // Each fixture has just one shared checkbox. Allow the counts next to it or in its label.
    const visibleText = await page.locator("body").innerText();
    expect.soft(visibleText).toMatch(/있음\s*1개/);
    expect.soft(visibleText).toMatch(/없음\s*1개/);
  }
  async function submit(expected: Presence, member = false, skip = false) {
    const endpoint = member ? ledger + "first-time" : guestApi + "draft";
    const [request] = await Promise.all([
      page.waitForRequest(req => new URL(req.url()).pathname === endpoint && req.method() === "POST"),
      click(skip ? /^남은 질문/ : member ? "평가표 만들기" : "평가표 초안 보기"),
    ]);
    expect.soft((request.postDataJSON() as Body).answers.presence, endpoint).toStrictEqual(expected);
    if (member) await page.getByText("평가표 초안이 생겼어요", { exact: true }).waitFor();
    else await page.getByRole("table", { name: "평가표 초안" }).waitFor();
  }
  async function saveForLogin() {
    await Promise.all([page.waitForURL(origin + "/login?next=/tools/risk-ledger"), click("로그인하고 이어서 저장")]);
  }
  const memberPage = (query = "") => page.goto(origin + "/" + query + "#workspace-resume");
  async function resume() {
    await memberPage();
    await page.getByText("비회원으로 고른 내용을 이어서 열었어요.").waitFor();
    await button("일 고치기").waitFor();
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

  it("1 · 한 칸의 상반된 두 표시를 보존하고 직접 누른 뒤에만 함께 바꾼다", async () => {
    rows = catalog([A, B]);
    await guest();
    await mark(A, "있어요");
    await mark(B, "빼기");
    await slipQuestion();
    await detail("없어요");
    expect(await page.getByRole("checkbox").count()).toBe(1);
    await mixed(A);
    await next();
    await summary();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, "no");
    await submit({ [A.key]: "yes", [B.key]: "no" });
    await click("답 다시 보기");
    // Merely confirming the mixed box must leave both proposal marks protected.
    await slipQuestion();
    await defer();
    await summary();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, "no");
    await slipQuestion();
    await detail("없어요");
    await mixed(A);
    await box(A).click();
    expect(await box(A).isChecked()).toBe(true);
    await next();
    await summary();
    await proposal();
    await expectRow(A, "no");
    await expectRow(B, "no");
    await submit({ [A.key]: "no", [B.key]: "no" });
    await click("답 다시 보기");
    await slipQuestion();
    await defer();
    await summary();
    await proposal();
    await expectRow(A, "unknown");
    await expectRow(B, "unknown");
    await submit({});
  });

  it("2 · 없어요 상세를 그대로 확정하면 네 행의 표시와 요청이 유지된다", async () => {
    await guest();
    await editJobs([[extension, false]]);
    await mark(D, "있어요");
    await enter();
    await chooseShort([A]);
    await click("있어요"); // C is the only row of its short question.
    await proposal();
    await editJobs([[extension, true]]);
    await slipQuestion();
    await detail("없어요");
    await mixed(A);
    for (const r of [C, D]) expect(await box(r).isChecked()).toBe(false);
    await next();
    await summary();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, "no");
    await expectRow(C, "yes");
    await expectRow(D, "yes");
    await submit({ [A.key]: "yes", [B.key]: "no", [C.key]: "yes", [D.key]: "yes" });
  });

  it.each(["같은 화면", "로그인 이어 쓰기"])("3 · %s에서 전부 현장 확인인 질문을 양방향으로 다시 연다", async variant => {
    await guest();
    await slipQuestion();
    await detail("있어요");
    for (const r of [A, C, D]) await box(r).uncheck();
    await next();
    await summary();
    if (variant === "로그인 이어 쓰기") {
      await submit({});
      await saveForLogin();
      await resume();
      await enter();
      await summary();
    }
    for (const mode of ["없어요", "있어요"] as const) {
      await review().click();
      await detail(mode);
      expect(await page.getByRole("checkbox").count()).toBe(3);
      expect(await page.getByRole("checkbox", { checked: true }).count()).toBe(0);
      await next();
      await summary();
      expect.soft(await review().innerText()).toMatch(/(?:없어요|없음|제외)\s*0\s*(?:개|행)/);
    }
    await proposal();
    for (const r of [A, B, C, D]) await expectRow(r, "unknown");
    await submit({}, variant === "로그인 이어 쓰기");
  });

  it("4 · 모르겠어요는 제안본 두 표시를 보존하고 질문에서 뺀 행을 초안에 돌려놓는다", async () => {
    await guest();
    await editJobs([[extension, false]]);
    await mark(A, "빼기");
    await mark(B, "있어요");
    await enter();
    await click("없어요"); // C
    await proposal();
    await expectRow(C, "no");
    await expectRow(D, "unanswered");
    await editJobs([[extension, true]]);
    await slipQuestion();
    const before = await page.locator("body").innerText();
    await defer();
    const after = await page.locator("body").innerText();
    expect.soft([before, after].some(text => text.split("\n").some(line =>
      /2\s*(개|행)/.test(line) && /그대로|유지|보존/.test(line))), "기존 표시 두 개를 유지한다는 안내").toBe(true);
    await summary();
    await proposal();
    await expectRow(A, "no");
    await expectRow(B, "yes");
    await expectRow(C, "unknown");
    await expectRow(D, "unknown");
    await submit({ [A.key]: "no", [B.key]: "yes" });
    const table = page.getByRole("table", { name: "평가표 초안" });
    const draftRow = (r: Row) => table.getByRole("row").filter({ hasText: r.controlMeasure });
    expect.soft(await draftRow(A).count()).toBe(0);
    for (const r of [B, C, D]) expect.soft(await draftRow(r).isVisible()).toBe(true);
  });

  it("5 · 일을 교체하면 공유 칸에 들어온 새 행만 기본 체크로 확정한다", async () => {
    rows = catalog([A, B, C], [row(filler, 1, other)]);
    await guest();
    await editJobs([[finish, false]]);
    await mark(A, "빼기");
    await slipQuestion();
    await defer();
    await proposal();
    await expectRow(C, "unknown");
    await editJobs([[finish, true], [cleanup, false]]);
    await expectRow(A, "no");
    await expectRow(B, "unanswered");
    expect(await article(C).count()).toBe(0);
    await slipQuestion();
    await detail("있어요");
    await mixed(A);
    await next();
    await summary();
    await proposal();
    await expectRow(A, "no");
    await expectRow(B, "yes");
    await submit({ [A.key]: "no", [B.key]: "yes" });
    await click("답 다시 보기");
    await slipQuestion();
    await defer();
    await summary();
    await submit({ [A.key]: "no" });
  });

  it.each(["이전 후 생성", "복원한 출처 확인"])("6 · 비회원 초안에서 로그인한 뒤 %s", async action => {
    await guest();
    await editJobs([[extension, false]]);
    await mark(A, "빼기");
    await enter();
    await click("있어요"); // Only B was unanswered in the first short question.
    await defer(); // C is explicitly unknown; D is still unanswered.
    await proposal();
    await editJobs([[extension, true]]);
    const expected: Presence = { [A.key]: "no", [B.key]: "yes" };
    await submit(expected);
    await saveForLogin();
    await resume();
    await expectRow(A, "no");
    await expectRow(B, "yes");
    await expectRow(C, "unknown");
    await expectRow(D, "unanswered");
    await slipQuestion();
    await detail("없어요");
    await mixed(A);
    expect.soft(await box(C).isChecked(), "이미 현장 확인한 C").toBe(false);
    expect.soft(await box(D).isChecked(), "아직 답하지 않은 D").toBe(true);
    await back();
    if (action === "복원한 출처 확인") {
      await defer();
      await summary();
      await proposal();
      await expectRow(A, "no");
      for (const r of [B, C, D]) await expectRow(r, "unknown");
      await submit({ [A.key]: "no" }, true);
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
      await resume();
      await expectRow(A, "no");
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
    expect(await page.getByText("비회원으로 고른 내용을 이어서 열었어요.").isVisible()).toBe(false);
    expect(previews).toHaveLength(0);
  });

  it.each(["모르겠어요", "직접 수정"])("7 · v1에서 가져온 제외 표시와 현장 확인 — %s", async action => {
    await page.goto(origin + "/login");
    await page.evaluate(({ business, jobs, presence }) => {
      sessionStorage.setItem("safeclaw:first-time-carry", JSON.stringify({
        v: 1, savedAt: Date.now(), answers: { business, jobs, presence },
      }));
    }, { business, jobs: jobs.map(job => job.id), presence: { [A.key]: "no", [C.key]: "unknown" } });
    await resume();
    const legacy = /이어서\s*가져온\s*표시/;
    await expectRow(A, "no");
    await expectRow(C, "unknown");
    expect.soft(await article(A).innerText()).toMatch(legacy);
    expect(await page.getByRole("button", { name: "빼기", exact: true, pressed: true }).count()).toBe(1);
    await slipQuestion();
    await detail("없어요");
    expect.soft(await box(A).isChecked()).toBe(true); // Protected A and the default for B.
    expect.soft(await box(C).isChecked()).toBe(false);
    await back();
    await defer();
    await summary();
    await proposal();
    await expectRow(A, "no");
    expect.soft(await article(A).innerText()).toMatch(legacy);
    for (const r of [B, C, D]) await expectRow(r, "unknown");
    if (action === "모르겠어요") {
      await submit({ [A.key]: "no" }, true);
      return;
    }
    await slipQuestion();
    await detail("있어요");
    await box(A).click();
    await next();
    await summary();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, "yes");
    expect.soft(await article(A).innerText()).not.toMatch(legacy);
    await slipQuestion();
    await defer();
    await summary();
    await proposal();
    await expectRow(A, "unknown");
    await expectRow(B, "unknown");
    await submit({}, true);
  });

  it("8 · 직접 바꾼 공유 칸에서 이전을 누르면 제안본 표시와 출처가 남는다", async () => {
    rows = catalog([A, B]);
    await guest();
    await mark(A, "있어요");
    await mark(B, "빼기");
    await slipQuestion();
    await detail("없어요");
    await box(A).click();
    expect(await box(A).isChecked()).toBe(true);
    await back();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, "no");
    await submit({ [A.key]: "yes", [B.key]: "no" });
    await click("답 다시 보기");
    await slipQuestion();
    await defer();
    await summary();
    await submit({ [A.key]: "yes", [B.key]: "no" });
  });

  it.each(["이전 후 건너뛰기", "다음 질문으로 확정"])("8 · 미응답 두 행을 열고 %s", async action => {
    rows = catalog([A, B]);
    await guest();
    await slipQuestion();
    await detail("없어요");
    expect.soft(await box(A).isChecked(), "미응답 두 행의 기본 체크").toBe(true);
    if (action === "이전 후 건너뛰기") {
      await back();
      await proposal();
      await expectRow(A, "unanswered");
      await expectRow(B, "unanswered");
      await enter();
      await submit({}, false, true);
      for (const r of [A, B]) {
        expect(await page.getByRole("table").getByRole("row").filter({ hasText: r.controlMeasure }).isVisible()).toBe(true);
      }
    } else {
      await next();
      await summary();
      await proposal();
      await expectRow(A, "no");
      await expectRow(B, "no");
      await submit({ [A.key]: "no", [B.key]: "no" });
    }
  });

  async function shortDraft(one: boolean) {
    rows = catalog([A, B, C]);
    await guest();
    await editJobs([[extension, false]]);
    await enter();
    await page.getByRole("group", { name: A.question, exact: true }).waitFor();
    await chooseShort(one ? [A] : []);
    await page.getByRole("group", { name: C.question, exact: true }).waitFor();
    await defer();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, one ? "no" : "yes");
    const pair: Presence = { [A.key]: "yes", [B.key]: one ? "no" : "yes" };
    await submit({ ...pair, [C.key]: "unknown" });
    return pair;
  }
  const shortCases = [{ label: "A만 선택", one: true }, { label: "선택 없음", one: false }];
  it.each(shortCases)("9 · 짧은 질문의 $label 결과와 명시적 현장 확인을 전송한다", async ({ one }) => {
    await shortDraft(one);
  });
  it.each(shortCases)("9 · 40→41개로 재편해도 $label 결과와 질문 출처를 유지한다", async ({ one }) => {
    const pair = await shortDraft(one);
    await click("답 다시 보기");
    await editJobs([[extension, true]]);
    await slipQuestion();
    await detail("있어요");
    if (one) await mixed(A);
    else expect(await box(A).isChecked()).toBe(true);
    expect(await box(C).isChecked()).toBe(false);
    await next();
    await summary();
    await proposal();
    await expectRow(A, "yes");
    await expectRow(B, one ? "no" : "yes");
    await submit(pair);
    await click("답 다시 보기");
    await slipQuestion();
    await defer();
    await summary();
    await submit({});
  });
});
