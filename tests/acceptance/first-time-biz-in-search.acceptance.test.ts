import { resolve } from "node:path";
import type { Locator, Page } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectLocalNextBrowserHarness } from "../helpers/isolated-next-browser-harness";

type Mode = "member" | "guest" | "off";
type Failure = "no-key" | "upstream" | "none" | "mismatch";

type Workplace = {
  name: string;
  address: string;
  headcount: number;
  band: string;
  industry: string;
  restaurant: boolean;
};

type Reply =
  | { ok: true; rows: Workplace[] }
  | { ok: false; reason: Failure };

type Traffic = {
  paths: string[];
  lookups: { method: string; body: unknown }[];
  reply: Reply;
};

const building: Workplace = {
  name: "합성 건물관리 현장",
  address: "합성로 11",
  headcount: 7,
  band: "5to49",
  industry: "건물등의종합관리사업",
  restaurant: false,
};

const warehouse: Workplace = {
  name: "합성 창고 현장",
  address: "가상물류로 22 합성물류단지 공동보관동",
  headcount: 12,
  band: "5to49",
  industry: "창고업",
  restaurant: false,
};

// 일이 12개 이하이면 일 고르기를 건너뛰고 바로 제안본으로 간다(#178) — 일 화면을 보려고 13개로 둔다(Claude 직접 수정, QA 2바퀴 뒤)
const jobs = [{ id: "fixture-clean", label: "합성 바닥 청소" }, ...Array.from({ length: 12 }, (_, index) => ({ id: `fixture-job-${index}`, label: `합성 일 ${index + 1}` }))];
const candidates = Array.from({ length: 5 }, (_, index) => ({
  concept: `C-${index}`,
  hazard: `합성 세척 중 미끄러짐 ${index + 1}`,
}));
const preview = {
  customJobCandidates: candidates,
  rows: [{
    key: `${jobs[0].id}:C-X`,
    job: jobs[0].label,
    group: "C-X",
    question: "합성 바닥의 넘어짐 위험",
    hazard: "합성 통로의 물기에 미끄러져요",
    controlMeasure: "합성 통로의 물기를 닦아요",
  }],
};

const noneMessage = "그 번호로 등록된 사업장을 찾지 못했어요. 직접 골라 주세요.";
const headcountNote = "공단 보험 기준 인원이라 근로기준법 상시근로자 수와 다를 수 있어요.";
const loginNote = "사업자번호로 찾으려면 로그인하세요.";

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const search = (page: Page) =>
  page.getByRole("searchbox", { name: "업종 검색", exact: true });
const industryTitle = (page: Page) =>
  page.getByRole("heading", { name: "어떤 업종인가요?", exact: true });
const lookup = (page: Page) => button(page, "사업자번호로 찾기");
const back = (page: Page) => button(page, /^(?:‹|이전|이전 단계|뒤로 가기)$/u);
const start = (page: Page) => button(page, /^처음 만들어요/u);
const favorites = (page: Page) =>
  page.getByRole("group", { name: "자주 쓰는 업종", exact: true });
const recommendations = (page: Page) =>
  page.getByRole("group", { name: "조회한 업종과 가까워요", exact: true });
const noResults = (page: Page) => page.getByText(/^찾는 업종이 없어요/u);
const oldPrompt = (page: Page) =>
  page.getByText(/^사업자등록번호가 있으면 넣어 주세요/u);

function workplaceButton(page: Page, row: Workplace): Locator {
  // The fixture names and addresses below contain no regex metacharacters.
  return button(page, new RegExp(
    `^${row.name} · ${row.address} · 공단 기준 ${row.headcount}명\\s*\\([^()]+\\)$`,
    "u",
  ));
}

async function visible(locator: Locator): Promise<void> {
  await locator.waitFor({ state: "visible" });
  expect(await locator.count()).toBe(1);
  expect(await locator.isVisible()).toBe(true);
}

async function absent(locator: Locator): Promise<void> {
  await expect.poll(() => locator.count()).toBe(0);
}

async function above(upper: Locator, lower: Locator): Promise<void> {
  const [a, b] = await Promise.all([upper.boundingBox(), lower.boundingBox()]);
  if (!a || !b) throw new Error("배치 비교에 필요한 요소가 보이지 않습니다.");
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
}

function workplacePaths(traffic: Traffic): string[] {
  return traffic.paths.filter(path => /workplace/iu.test(path));
}

function screenLines(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document.body.innerText.split(/\n/u).map(line => line.trim()).filter(Boolean),
  );
}

async function loginDestinations(page: Page): Promise<string[]> {
  return page.getByRole("link", { name: /로그인/u }).evaluateAll(links =>
    links.map(link => {
      const href = link.getAttribute("href");
      if (!href?.trim()) throw new Error("로그인 링크에 목적지가 없습니다.");
      return new URL(href, document.baseURI).href;
    }),
  );
}

describe("처음 만들어요 업종 검색창 사업자번호 조회", { timeout: 30_000 }, () => {
  let harness: Awaited<ReturnType<typeof connectLocalNextBrowserHarness>>;
  let html: string;

  beforeAll(async () => {
    const result = await build({
      envDir: false,
      configFile: false,
      publicDir: false,
      logLevel: "error",
      resolve: { alias: { "@": resolve(".") } },
      oxc: { jsx: { runtime: "automatic", development: false } },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: {
        write: false,
        lib: {
          entry: resolve("tests/helpers/first-time-industry-page.ts"),
          name: "Flow",
          formats: ["iife"],
        },
      },
    });
    const bundle = Array.isArray(result) ? result[0] : result;
    if (!("output" in bundle)) throw new Error("Missing test bundle");
    const js = bundle.output.find(output => output.type === "chunk");
    const css = bundle.output.find(output =>
      output.type === "asset" && output.fileName.endsWith(".css"),
    );
    if (!js || css?.type !== "asset") throw new Error("Missing component or stylesheet");
    html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css.source}</style><div id="root"></div><script>window.process={env:{},browser:true};</script><script>${js.code.replace(/<\/script/gi, "<\\/script")}</script></html>`;
    harness = await connectLocalNextBrowserHarness("http://127.0.0.1");
  }, 60_000);

  afterAll(async () => { await harness?.stop(); }, 60_000);

  async function withPage(
    mode: Mode,
    run: (page: Page, traffic: Traffic) => Promise<void>,
    width = 1024,
  ): Promise<void> {
    const page = await harness.browser.newPage({ viewport: { width, height: 844 } });
    const traffic: Traffic = {
      paths: [],
      lookups: [],
      reply: { ok: true, rows: [building] },
    };
    try {
      page.on("pageerror", error => console.error(error.message));
      page.setDefaultTimeout(3500);
      page.setDefaultNavigationTimeout(35_000);
      await page.route("**/*", async route => {
        const request = route.request();
        const url = new URL(request.url());
        traffic.paths.push(url.pathname);
        if (url.origin !== harness.baseUrl) return route.abort();
        const pathname = url.pathname.replace(/^\/api\/risk-v0\/ledger/u, "");

        if (pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
        if (pathname === "/brand/ClawMark.svg") {
          return route.fulfill({ path: "public/brand/ClawMark.svg" });
        }
        if (pathname === "/workplace") {
          traffic.lookups.push({ method: request.method(), body: request.postDataJSON() });
          return route.fulfill({ json: traffic.reply });
        }
        if (pathname === "/first-time-jobs" || pathname === "/api/risk-v0/first-time-guest/jobs") {
          return route.fulfill({ json: { jobs: jobs.map(job => ({ ...job, initial: true })) } });
        }
        if (pathname === "/first-time-preview" || pathname === "/api/risk-v0/first-time-guest/preview") {
          return route.fulfill({ json: preview });
        }
        if (pathname === "/first-time") {
          return route.fulfill({
            json: {
              cycleId: "cycle", cycleLabel: "최초 평가", rowCount: 2,
              needsCheck: 2, unreviewedCount: 2, excluded: 0,
            },
          });
        }
        return route.abort();
      });
      const suffix = { member: "/", guest: "/#guest", off: "/#off" }[mode];
      await page.goto(harness.baseUrl + suffix);
      await run(page, traffic);
    } finally {
      await page.close();
    }
  }

  async function enterGuestIndustry(page: Page): Promise<void> {
    await industryTitle(page).or(start(page)).first().waitFor({ state: "visible" });
    if (!(await industryTitle(page).isVisible())) await start(page).click();
    await visible(industryTitle(page));
  }

  async function showLookup(page: Page, value: string): Promise<void> {
    await search(page).fill(value);
    await visible(lookup(page));
    await absent(noResults(page));
  }

  it("회원은 업종 화면에서 시작하고 이전을 누르면 시작 화면으로 나간다", async () => {
    await withPage("member", async (page, traffic) => {
      await visible(industryTitle(page));
      await absent(page.getByText(/준비\s*1\s*\/\s*2/));
      await visible(search(page));
      expect(await search(page).getAttribute("placeholder")).toBe("사업자등록번호 10자리 또는 업종 이름");
      await visible(favorites(page));
      await absent(oldPrompt(page));
      await absent(button(page, "건너뛰기"));
      await absent(lookup(page));
      await absent(recommendations(page));

      await back(page).click();
      await visible(start(page));
      await absent(industryTitle(page));
      await absent(oldPrompt(page));
      await absent(button(page, "건너뛰기"));
      expect(workplacePaths(traffic)).toStrictEqual([]);
    });
  });

  it.each([
    ["하이픈", "123-45-67890"],
    ["공백", "123 45 67890"],
    ["반각 숫자", "1234567890"],
  ])("%s로 입력한 열 자리는 버튼을 눌러야 한 번 조회한다", async (_, value) => {
    await withPage("member", async (page, traffic) => {
      await showLookup(page, value);
      expect(traffic.lookups).toStrictEqual([]);

      await lookup(page).click();
      await visible(workplaceButton(page, building));
      expect(workplacePaths(traffic)).toStrictEqual(["/workplace"]);

      if (value === "123-45-67890") {
        expect(traffic.lookups).toStrictEqual([{
          method: "POST", body: { bizNo: expect.any(String) },
        }]);
        const { bizNo } = traffic.lookups[0].body as { bizNo: string };
        expect(bizNo.replace(/[^0-9]/gu, "")).toHaveLength(10);
      } else {
        expect(traffic.lookups).toStrictEqual([{ method: "POST", body: { bizNo: value } }]);
      }
    });
  });

  it.each([
    ["아홉 자리", "123456789", true],
    ["열한 자리", "12345678901", true],
    ["글자와 숫자가 섞인 값", "창고 1234567890", false],
    ["전각 숫자", "１２３４５６７８９０", false],
  ] as const)("%s는 업종 검색으로 남고 조회 버튼이 사라진다", async (_, value, empty) => {
    await withPage("member", async (page, traffic) => {
      await showLookup(page, "1234567890");
      await search(page).fill(value);
      await absent(lookup(page));
      expect(await search(page).inputValue()).toBe(value);
      if (empty) await visible(noResults(page));
      expect(workplacePaths(traffic)).toStrictEqual([]);
    });
  });

  it("사업장 목록에서 선택하면 검색창이 비고 다음 사업장에 맞는 추천으로 바뀐다", async () => {
    await withPage("member", async (page, traffic) => {
      traffic.reply = { ok: true, rows: [warehouse, building] };
      await showLookup(page, "1234567890");
      await lookup(page).click();

      const resultButtons = button(page, / · 공단 기준 \d+명\s*\(/u);
      await visible(workplaceButton(page, building));
      await visible(workplaceButton(page, warehouse));
      expect(await resultButtons.count()).toBe(2);
      await above(search(page), workplaceButton(page, warehouse));
      await above(search(page), workplaceButton(page, building));
      await visible(page.getByText(headcountNote, { exact: true }));

      await workplaceButton(page, building).click();
      const group = recommendations(page);
      await visible(group);
      expect(await search(page).inputValue()).toBe("");
      await absent(resultButtons);
      await absent(page.getByText(headcountNote, { exact: true }));
      await visible(group.getByRole("button", { name: /건물/u }).first());
      await above(group, favorites(page));
      const oldNames = await group.getByRole("button").allInnerTexts();
      expect(oldNames.length).toBeGreaterThanOrEqual(1);
      expect(oldNames.length).toBeLessThanOrEqual(3);

      traffic.reply = { ok: true, rows: [warehouse] };
      await showLookup(page, "9876543210");
      await lookup(page).click();
      await visible(workplaceButton(page, warehouse));
      expect(await resultButtons.count()).toBe(1);
      await workplaceButton(page, warehouse).click();

      await visible(group.getByRole("button", { name: /창고/u }).first());
      expect(await group.count()).toBe(1);
      const newNames = await group.getByRole("button").allInnerTexts();
      expect(newNames.length).toBeGreaterThanOrEqual(1);
      expect(newNames.length).toBeLessThanOrEqual(3);
      expect(newNames).not.toEqual(oldNames);
      expect(await search(page).inputValue()).toBe("");
      await above(group, favorites(page));
      expect(traffic.lookups).toStrictEqual([
        { method: "POST", body: { bizNo: "1234567890" } },
        { method: "POST", body: { bizNo: "9876543210" } },
      ]);
    });
  });

  it("등록 사업장이 없으면 기존 문구를 표시하고 검색과 자주 쓰는 업종을 계속 쓸 수 있다", async () => {
    await withPage("member", async (page, traffic) => {
      traffic.reply = { ok: false, reason: "none" };
      await showLookup(page, "1234567890");
      await lookup(page).click();
      await visible(page.getByText(noneMessage, { exact: true }));
      await absent(button(page, / · 공단 기준 \d+명/u));
      await visible(favorites(page));

      await search(page).fill("창고");
      await visible(button(page, /창고/u).first());
      await absent(lookup(page));
      await search(page).fill("");
      await favorites(page).getByRole("button", { name: /^건물 관리/u }).click();
      await visible(page.getByRole("heading", { name: "어떤 곳인가요?", exact: true }));
      await page.getByRole("group", { name: "사업 유형" }).getByRole("button").first().click();
      await button(page, "일 더하거나 빼기").click();
      await visible(page.getByText(jobs[0].label, { exact: true }));
      expect(traffic.lookups).toStrictEqual([
        { method: "POST", body: { bizNo: "1234567890" } },
      ]);
    });
  });

  it.each(["no-key", "upstream", "mismatch"] as const)(
    "%s 실패는 음식점판의 기존 조회 실패 문구와 같다",
    async reason => {
      const legacyLines: string[] = [];
      await withPage("off", async (page, traffic) => {
        traffic.reply = { ok: false, reason };
        await visible(oldPrompt(page));
        await page.getByRole("textbox").fill("1234567890");
        const submit = button(page, "조회");
        const before = new Set(await screenLines(page));
        await Promise.all([
          page.waitForResponse(response => new URL(response.url()).pathname === "/workplace"),
          submit.click(),
        ]);
        await visible(submit);
        await expect.poll(() => submit.isEnabled()).toBe(true);
        await expect.poll(async () => {
          const added = (await screenLines(page)).filter(line => !before.has(line));
          return added.length;
        }).toBeGreaterThan(0);
        legacyLines.push(...(await screenLines(page)).filter(line => !before.has(line)));
        expect(traffic.lookups).toHaveLength(1);
      });

      await withPage("member", async (page, traffic) => {
        traffic.reply = { ok: false, reason };
        await showLookup(page, "1234567890");
        const before = await screenLines(page);
        for (const line of legacyLines) expect(before).not.toContain(line);
        await lookup(page).click();
        for (const line of legacyLines) {
          await visible(page.getByText(line, { exact: true }));
        }
        expect(traffic.lookups).toStrictEqual([
          { method: "POST", body: { bizNo: "1234567890" } },
        ]);
      });
    },
  );

  it("비회원은 열 자리에서만 로그인 안내를 보고 기존 로그인 목적지를 사용하며 조회 요청은 없다", async () => {
    await withPage("guest", async (page, traffic) => {
      await enterGuestIndustry(page);
      await back(page).click();
      await visible(start(page));
      const startLinks = await loginDestinations(page);
      await start(page).click();
      await visible(industryTitle(page));

      expect(await search(page).getAttribute("placeholder")).toBe("예) 창고, 건물 관리");
      expect((await screenLines(page)).join("\n")).not.toContain("사업자");
      const beforeLinks = await loginDestinations(page);
      const existingDestinations = new Set([...startLinks, ...beforeLinks]);
      expect(existingDestinations.size).toBeGreaterThan(0);

      await search(page).fill("123456789");
      await absent(page.getByText(loginNote, { exact: true }));
      await absent(lookup(page));
      await search(page).fill("1234567890");
      await visible(page.getByText(loginNote, { exact: true }));
      await absent(lookup(page));
      await absent(noResults(page));

      // Subtract pre-existing links, including duplicate destinations.
      const added = await loginDestinations(page);
      for (const href of beforeLinks) {
        const index = added.indexOf(href);
        if (index >= 0) added.splice(index, 1);
      }
      expect(added).toHaveLength(1);
      expect(existingDestinations.has(added[0])).toBe(true);

      await search(page).press("Enter");
      await visible(page.getByText(loginNote, { exact: true }));
      await search(page).fill("창고");
      await visible(button(page, /창고/u).first());
      await absent(page.getByText(loginNote, { exact: true }));
      await absent(lookup(page));
      expect(workplacePaths(traffic)).toStrictEqual([]);
      expect(traffic.lookups).toStrictEqual([]);
    });
  });

  it("음식점판은 사업자번호 단계를 건너뛰면 음식점 선택 화면을 표시한다", async () => {
    await withPage("off", async (page, traffic) => {
      await visible(oldPrompt(page));
      await visible(page.getByRole("textbox"));
      await visible(button(page, "조회"));
      await visible(button(page, "건너뛰기"));
      await absent(search(page));
      await button(page, "건너뛰기").click();
      await visible(page.getByRole("heading", { name: "어떤 음식점인가요?", exact: true }));
      await absent(industryTitle(page));
      expect(workplacePaths(traffic)).toStrictEqual([]);
    });
  });

  it("업종 검색 결과를 더 보면 선택지가 늘고 고른 업종의 일에서 제안본으로 진행한다", async () => {
    await withPage("member", async (page, traffic) => {
      await search(page).fill("제조");
      await absent(lookup(page));
      const more = button(page, /더\s*보기/u);
      await visible(more);
      const results = button(page, /제조/u);
      const newOption = button(page, /방적제사및화학섬유제품제조업/u);
      const firstLine = (label: string) => label.trim().split(/\r?\n/u, 1)[0].trim();
      const initial = (await results.allInnerTexts()).map(firstLine);
      expect(initial.length).toBeGreaterThan(0);
      await absent(newOption);
      await more.click();
      await expect.poll(() => results.count()).toBeGreaterThan(initial.length);
      const expanded = (await results.allInnerTexts()).map(firstLine);
      expect(expanded).toEqual(expect.arrayContaining(initial));

      await visible(newOption);
      await newOption.click();
      const job = page.getByText(jobs[0].label, { exact: true });
      await visible(job);
      await absent(page.getByRole("heading", { name: "어떤 곳인가요?", exact: true }));
      expect(traffic.paths.filter(path => path === "/first-time-jobs")).toHaveLength(1);
      await job.click();
      await button(page, /제안본|다음/u).click();

      const renderedRow = page.getByText(preview.rows[0].question, { exact: true })
        .or(page.getByText(preview.rows[0].hazard, { exact: true }))
        .or(page.getByText(preview.rows[0].controlMeasure, { exact: true }));
      await visible(renderedRow.first());
      expect(traffic.paths.filter(path => path === "/first-time-preview")).toHaveLength(1);
      expect(workplacePaths(traffic)).toStrictEqual([]);
    });
  });

  it("390픽셀에서 검색창과 사업장 목록과 추천 묶음이 가로로 넘치지 않는다", async () => {
    await withPage("member", async (page, traffic) => {
      async function fits(): Promise<void> {
        const dimensions = await page.evaluate(() => ({
          viewport: window.innerWidth,
          content: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        }));
        expect(dimensions.viewport).toBe(390);
        expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);
      }

      await visible(search(page));
      await fits();
      traffic.reply = { ok: true, rows: [building, warehouse] };
      await showLookup(page, "123-45-67890");
      await fits();
      await lookup(page).click();
      await visible(workplaceButton(page, warehouse));
      await visible(page.getByText(headcountNote, { exact: true }));
      await fits();
      await workplaceButton(page, warehouse).click();
      await visible(recommendations(page));
      await fits();
    }, 390);
  });
});
