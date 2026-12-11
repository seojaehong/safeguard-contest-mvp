import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FIRST_TIME_JOBS, GUEST_JOB_LIMIT_MESSAGE, GUEST_MAX_JOBS } from "@/lib/risk-v0/first-time/choices";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import { build } from "vite";
import type { Page } from "playwright";
import { connectLocalNextBrowserHarness } from "./helpers/isolated-next-browser-harness";

const nextOrigin = process.env.FIRST_TIME_UI_NEXT_ORIGIN;
const path = "evaluation/first-time-industry-ui";
type Process = { code: string; name: string };
const snapshot: { reports: { business: string; processes: Process[] }[] } = JSON.parse(readFileSync("evaluation/first-time-all-industries/repro-all.json", "utf8"));
const jobs = snapshot.reports.find(row => row.business === "90101")!.processes.map(p => ({ id: p.code, label: p.name }));
const candidates = Array.from({ length: 5 }, (_, i) => ({ concept: "C-" + i, hazard: "세척 중 미끄러짐 " + (i + 1) }));

describe("처음 만들어요 업종 선택 화면", () => {
  let harness: Awaited<ReturnType<typeof connectLocalNextBrowserHarness>>;
  let html: string;
  beforeAll(async () => {
    const result = await build({ envDir: false, configFile: false, publicDir: false, logLevel: "error",
      resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: { write: false, lib: { entry: resolve("tests/helpers/first-time-industry-page.ts"), name: "Flow", formats: ["iife"] } } });
    const bundle = Array.isArray(result) ? result[0] : result;
    if (!("output" in bundle)) throw new Error("Missing test bundle");
    const js = bundle.output.find(o => o.type === "chunk");
    const css = bundle.output.find(o => o.type === "asset" && o.fileName.endsWith(".css"));
    if (!js || css?.type !== "asset") throw new Error("Missing component or stylesheet");
    html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css.source}</style><div id="root"></div><script>window.process={env:{},browser:true};</script><script>${js.code.replace(/<\/script/gi, "<\\/script")}</script></html>`;
    harness = await connectLocalNextBrowserHarness(nextOrigin ?? "http://127.0.0.1");
  }, 60000);
  afterAll(async () => { await harness?.stop(); });
  async function open(page: Page, enabled: boolean, requests: Record<string, unknown>[], guest = false) {
    page.on("pageerror", error => console.error(error.message));
    page.setDefaultTimeout(nextOrigin ? 12000 : 3500);
    page.setDefaultNavigationTimeout(35000);
    const livePage = Boolean(nextOrigin) && enabled && !guest;
    if (livePage) await page.addInitScript(() => {
      localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: "fixture-token", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: "worker", aud: "authenticated", user_metadata: {}, app_metadata: {} } }));
    });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== harness.baseUrl) return route.abort();
      if (livePage && !url.pathname.startsWith("/api/risk-v0/ledger/")) return route.continue();
      const pathname = url.pathname.replace(/^\/api\/risk-v0\/ledger/u, "");
      if (livePage) {
        const cycle = { id: "cycle", cycle_label: "최초 평가", assessment_type: "initial", status: "draft" };
        const workspace: Record<string, unknown> = {
          "/context": { organizations: [{ id: "org", name: "합성 조직", sites: [{ id: "site", name: "합성 현장" }] }] },
          "/cycles": { cycles: requests.length ? [cycle] : [] }, "/assessments": { cycle, assessments: [], bindings: [], scales: [] },
          "/scales": { builtins: [], registered: [] }, "/actions": { actions: [] }, "/decisions": { decisions: [] },
          "/records": { participation: [], sharing: [], tbmCards: [] },
          "/quality": { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] }, "/usage": {}
        };
        if (pathname in workspace) return route.fulfill({ json: workspace[pathname] });
      }
      if (pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
      if (pathname === "/brand/ClawMark.svg") return route.fulfill({ path: "public/brand/ClawMark.svg" });
      if (pathname === "/workplace") return route.fulfill({ json: { ok: true, rows: [{ name: "우리 사업장", address: "합성 주소", headcount: 7, band: "5to49", industry: "건물등의종합관리사업", restaurant: false }] } });
      if (pathname === "/first-time-jobs") return route.fulfill({ json: { jobs } });
      if (pathname === "/first-time-preview") return route.fulfill({ json: { customJobCandidates: candidates, rows: [{ key: jobs[0].id + ":C-X", job: jobs[0].label, group: "C-X", question: "넘어짐 위험", hazard: "바닥에서 넘어져요", controlMeasure: "물기를 닦아요" }] } });
      if (pathname === "/first-time") {
        requests.push(route.request().postDataJSON());
        return route.fulfill({ json: { cycleId: "cycle", cycleLabel: "최초 평가", rowCount: 2, needsCheck: 2, unreviewedCount: 2, excluded: 0 } });
      }
      return route.abort();
    });
    await page.goto(harness.baseUrl + (livePage ? "/tools/risk-ledger" : guest ? "/#guest" : enabled ? "/" : "/#off"));
    if (livePage) {
      await page.addStyleTag({ content: "nextjs-portal { display: none; }" });
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    }
  }
  const industrySearch = (page: Page) => page.getByRole("searchbox", { name: "업종 검색" });
  const recommended = (page: Page) => page.getByRole("group", { name: "조회한 업종과 가까워요" });
  const workplaces = (page: Page) => page.getByRole("list", { name: "조회한 사업장" });
  async function lookupWorkplace(page: Page, number = "1234567890") {
    await industrySearch(page).fill(number);
    await page.getByRole("button", { name: "사업자번호로 찾기" }).click();
  }
  async function selectMatchingWorkplace(page: Page) {
    await lookupWorkplace(page);
    await workplaces(page).getByRole("button", { name: /우리 사업장/ }).click();
    await recommended(page).getByRole("button", { name: /건물 관리/ }).waitFor();
  }

  it("조회 응답의 산재 코드가 업종명과 다르면 코드 업종 하나만 표시한다(낱말 맞추기 없음)", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await page.route("**/workplace", route => route.fulfill({ json: { ok: true, rows: [
        { name: "합성 사업장", address: "합성 주소", industry: "그 외 기타 일반목적용 기계 제조업",
          industryCode: "21831", ksicCode: "29199", headcount: null, band: "unknown", restaurant: false }
      ] } }));
      await lookupWorkplace(page);
      await workplaces(page).getByRole("button", { name: /합성 사업장/ }).click();
      const buttons = recommended(page).getByRole("button");
      await buttons.first().waitFor();
      const labels = await buttons.allTextContents();
      expect(labels).toHaveLength(1);
      expect(labels[0]).toContain("일반산업용기계장치");
    } finally { await page.close(); }
  });

  it("공단 업종과 가까운 업종이 없으면 직접 선택을 안내하고 검색하면 안내를 지운다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await page.route("**/workplace", route => route.fulfill({ json: { ok: true, rows: [
        { name: "합성 사업장", address: "합성 주소", industry: null, headcount: null, band: "unknown", restaurant: false }
      ] } }));
      await lookupWorkplace(page);
      await workplaces(page).getByRole("button", { name: /합성 사업장/ }).click();
      const note = page.getByRole("status").filter({ hasText: "가까운 업종을 찾지 못했어요. 직접 골라 주세요." });
      await note.waitFor();
      expect(await recommended(page).count()).toBe(0);
      await industrySearch(page).fill("창고");
      expect(await note.count()).toBe(0);
    } finally { await page.close(); }
  });

  it("추천을 표시할 때만 자주 쓰는 업종에서 같은 업종을 뺀다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await selectMatchingWorkplace(page);
      const common = page.getByRole("group", { name: "자주 쓰는 업종" }).getByRole("button", { name: /건물 관리/ });
      expect(await common.count()).toBe(0);
      await industrySearch(page).fill("2222222222");
      expect(await recommended(page).count()).toBe(0);
      await common.waitFor();
    } finally { await page.close(); }
  });

  it("다른 번호 조회가 실패하면 검색창을 비워도 지난 사업장 추천이 되살아나지 않는다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await selectMatchingWorkplace(page);
      await page.route("**/workplace", route => route.fulfill({ json: { ok: false, reason: "none" } }));
      await lookupWorkplace(page, "2222222222");
      const note = page.getByText("그 번호로 등록된 사업장을 찾지 못했어요. 직접 골라 주세요.");
      await note.waitFor();
      await industrySearch(page).fill("");
      expect(await note.count()).toBe(0);
      expect(await recommended(page).count()).toBe(0);
    } finally { await page.close(); }
  });

  it("비회원이 업종 검색어를 바꿔도 일 상한 안내가 남는다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, [], true);
      const manyJobs = Array.from({ length: GUEST_MAX_JOBS + 1 }, (_, i) => ({ id: `T${i}`, label: `합성 일 ${i}` }));
      await page.route("**/first-time-guest/jobs", route => route.fulfill({ json: { jobs: manyJobs } }));
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
      await page.getByRole("button", { name: /건물 관리/ }).click();
      const limit = page.getByText(GUEST_JOB_LIMIT_MESSAGE, { exact: true });
      await limit.waitFor();
      await page.getByRole("button", { name: "이전" }).click();
      await industrySearch(page).fill("창고");
      expect(await limit.isVisible()).toBe(true);
    } finally { await page.close(); }
  });

  it("회원 검색창의 Enter는 조회 가능한 번호로만 한 번 요청한다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      const bodies: unknown[] = [];
      page.on("request", request => {
        if (new URL(request.url()).pathname.endsWith("/workplace")) bodies.push(request.postDataJSON());
      });
      const search = industrySearch(page);
      await search.fill("123456789");
      await search.press("Enter");
      await search.fill("123-45-67890");
      await page.getByText("근로복지공단 공개 정보로 찾아요. 번호는 저장하지 않아요.").waitFor();
      await search.press("Enter");
      await workplaces(page).getByRole("button", { name: /우리 사업장/ }).waitFor();
      expect(bodies).toEqual([{ bizNo: "123-45-67890" }]);
    } finally { await page.close(); }
  });

  it("비회원 사업자번호 로그인 안내는 상태 알림으로 읽힌다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, [], true);
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
      await industrySearch(page).fill("1234567890");
      await page.getByRole("status").filter({ hasText: "사업자번호로 찾으려면 로그인하세요." }).waitFor();
    } finally { await page.close(); }
  });

  it("나가기 동작이 없는 업종판에는 이전 버튼을 그리지 않는다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await page.evaluate(() => { location.hash = "#noexit"; location.reload(); });
      await industrySearch(page).waitFor();
      expect(await page.getByRole("button", { name: "이전" }).count()).toBe(0);
      expect(await page.getByRole("progressbar", { name: "제안본 준비" }).count()).toBe(1);
    } finally { await page.close(); }
  });

  it("400 BAD_INPUT이면 번호 확인 문구를 표시하고 업종 검색을 계속할 수 있다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, true, []);
      await selectMatchingWorkplace(page);
      await lookupWorkplace(page);
      await workplaces(page).waitFor();
      const message = "사업자등록번호 10자리를 확인해 주세요"; // 서버 문구 그대로(ledger-api POST workplace)
      await page.route("**/workplace", route => route.fulfill({ status: 400, json: { ok: false, code: "BAD_INPUT", message } }));
      await page.getByRole("button", { name: "사업자번호로 찾기" }).click();
      const note = page.getByRole("status").filter({ hasText: message });
      await note.waitFor();
      expect(await workplaces(page).count()).toBe(0);
      await industrySearch(page).fill("");
      expect(await recommended(page).count()).toBe(0);
      expect(await note.count()).toBe(0);
      await industrySearch(page).fill("창고");
      await page.getByRole("group", { name: "검색 결과" }).getByRole("button", { name: "창고 창고업", exact: true }).waitFor();
    } finally { await page.close(); }
  });

  it("음식점판에서 조회 결과와 인원 안내를 표시하고 비음식점 사업장을 고르면 안내한다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, false, []);
      await page.getByRole("textbox", { name: "사업자등록번호" }).fill("1234567890");
      await page.getByRole("button", { name: "조회", exact: true }).click();
      const workplace = workplaces(page).getByRole("button", { name: "우리 사업장 · 합성 주소 · 공단 기준 7명(5~49명)" });
      await workplace.waitFor();
      expect(await page.getByText("공단 보험 기준 인원이라 근로기준법 상시근로자 수와 다를 수 있어요.").isVisible()).toBe(true);
      await workplace.click();
      await page.getByRole("heading", { name: "어떤 음식점인가요?" }).waitFor();
      await page.getByRole("status").filter({ hasText: "공단 업종이 음식점이 아니에요. 지금은 음식점 질문만 있어요 — 음식점이 맞으면 다음에서 골라 주세요." }).waitFor();
    } finally { await page.close(); }
  });

  it("꺼지면 기존 음식점 세 가지와 일곱 가지 일을 그대로 표시한다", async () => {
    const page = await harness.browser.newPage();
    try {
      await open(page, false, []);
      await page.getByText("건너뛰기", { exact: true }).click();
      expect(await page.getByRole("heading").allTextContents()).toContain("어떤 음식점인가요?");
      expect(await page.locator("button[aria-pressed]").allTextContents()).toEqual(["한식 음식점", "중식 음식점", "그 밖의 음식점"]);
      expect(await page.getByRole("searchbox").count()).toBe(0);
      await page.getByText("한식 음식점", { exact: true }).click();
      await page.getByText("다음", { exact: true }).click();
      await page.getByRole("heading", { name: "위험 1개를 제안했어요." }).waitFor();
      await page.getByRole("button", { name: "일 고치기" }).click();
      expect(await page.getByRole("checkbox", { checked: true }).allTextContents()).toHaveLength(7);
      expect(await page.getByText("우리 사업장에서 안 하는 일은 빼 주세요.").isVisible()).toBe(true);
      expect(await page.getByText("목록에 없는 일이 있어요").count()).toBe(0);
    } finally { await page.close(); }
  });
  it("질문과 직접 입력 후보가 없어도 고른 일만 생성한다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    try {
      await open(page, true, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows: [], customJobCandidates: [] } }));
      await page.getByRole("button", { name: "한식 음식점" }).click();
      await page.getByRole("button", { name: "일 고치기" }).click();
      await page.getByRole("button", { name: "선택 풀기" }).click();
      await page.getByRole("button", { name: "목록에 없는 일이 있어요" }).click();
      await page.getByRole("textbox", { name: "일 이름", exact: true }).fill("기타 세척");
      await page.getByRole("button", { name: "다음", exact: true }).click();
      await page.getByText("비슷한 위험을 찾지 못했어요.", { exact: false }).waitFor();
      await page.getByRole("button", { name: "다음", exact: true }).click();
      await page.getByRole("button", { name: "평가표 만들기" }).click();
      await page.getByTestId("first-time-done").waitFor();
      expect(requests).toEqual([{ organizationId: "org", siteId: "site",
        answers: { business: "korean", jobs: [], customOnly: true, customJob: "기타 세척", presence: {} } }]);
    } finally { await page.close(); }
  }, 45000);
  it("여러 일의 같은 위험은 한 번 묻고 이전 회차가 있으면 평가 종류를 보존한다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    try {
      await open(page, true, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: {
        hasEarlierCycles: true, rows: [
          { key: jobs[0].id + ":C-X", job: jobs[0].label, group: "C-X", question: "넘어짐 위험" },
          { key: jobs[1].id + ":C-X", job: jobs[1].label, group: "C-X", question: "넘어짐 위험" },
          { key: jobs[0].id + ":C-Y", job: jobs[0].label, group: "C-Y", question: "부딪힘 위험" }
        ] } }));
      await page.getByRole("button", { name: /건물 관리/ }).click();
      await page.getByRole("button", { name: "선택 풀기" }).click();
      await page.getByRole("checkbox", { name: jobs[0].label, exact: true }).check();
      await page.getByRole("checkbox", { name: jobs[1].label, exact: true }).check();
      await page.getByRole("button", { name: "다음", exact: true }).click();
      await page.getByRole("button", { name: "질문으로 하나씩 확인하기" }).click();
      await page.getByRole("button", { name: "있어요", exact: true }).click();
      await page.getByText("어느 일에서요?", { exact: true }).waitFor();
      await page.getByRole("button", { name: jobs[1].label, exact: true }).click();
      await page.getByRole("button", { name: "다음 질문" }).click();
      await page.getByRole("button", { name: "남은 질문 건너뛰고 바로 만들기" }).click();
      await page.getByRole("button", { name: /수시 평가/ }).click();
      await page.getByRole("button", { name: "평가표 만들기", exact: true }).click();
      await page.getByTestId("first-time-done").waitFor();
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", assessmentType: "ad_hoc",
        answers: { business: "90101", jobs: [jobs[0].id, jobs[1].id],
          presence: { [jobs[0].id + ":C-X"]: "yes", [jobs[1].id + ":C-X"]: "no" } } }]);
    } finally { await page.close(); }
  }, 45000);
  it("묶음을 다시 열어 있거나 없는 위험만 확인하고 나머지는 현장 확인으로 남긴다", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const requests: Record<string, unknown>[] = [];
    const job = jobs[0];
    const rows = Array.from({ length: 41 }, (_, i) => ({
      key: `${job.id}:C-${i}`, jobId: job.id, job: job.label, harmCode: "SLIP", harmLabel: "넘어짐",
      group: `C-${i}`, question: `질문 ${i}`, hazard: `세부 위험 ${i}`
    }));
    const duplicates = rows.slice(0, 2).map(row => ({ ...row, jobId: jobs[1].id, key: `${jobs[1].id}:${row.group}` }));
    rows.push(...duplicates);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await open(page, true, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
      await page.getByRole("button", { name: /건물 관리/ }).click();
      await page.getByRole("button", { name: "선택 풀기" }).click();
      await page.getByRole("checkbox", { name: job.label, exact: true }).check();
      await page.getByRole("checkbox", { name: jobs[1].label, exact: true }).check();
      await button("다음").click();
      await button("질문으로 하나씩 확인하기").click();
      const notice = page.getByText(/^고른 것이 없어 현장 확인으로 둘게요: ‘/);
      for (const [i, direction] of ["있어요", "없어요"].entries()) {
        if (i) await page.getByTestId("first-time-review").getByRole("button").click();
        expect(await page.getByText("아직 답하지 않은 위험은 평가표에 남겨요.", { exact: true }).isVisible()).toBe(true);
        await button(direction).click();
        expect(await page.getByText(`아직 답하지 않은 항목은 「${direction}」로 미리 체크했어요. 전에 고른 답은 그대로예요. 바꿀 항목을 누르고 다음 질문으로 가면 저장해요.`, { exact: true }).isVisible()).toBe(true);
        expect(await page.getByRole("checkbox").count()).toBe(0);
        expect(await page.locator("summary").allTextContents()).toEqual([
          i ? `${job.label} · 43개` : `${job.label} · 43개 · 41칸 중 41칸 체크함 · 새로 체크 43개`,
        ]);
        await page.locator("summary").click();
        expect(await page.getByRole("checkbox").count()).toBe(41);
        if (!i) {
          for (const box of (await page.getByRole("checkbox").all()).slice(1)) await box.uncheck();
        } else {
          await page.getByRole("checkbox", { name: new RegExp(`^${rows[i].hazard} · 2개 항목`) }).check();
        }
        expect(await page.locator("summary").allTextContents()).toEqual([`${job.label} · 43개 · 41칸 중 1칸 체크함${i ? "" : " · 새로 체크 2개"}`]);
        await button("다음 질문").click();
        if (!i) expect(await page.getByTestId("first-time-review").getByText("있어요 2개 · 없어요 0개 · 현장 확인 41개", { exact: true }).isVisible()).toBe(true);
        expect(await notice.count()).toBe(0);
      }
      // 다른 답(없음)이 남아 있으면 그 행은 그대로 저장되므로 「현장 확인」 안내를 띄우지 않는다
      await page.getByTestId("first-time-review").getByRole("button").click();
      await button("있어요").click();
      await page.locator("summary").click();
      await page.getByRole("checkbox", { name: new RegExp(`^${rows[0].hazard} · 2개 항목`) }).uncheck();
      await button("다음 질문").click();
      expect(await notice.count()).toBe(0);
      await page.getByTestId("first-time-review").getByRole("button").click();
      await button("있어요").click();
      await page.locator("summary").click();
      await page.getByRole("checkbox", { name: new RegExp(`^${rows[0].hazard} · 2개 항목`) }).check();
      await button("다음 질문").click();
      await page.getByText("답을 보류해 현장에서 확인할 위험 39개", { exact: true }).waitFor();
      await button("평가표 만들기").click();
      await page.getByTestId("first-time-done").waitFor();
      expect(await page.getByText("합성 현장에 저장했어요", { exact: true }).count()).toBe(1);
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", answers: {
        business: "90101", jobs: [job.id, jobs[1].id], presence: {
          [rows[0].key]: "yes", [duplicates[0].key]: "yes", [rows[1].key]: "no", [duplicates[1].key]: "no"
        }
      } }]);
    } finally { await page.close(); }
  }, 45000);

  it("묶음에서 아무것도 체크하지 않고 넘기면 현장 확인 안내를 띄우고, 다른 질문 열기·이전에서 지운다", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const job = jobs[0];
    const rows = Array.from({ length: 41 }, (_, i) => ({
      key: `${job.id}:C-${i}`, jobId: job.id, job: job.label, harmCode: "SLIP", harmLabel: "넘어짐",
      group: `C-${i}`, question: `질문 ${i}`, hazard: `세부 위험 ${i}`
    }));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await open(page, true, []);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
      await page.getByRole("button", { name: /건물 관리/ }).click();
      await page.getByRole("button", { name: "선택 풀기" }).click();
      await page.getByRole("checkbox", { name: job.label, exact: true }).check();
      await button("다음").click();
      await button("질문으로 하나씩 확인하기").click();
      const notice = page.getByText(/^고른 것이 없어 현장 확인으로 둘게요: ‘.+’$/);
      await button("있어요").click();
      await page.locator("summary").click();
      for (const box of await page.getByRole("checkbox").all()) await box.uncheck();
      await button("다음 질문").click();
      await notice.waitFor();
      await page.getByTestId("first-time-review").getByRole("button").first().click();
      expect(await notice.count()).toBe(0);
      await button("없어요").click();
      await button("다음 질문").click();
      await notice.waitFor();
      await button("이전").click();
      expect(await notice.count()).toBe(0);
    } finally { await page.close(); }
  }, 45000);

  it("390px 제안본에서 묶음을 빼고 한 행을 되돌린 뒤 이전 회차의 수시 평가로 만든다", async () => {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } });
    const requests: Record<string, unknown>[] = [];
    const rows = ["화상", "화상", "베임", "끼임", "넘어짐"].map((label, i) => ({
      key: `${FIRST_TIME_JOBS[i].id}:C-${i}`, job: FIRST_TIME_JOBS[i].label, group: `C-${i}`, question: label + " 위험이 있나요?",
      harmLabel: label, hazard: `조리 중 위험 ${i}`, controlMeasure: `확인할 대책 ${i}`
    }));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await open(page, true, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows, hasEarlierCycles: true } }));
      await button("한식 음식점").click();
      await button("일 고치기").click();
      for (const job of FIRST_TIME_JOBS.slice(rows.length)) {
        await page.getByRole("checkbox", { name: job.label, exact: true }).uncheck();
      }
      await button("다음").click();
      await page.getByRole("heading", { name: "위험 5개를 제안했어요." }).waitFor();
      expect(await page.locator("h4 button[aria-expanded=true]").count()).toBe(3);
      await button("넘어짐 · 1개").click();
      for (const bulk of await button("모두 빼기").all()) await bulk.click();
      expect(await button("평가표 만들기").isDisabled()).toBe(true);
      await page.getByText("하나 이상 남겨 주세요.").waitFor();
      const row = page.getByRole("article").first();
      await row.getByRole("button", { name: "빼기", exact: true }).click();
      await page.getByText("남긴 위험 1개 · 현장 확인 1개 · 뺀 위험 4개").waitFor();
      await row.getByText("대책 보기").click();
      expect(await row.getByText("확인할 대책 0").isVisible()).toBe(true);
      await row.getByRole("button", { name: "있어요", exact: true }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await button("평가표 만들기").click();
      await page.getByRole("button", { name: /수시 평가/ }).click();
      await button("평가표 만들기").click();
      await page.getByTestId("first-time-done").waitFor();
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", assessmentType: "ad_hoc",
        answers: { business: "korean", jobs: FIRST_TIME_JOBS.slice(0, rows.length).map(job => job.id),
          presence: Object.fromEntries(rows.map((row, i) => [row.key, i === 0 ? "yes" : "no"])) } }]);
    } finally { await page.close(); }
  }, 45000);

  const financeRows = ["넘어짐", "부딪힘", "끼임", "낙하"].map((name, i) => ({
    key: `T00001:C-${i}`, job: "창구 업무", group: `C-${i}`, question: `${name} 위험이 있나요?`,
    hazard: `창구 업무 중 ${name}`, controlMeasure: "통로 정리"
  }));
  const financeJobs = [{ id: "T00001", label: "창구 업무" }];
  async function finance(page: Page, requests: Record<string, unknown>[], guest = false) {
    await open(page, true, requests, guest);
    await page.route(guest ? "**/first-time-guest/jobs" : "**/first-time-jobs", route => route.fulfill({ json: { jobs: financeJobs } }));
    await page.route(guest ? "**/first-time-guest/preview" : "**/first-time-preview", route => route.fulfill({ json: { rows: financeRows } }));
    if (guest) {
      await page.route("**/first-time-guest/draft", route => {
        requests.push(route.request().postDataJSON());
        return route.fulfill({ json: { rows: [] } });
      });
      await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    }
    await page.getByRole("searchbox", { name: "업종 검색" }).fill("금융업");
    await page.getByRole("button", { name: "금융 금융업", exact: true }).click();
    await page.getByRole("heading", { name: "위험 4개를 제안했어요." }).waitFor();
  }

  it.each([false, true])("제안본의 두 답만 보존해 나머지 질문을 보류하고 만든다 (guest=%s)", async guest => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    try {
      await finance(page, requests, guest);
      // 저장할 사업장은 회원에게만 보인다(제안본·질문 화면의 바로 만들기 위)
      expect(await page.getByText("합성 현장에 저장해요", { exact: true }).count()).toBe(guest ? 0 : 1);
      const articles = page.getByRole("article");
      await articles.nth(0).getByRole("button", { name: "빼기" }).click();
      await articles.nth(1).getByRole("button", { name: "있어요" }).click();
      await page.getByRole("button", { name: "질문으로 하나씩 확인하기" }).click();
      await page.getByRole("group", { name: financeRows[2].question }).waitFor();
      expect(await page.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("2");
      expect(await page.getByText("합성 현장에 저장해요", { exact: true }).count()).toBe(guest ? 0 : 1);
      await page.getByRole("button", { name: /^남은 질문 건너뛰고/ }).click();
      await (guest ? page.getByRole("table", { name: "평가표 초안" }) : page.getByTestId("first-time-done")).waitFor();
      expect(requests).toHaveLength(1);
      expect(requests[0].answers).toEqual({ business: "00001", jobs: ["T00001"],
        presence: { [financeRows[0].key]: "no", [financeRows[1].key]: "yes" } });
    } finally { await page.close(); }
  });

  it("짧은 질문을 다시 열면 직접 누른 일만 바뀌고 이전은 편집을 버린다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const rows = ["접수", "정리", "점검"].map((job, i) => ({
      ...financeRows[0], key: `T0000${i + 1}:C-0`, job,
    }));
    const review = page.getByTestId("first-time-review").getByRole("button");
    try {
      await open(page, false, requests);
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
      await page.evaluate(({ key, rows }) => sessionStorage.setItem(key, JSON.stringify({
        v: 1, savedAt: Date.now(), answers: { business: "00001", jobs: ["T00001", "T00002", "T00003"],
          presence: { [rows[0].key]: "yes", [rows[1].key]: "no", [rows[2].key]: "unknown" } },
      })), { key: CARRY_KEY, rows });
      await page.goto(harness.baseUrl + "/?fixture=carry#resume");
      await button("질문으로 하나씩 확인하기").click();
      await review.click();
      await button("있어요").click();
      expect(await Promise.all(rows.map(row => button(row.job).getAttribute("aria-pressed")))).toEqual(["true", "false", "false"]);
      await button("정리").click();
      await button("이전").click();
      await button("있어요").click();
      expect(await button("정리").getAttribute("aria-pressed")).toBe("false");
      await button("다음 질문").click();
      expect(await review.textContent()).toContain("있어요 1개 · 없어요 1개 · 현장 확인 1개");
      await button("이전").click();
      await button("이전").click();
      await button("이전").click();
      const restored = page.getByRole("article").filter({ hasText: "이어서 가져온 표시" });
      expect(await restored.locator("small").allTextContents()).toEqual([
        "접수 · 있어요 · 이어서 가져온 표시", "정리 · 뺌 · 이어서 가져온 표시",
      ]);
      await button("질문으로 하나씩 확인하기").click();
      await review.click();
      await page.getByRole("button", { name: /^모르겠어요/ }).click();
      expect(await page.getByText("전에 표시한 2개는 그대로예요.", { exact: true }).isVisible()).toBe(true);
      await review.click();
      await button("있어요").click();
      await button("접수").click();
      await button("다음 질문").click();
      expect(await review.textContent()).toContain("있어요 1개 · 없어요 1개 · 현장 확인 1개");
      await review.click();
      await page.getByRole("button", { name: /^모르겠어요/ }).click();
      expect(await page.getByText("전에 표시한 1개는 그대로예요.", { exact: true }).isVisible()).toBe(true);
      await button("평가표 만들기").click();
      await page.getByTestId("first-time-done").waitFor();
      expect(requests[0].answers).toMatchObject({ presence: { [rows[0].key]: "unknown", [rows[1].key]: "no", [rows[2].key]: "unknown" } });
    } finally { await page.close(); }
  }, 30000);

  it.each([false, true])("모두 뺀 요약과 바로 만들기는 회원만 막고 비회원은 빈 초안을 연다 (guest=%s)", async guest => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await finance(page, requests, guest);
      await button("질문으로 하나씩 확인하기").click();
      for (const _row of financeRows) await button("없어요").click();
      expect(await button(guest ? "평가표 초안 보기" : "평가표 만들기").isDisabled()).toBe(!guest);
      const warning = page.getByText("하나 이상 남겨 주세요.", { exact: true });
      expect(await warning.isVisible()).toBe(!guest);
      await page.getByTestId("first-time-review").getByRole("button").first().click();
      const skip = button(guest ? "남은 질문 건너뛰고 초안 보기" : "남은 질문 건너뛰고 바로 만들기");
      expect(await skip.isDisabled()).toBe(!guest);
      expect(await warning.isVisible()).toBe(!guest);
      if (guest) {
        await skip.click();
        await page.getByText("선택한 답에 따라 초안에 담을 위험이 없어요.", { exact: true }).waitFor();
      }
      expect(requests).toHaveLength(guest ? 1 : 0);
    } finally { await page.close(); }
  });

  it("일부 행만 표시한 짧은 질문은 남은 일의 답만 덮어쓴다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await finance(page, requests);
      await button("일 고치기").click();
      const rows = [financeRows[0], { ...financeRows[1], group: financeRows[0].group, question: financeRows[0].question }];
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
      await button("다음").click();
      await page.getByRole("article").first().getByRole("button", { name: "있어요" }).click();
      await button("질문으로 하나씩 확인하기").click();
      await button("없어요").click();
      await button("평가표 만들기").click();
      await page.getByTestId("first-time-done").waitFor();
      expect(requests[0].answers).toMatchObject({ presence: { [rows[0].key]: "yes", [rows[1].key]: "no" } });
    } finally { await page.close(); }
  });

  it("질문에서 표시한 뒤 돌아오면 묶음이 열리고 새 미리보기에서 빠진 키만 초기화된다", async () => {
    const page = await harness.browser.newPage();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await finance(page, []);
      const articles = page.getByRole("article");
      expect(await articles.count()).toBe(3);
      for (const article of await articles.all()) await article.getByRole("button", { name: "있어요" }).click();
      await button("질문으로 하나씩 확인하기").click();
      await button("없어요").click();
      await button("이전").click();
      await button("이전").click();
      const last = page.getByRole("article").filter({ hasText: financeRows[3].hazard });
      expect(await last.getByRole("button", { name: "빼기" }).getAttribute("aria-pressed")).toBe("true");
      await button("일 고치기").click();
      await button("이전").click();
      await page.getByRole("searchbox", { name: "업종 검색" }).fill("금융업");
      await button("금융 금융업").click();
      expect(await last.getByRole("button", { name: "빼기" }).getAttribute("aria-pressed")).toBe("true");
      for (const rows of [financeRows.slice(1), financeRows]) {
        await button("일 고치기").click();
        await page.route("**/first-time-preview", route => route.fulfill({ json: { rows } }));
        await button("다음").click();
        await page.getByRole("heading", { name: `위험 ${rows.length}개를 제안했어요.` }).waitFor();
      }
      expect(await page.getByRole("article").first().locator("small").textContent()).toContain("제안");
      expect(await last.getByRole("button", { name: "빼기" }).getAttribute("aria-pressed")).toBe("true");
      expect(await page.getByText("남긴 위험 3개 · 현장 확인 1개 · 뺀 위험 1개").isVisible()).toBe(true);
    } finally { await page.close(); }
  });

  it.each(["50106", "50109"])("일 목록이 unlisted뿐인 업종 %s은 직접 적기를 연다", async id => {
    const page = await harness.browser.newPage();
    const name = (await import("@/lib/risk-v0/first-time/industry-options.json")).default.find(option => option.id === id)!.label;
    try {
      await open(page, true, []);
      await page.route("**/first-time-jobs", route => route.fulfill({ json: { jobs: [{ id: "unlisted", label: name + " 현장 확인" }] } }));
      await page.getByRole("searchbox", { name: "업종 검색" }).fill(name);
      await page.getByRole("button", { name: new RegExp(name) }).click();
      await page.getByRole("textbox", { name: "일 이름" }).waitFor();
      expect(await page.getByText("준비된 일 목록이 없어요. 현장에서 하는 일을 아래에 직접 적어 주세요.").isVisible()).toBe(true);
      expect(await page.getByRole("checkbox", { name: name + " 현장 확인" }).isChecked()).toBe(true);
    } finally { await page.close(); }
  });

  it("목록 위험을 모두 빼도 직접 적은 일로 만들고 자리 행을 따로 센다", async () => {
    const page = await harness.browser.newPage();
    const requests: Record<string, unknown>[] = [];
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    try {
      await finance(page, requests);
      await button("일 고치기").click();
      await button("목록에 없는 일이 있어요").click();
      await page.getByRole("textbox", { name: "일 이름" }).fill("문서 정리");
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows: financeRows.slice(0, 1) } }));
      await button("다음").click();
      await button("다음").click();
      await button("모두 빼기").click();
      expect(await page.getByText(/직접 적은 일 1개\(현장 확인\)/).isVisible()).toBe(true);
      await button("평가표 만들기").click();
      await page.getByTestId("first-time-done").waitFor();
      expect(requests[0].answers).toEqual({ business: "00001", jobs: ["T00001"], customJob: "문서 정리",
        presence: { [financeRows[0].key]: "no" } });
      await finance(page, []);
      await button("일 고치기").click();
      await page.route("**/first-time-preview", route => route.fulfill({ json: { rows: [] } }));
      await button("다음").click();
      await page.getByText(/현장 확인할 일 1개/).waitFor();
      expect(await button("평가표 만들기").isEnabled()).toBe(true);
    } finally { await page.close(); }
  });

  it.each([390, 1366])("%ipx 조회·검색·다 해요·직접 입력·생성·고치기", async width => {
    const page = await harness.browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
    const requests: Record<string, unknown>[] = [];
    async function capture(name: string) {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (process.env.FIRST_TIME_UI_CAPTURE !== "1") return;
      mkdirSync(path, { recursive: true });
      if (nextOrigin) await page.getByTestId("risk-first-time").evaluate(el => window.scrollTo({ top: scrollY + el.getBoundingClientRect().top - 64, behavior: "instant" }));
      await page.screenshot({ path: resolve(path, name + "-" + width + ".png"), animations: "disabled" });
    }
    try {
      await open(page, true, requests);
      const query = page.getByRole("searchbox", { name: "업종 검색" });
      await query.fill("1234567890");
      await page.getByRole("button", { name: "사업자번호로 찾기", exact: true }).click();
      await page.getByRole("button", { name: /우리 사업장/ }).click();
      expect(await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).count()).toBe(0);
      const suggested = page.getByRole("group", { name: "조회한 업종과 가까워요" });
      await suggested.getByRole("button", { name: /건물/ }).waitFor();
      await capture("industry");
      await query.fill("창고");
      expect(await page.getByRole("button", { name: "창고 창고업", exact: true }).count()).toBe(1);
      await query.fill("");
      await suggested.getByRole("button", { name: /건물/ }).click();
      await page.getByText("우리 사업장에서 안 하는 일은 빼 주세요.", { exact: true }).waitFor();
      expect(await page.locator("input:checked").count()).toBe(jobs.length);
      await page.getByRole("button", { name: "선택 풀기" }).click();
      expect(await page.locator("input:checked").count()).toBe(0);
      const processSearch = page.getByRole("searchbox", { name: "하는 일 검색" });
      await processSearch.fill(jobs[0].label);
      await page.getByRole("button", { name: "다 해요" }).click();
      await processSearch.fill("");
      expect(await page.locator("input:checked").count()).toBe(jobs.length);
      await capture("jobs");
      await processSearch.fill("경비");
      await page.getByRole("button", { name: "목록에 없는 일이 있어요" }).click();
      await page.getByRole("textbox", { name: "일 이름", exact: true }).fill("후드 세척");
      expect(await page.getByText(/사람 이름/).isVisible()).toBe(true);
      await page.getByRole("button", { name: "다음", exact: true }).click();
      await page.getByRole("heading", { name: "비슷한 위험이 있나요?" }).waitFor();
      expect(await page.getByRole("button", { name: /세척 중 미끄러짐/ }).count()).toBe(5);
      await page.getByRole("button", { name: candidates[0].hazard }).click();
      await page.getByRole("button", { name: "다음", exact: true }).click();
      await page.getByRole("button", { name: "질문으로 하나씩 확인하기" }).click();
      await page.getByText("넘어짐 위험", { exact: true }).waitFor();
      await capture("question");
      await page.getByRole("button", { name: "남은 질문 건너뛰고 바로 만들기" }).click();
      await page.getByText("현장 확인 필요 2행", { exact: true }).waitFor();
      await capture("done");
      expect(requests).toEqual([{ organizationId: "org", siteId: "site", answers: { business: "90101", jobs: jobs.map(j => j.id), customJob: "후드 세척", customConcept: "C-0", presence: {} } }]);
      await page.getByRole("button", { name: /^평가표 고치기/ }).click();
      if (nextOrigin) await page.locator("#risk-step-fix").waitFor({ state: "visible" });
      else await page.locator('body[data-opened="cycle/fix"]').waitFor();
    } finally { await page.close(); }
  }, 30000);
});
