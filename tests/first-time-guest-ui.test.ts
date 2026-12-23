import { FIRST_TIME_JOBS, GUEST_JOB_LIMIT_MESSAGE } from "@/lib/risk-v0/first-time/choices";
import { CARRY_KEY } from "@/lib/risk-v0/first-time/carry";
import { resolve } from "node:path";
import { chromium, type Page } from "playwright";
import { build } from "vite";
import { expect, it } from "vitest";

const origin = "http://127.0.0.1";

async function withGuestPage(run: (page: Page) => Promise<void>) {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: { write: false, lib: { entry: resolve("tests/helpers/first-time-guest-page.ts"), name: "Guest", formats: ["iife"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Missing workspace bundle");
  const js = bundle.output.find(item => item.type === "chunk");
  if (!js) throw new Error("Missing workspace script");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
        '<meta charset="utf-8"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>' });
      if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js.code });
      return route.abort();
    });
    await run(page);
  } finally {
    await browser.close();
  }
}

it("비회원이 처음 만들어요를 누르면 플래그에 따라 로그인 안내 또는 초안을 본다", async () => {
  await withGuestPage(async page => {
    const requests: string[] = [];
    const events: string[] = [];
    const bodies: unknown[] = [];
    await page.route(origin + "/api/**", async route => {
      const url = new URL(route.request().url());
      requests.push(url.pathname);
      if (url.pathname === "/api/risk-v0/usage") {
        events.push(route.request().postDataJSON().event);
        return route.fulfill({ json: { ok: true } });
      }
      if (url.pathname.startsWith("/api/risk-v0/first-time-guest/")) bodies.push(route.request().postDataJSON());
      if (url.pathname === "/api/risk-v0/first-time-guest/preview") return route.fulfill({ json: {
        rows: [{ key: "cooking:C-X", job: "조리", group: "C-X", question: "화상 위험이 있나요?", hazard: "뜨거운 물에 데어요", controlMeasure: "장갑을 껴요" }], hasEarlierCycles: false
      } });
      if (url.pathname === "/api/risk-v0/first-time-guest/draft") return route.fulfill({ json: {
        rows: [{ job: "조리", hazard: "화상", controlMeasure: "장갑", needsCheck: false }], rowCount: 1, needsCheck: 0
      } });
      return route.abort();
    });
    await page.goto(origin + "/?flag=off");
    const start = page.locator("#risk-step-start");
    const create = start.getByRole("button", { name: "처음 만들어요 우리 업종 위험 바로 보기", exact: true });
    const upload = start.getByRole("button", { name: "쓰던 서식이 있어요 내 엑셀 점검받기", exact: true });
    for (const button of [create, upload]) {
      expect(await button.evaluate(el => document.getElementById(el.getAttribute("aria-describedby") ?? "") === el.querySelector("small"))).toBe(true);
    }
    await create.click();
    expect(await start.getByText(/로그인하면/).isVisible()).toBe(true);
    expect(await start.getByRole("status").filter({ hasText: "로그인하면" }).count()).toBe(0);
    expect(await start.getByTestId("login-cta").evaluate(link => link === document.activeElement)).toBe(true);
    expect(requests).toEqual(["/api/risk-v0/usage"]);
    requests.length = 0;
    events.length = 0;
    await page.goto(origin + "/?flag=on#on");
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    expect(await page.getByRole("heading", { name: "어떤 음식점인가요?" }).isVisible()).toBe(true);
    expect(await page.getByText(/사업자등록번호/).count()).toBe(0);
    const sample = page.getByTestId("risk-sample-trial");
    expect(await sample.count()).toBe(1);
    expect(await sample.isHidden()).toBe(true);
    await page.getByRole("button", { name: "이전" }).click();
    expect(await sample.isVisible()).toBe(true);
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    await page.getByRole("button", { name: "한식 음식점" }).click();
    await page.getByRole("button", { name: "다음" }).click();
    await page.getByRole("heading", { name: "위험 1개를 제안했어요." }).waitFor();
    expect(await page.getByRole("checkbox").count()).toBe(0);
    await page.getByRole("button", { name: "있어요", exact: true }).click();
    await page.getByRole("button", { name: "평가표 초안 보기" }).click();
    await page.getByRole("table", { name: "평가표 초안" }).waitFor();
    expect(await page.getByRole("columnheader").allTextContents()).toEqual(["일", "위험", "대책", "현장 확인"]);
    expect(await page.getByText("저장하고 엑셀로 받으려면 로그인하세요. 이 창에서 로그인하면 고른 내용이 이어져요.").isVisible()).toBe(true);
    expect(await page.getByRole("button", { name: "로그인하고 이어서 저장", exact: true }).isVisible()).toBe(true);
    expect(bodies).toEqual([{ answers: { business: "korean", jobs: FIRST_TIME_JOBS.map(job => job.id) } },
      { answers: { business: "korean", jobs: FIRST_TIME_JOBS.map(job => job.id), presence: { "cooking:C-X": "yes" } } }]);
    expect(requests).toEqual(["/api/risk-v0/usage", "/api/risk-v0/first-time-guest/preview", "/api/risk-v0/first-time-guest/draft"]);

    expect(events).toEqual(["landing_view"]);
    const login = page.getByRole("button", { name: "로그인하고 이어서 저장" });
    const draftUrl = page.url();
    await page.evaluate(key => {
      sessionStorage.setItem(key, "previous draft");
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (this === sessionStorage && name === key) {
          Storage.prototype.setItem = write;
          throw new DOMException("full", "QuotaExceededError");
        }
        write.call(this, name, value);
      };
    }, CARRY_KEY);
    await login.click();
    await page.getByText("답을 잠시 저장하지 못했어요. 다시 눌러 주세요.", { exact: true }).waitFor();
    expect(page.url()).toBe(draftUrl);
    expect(await page.evaluate(key => sessionStorage.getItem(key), CARRY_KEY)).toBeNull();
    await page.route(origin + "/login?next=/tools/risk-ledger", route => route.fulfill({ contentType: "text/html", body: "<title>로그인</title>" }));
    await login.click();
    await page.waitForURL(origin + "/login?next=/tools/risk-ledger");
    const saved = await page.evaluate(key => sessionStorage.getItem(key), CARRY_KEY);
    expect(JSON.parse(saved ?? "null")).toMatchObject({ v: 2, answers: { business: "korean", jobs: FIRST_TIME_JOBS.map(job => job.id), rowAnswers: { "cooking:C-X": { value: "yes", source: "proposal" } } } });
  });
}, 120_000);

it("비회원이 일 44개 업종을 고르면 앞의 40개만 체크하고 상한을 안내한다", async () => {
  await withGuestPage(async page => {
    await page.route(origin + "/api/risk-v0/usage", route => route.fulfill({ json: { ok: true } }));
    await page.goto(origin + "/?industries=1#on");
    await page.getByRole("button", { name: /^처음 만들어요/ }).click();
    const jobs = Array.from({ length: 44 }, (_, i) => ({ id: `T${String(i).padStart(5, "0")}`, label: `일 ${i + 1}` }));
    await page.route("**/first-time-guest/jobs", route => route.fulfill({ json: { jobs } }));
    await page.getByRole("button", { name: "건물 관리" }).click();
    const checkboxes = page.getByRole("checkbox");
    await checkboxes.last().waitFor();
    expect(await checkboxes.count()).toBe(44);
    expect(await checkboxes.evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).checked)))
      .toEqual(jobs.map((_, index) => index < 40));
    expect(await page.getByText(GUEST_JOB_LIMIT_MESSAGE, { exact: true }).isVisible()).toBe(true);
    await checkboxes.nth(40).click();
    expect(await checkboxes.nth(40).isChecked()).toBe(false);
    expect(await page.getByText(GUEST_JOB_LIMIT_MESSAGE, { exact: true }).isVisible()).toBe(true);
    await checkboxes.nth(0).uncheck();
    await checkboxes.nth(40).check();
    const toggle = (name: string) => page.getByRole("button", { name, exact: true }).click();
    await toggle("선택 풀기");
    await toggle("다 해요");
    expect(await page.getByRole("checkbox", { checked: true }).count()).toBe(40);
    expect(await page.getByText(/고른 일 40개.*비회원 최대 40개/).isVisible()).toBe(true);
    await toggle("선택 풀기");
    await toggle("목록에 없는 일이 있어요");
    await page.getByLabel("일 이름", { exact: true }).fill("정리");
    await checkboxes.last().check();
    await toggle("다 해요");
    expect(await page.getByRole("checkbox", { checked: true }).count()).toBe(39);
    expect(await checkboxes.last().isChecked()).toBe(true);
    expect(await page.getByText(/고른 일 40개.*비회원 최대 40개/).isVisible()).toBe(true);
    await toggle("선택 풀기");
    expect(await page.getByRole("checkbox", { checked: true }).count()).toBe(0);
    await toggle("목록에 없는 일이 있어요");
    await toggle("다 해요");
    await checkboxes.nth(0).uncheck();
    await checkboxes.nth(40).check();
    await page.route("**/first-time-guest/preview", route => route.fulfill({ status: 502, contentType: "text/html", body: "<p>Bad Gateway</p>" }));
    await page.getByRole("button", { name: "다음", exact: true }).click();
    await page.getByText("잠시 뒤에 다시 시도해 주세요", { exact: true }).waitFor();
  });
}, 120_000);
