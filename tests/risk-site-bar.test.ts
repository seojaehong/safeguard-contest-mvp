import path from "node:path";
import { chromium } from "playwright";
import { expect, it, vi } from "vitest";
import { build } from "vite";
import { initialSite } from "@/components/RiskSiteBar";

it("저장한 사업장을 회원별로 확인하고 저장소가 차단돼도 첫 사업장을 열어요", () => {
  const orgs = [{ id: "empty", name: "빈 회사", sites: [] }, { id: "org", name: "회사",
    sites: [{ id: "a", name: "본사" }, { id: "b", name: "분점" }] }];
  const getItem = vi.fn((key: string) => key.endsWith(":one") ? "b" : "missing");
  vi.stubGlobal("localStorage", { getItem });
  try {
    expect(initialSite("one", orgs)?.siteId).toBe("b");
    expect(initialSite("two", orgs)?.siteId).toBe("a");
    getItem.mockImplementation(() => { throw new Error("blocked"); });
    expect(initialSite("one", orgs)).toEqual({ organizationId: "org", siteId: "a" });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("사업장을 추가하고 바꿔도 저장된 회차가 섞이지 않고 마지막 사업장으로 돌아와요", async () => {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    oxc: { jsx: { runtime: "automatic", development: false } },
    resolve: { alias: { "@": path.resolve(".") } },
    define: {
      "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify("http://127.0.0.1"),
      "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
      "process.env.NODE_ENV": JSON.stringify("production")
    },
    build: { write: false, lib: { entry: path.resolve("tests/helpers/risk-photo-workspace.ts"), name: "SiteTest", formats: ["iife"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Expected browser bundle");
  const js = bundle.output.find(file => file.type === "chunk");
  const css = bundle.output.find(file => file.type === "asset" && file.fileName.endsWith(".css"));
  if (!js || css?.type !== "asset") throw new Error("Missing browser assets");
  const html = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}${css.source}</style><div id="root"></div><script>${js.code.replace(/<\/script/gi, "<\\/script")}</script>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(10000);
    const org = { id: "org", name: "가".repeat(100), sites: [{ id: "a", name: "본사" }] };
    const previews: string[] = [];
    const creations: string[] = [];
    const requests: unknown[] = [];
    await page.addInitScript(() => localStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
      user: { id: "test", aud: "authenticated", user_metadata: {}, app_metadata: {} }
    })));
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/tools/risk-ledger") return route.fulfill({ contentType: "text/html", body: html });
      if (!url.pathname.startsWith("/api/risk-v0/ledger/")) return route.abort();
      const key = url.pathname.split("/").pop();
      if (key === "context") return route.fulfill({ json: { organizations: [org] } });
      if (key === "cycles" && route.request().method() === "POST") {
        return route.fulfill({ json: { cycle: { id: "upload", cycle_label: "업로드", status: "draft", assessment_type: "initial" } } });
      }
      if (key === "assessments") return route.fulfill({ json: { cycle: { id: "upload" }, assessments: [], scales: [] } });
      if (key === "scales") return route.fulfill({ json: { builtins: [], registered: [] } });
      if (key === "uploads") return route.fulfill({ json: { path: "fixture", upload: { url: url.origin + "/api/risk-v0/ledger/put" } } });
      if (key === "sources") return route.fulfill({ json: { sourceFile: { id: "source" }, sheetDecisions: [], proposals: [] } });
      if (key === "first-time-preview") {
        previews.push(route.request().postDataJSON().siteId);
        return route.fulfill({ json: { rows: [{ key: "prep:cut", group: "cut", job: "다듬기·썰기",
          hazard: "칼에 베임", question: "칼을 쓰나요?", controlMeasure: "장갑 착용" }] } });
      }
      if (key === "first-time") {
        creations.push(route.request().postDataJSON().siteId);
        return route.fulfill({ json: { cycleId: "new", cycleLabel: "합성 평가", rowCount: 1, needsCheck: 0, excluded: 0 } });
      }
      if (key === "workspaces") {
        requests.push(route.request().postDataJSON());
        if (requests.length === 1) return route.fulfill({ status: 503, json: { message: "다시 해주세요" } });
        org.sites.push({ id: "b", name: "분점" });
        return route.fulfill({ json: { ok: true, organizations: [org], created: { organizationId: org.id, siteId: "b" } } });
      }
      const id = url.searchParams.get("siteId");
      return route.fulfill({ json: key === "cycles" ? { cycles: [{ id, cycle_label: "회차-" + id, assessment_type: "regular", status: "draft" }] } : {} });
    });
    await page.goto("http://127.0.0.1/tools/risk-ledger");
    const add = page.getByRole("button", { name: "사업장 추가" });
    const current = page.getByRole("combobox", { name: "지금 사업장" });
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    await page.getByTestId("risk-ledger").waitFor();
    expect(await current.count()).toBe(0);
    expect(await page.getByTestId("risk-ledger").innerText()).toContain(org.name + " · 본사");
    expect(await fits()).toBe(true);
    await add.click();
    expect(await page.getByLabel("사업장 이름").inputValue()).toBe("본사");
    await page.getByLabel("어느 회사인가요?").selectOption(org.id);
    await page.getByLabel("사업장 이름").fill("분점");
    expect(await fits()).toBe(true);
    await page.getByText("추가하기", { exact: true }).click();
    await page.getByText("다시 해주세요").waitFor();
    expect(await page.getByLabel("사업장 이름").inputValue()).toBe("분점");
    await page.getByText("추가하기", { exact: true }).click();
    await page.getByText(/이제 이 사업장에 저장돼요/).waitFor();
    expect(requests[0]).toEqual({ requestId: expect.stringMatching(/^[\da-f-]{36}$/), organizationId: "org", siteName: "분점" });
    expect(requests[1]).toEqual(requests[0]);
    expect(await current.inputValue()).toBe("b");
    // A name too long for the box stays readable in full, beside level buttons.
    for (const width of [390, 768, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.locator("span", { hasText: org.name + " · 분점" }).isVisible(), String(width)).toBe(true);
      expect(await fits(), String(width)).toBe(true);
    }
    const bottom = async (item: typeof add) => { const box = (await item.boundingBox())!; return box.y + box.height; };
    expect(Math.abs(await bottom(current) - await bottom(add))).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await add.click();
    await page.getByLabel("사업장 이름").fill("추가");
    expect(await current.isDisabled()).toBe(true);
    await page.getByLabel("사업장 이름").fill("본사");
    expect(await current.isEnabled()).toBe(true);
    await page.getByRole("button", {name:/취소|닫기/}).first().click();
    expect(await fits()).toBe(true);
    const cycles = page.getByTestId("cycle-select");
    await cycles.locator('option[value="b"]').waitFor({ state: "attached" });
    expect(await cycles.textContent()).not.toContain("회차-a");
    await page.reload();
    expect(await current.inputValue()).toBe("b");
    await current.selectOption("a");
    await cycles.locator('option[value="a"]').waitFor({ state: "attached" });
    expect(await cycles.textContent()).not.toContain("회차-b");
    await page.getByText("처음 만들어요", { exact: true }).click();
    expect(await current.isDisabled()).toBe(true);
    expect(await add.isDisabled()).toBe(true);
    const reason = page.getByText(/작성 중에는 사업장을/);
    expect(await reason.isVisible()).toBe(false);
    expect(await current.getAttribute("aria-describedby")).toBe(await reason.getAttribute("id"));
    expect(await add.getAttribute("aria-describedby")).toBe(await reason.getAttribute("id"));
    await add.focus();
    await reason.waitFor();
    await page.getByText("처음 화면으로", { exact: true }).click();
    await current.selectOption("b");
    await page.evaluate(() => sessionStorage.setItem("safeclaw:first-time-carry", JSON.stringify({
      v: 3, savedAt: Date.now(), answers: { business: "korean", jobs: ["prep"], rowAnswers: { "prep:cut": {value: "yes", source:"proposal"} } }
    })));
    await page.reload();
    const destination = page.getByRole("combobox", { name: "어느 사업장에 저장할까요?" });
    expect(await destination.inputValue()).toBe("");
    expect(creations).toEqual([]);
    await destination.selectOption("a");
    await page.getByText("평가표를 다시 열어 주세요.", { exact: true }).waitFor();
    expect(previews).toEqual(["a"]);
    expect(creations).toEqual(["a"]);
    await current.selectOption("b");
    await cycles.locator('option[value="b"]').waitFor({ state: "attached" });
    expect(await page.getByTestId("risk-first-time").count()).toBe(0);
    await page.getByText("쓰던 서식이 있어요", { exact: true }).click();
    await page.getByTestId("start-upload").setInputFiles({ name: "분점자료.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("synthetic") });
    await page.getByText(/분점자료.xlsx/).waitFor();
    expect(await current.isDisabled()).toBe(true);
    expect(await add.isDisabled()).toBe(true);
    await page.getByText("처음 화면으로", { exact: true }).click();
    expect(await current.isEnabled()).toBe(true);
    org.sites.pop();
    await page.reload();
    await cycles.locator('option[value="a"]').waitFor({ state: "attached" });
    expect(await current.count()).toBe(0);
  } finally {
    await browser.close();
  }
}, 120000);
