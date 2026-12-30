import { BUILTIN_SPECS, viewOf } from "@/lib/risk-v0/scale-spec";
import path from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import { build } from "vite";

const port = process.env.RISK_PHOTO_BROWSER_PORT;
const offline = process.env.RISK_PHOTO_BROWSER_OFFLINE === "1";

async function buildOfflinePage() {
  const entry = path.resolve("tests/helpers/risk-photo-workspace.ts");
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    oxc: { jsx: { runtime: "automatic", development: false } },
    resolve: { alias: { "@": path.resolve(".") } },
    define: {
      "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify("http://127.0.0.1"),
      "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
      "process.env.NODE_ENV": JSON.stringify("production")
    },
    build: { write: false, lib: { entry, name: "RiskPhotoWorkspace", formats: ["iife"] } }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Expected a one-shot workspace build");
  const chunk = bundle.output.find(file => file.type === "chunk");
  if (!chunk) throw new Error("Offline workspace bundle is missing");
  return `<!doctype html><meta charset="utf-8"><div id="root"></div><script>${chunk.code.replace(/<\/script/gi, "<\\/script")}</script>`;
}

it.skipIf(!port && !offline).each(["fresh", "scales unavailable"])("adds a streamed photo candidate to a draft ledger only once (%s)", async refresh => {
  const baseUrl = new URL(`http://127.0.0.1:${Number(port || 80)}`).origin;
  const html = offline ? await buildOfflinePage() : null;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on("pageerror", error => console.error(error));
    const cycles = ["draft", "confirmed"].map(status => ({ id: status, status, cycle_label: status, assessment_type: "regular" }));
    const seedRow = { id: "first", fields: { hazard: "기존 행" }, scale: {}, anchorRow: null, scaleId: null, acceptable: "unknown" };
    const rows = Array.from({ length: 16 }, (_, i) => ({ ...seedRow, id: `existing-${i + 1}` }));
    const writes: unknown[] = [];
    const events: string[] = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseUrl) return route.abort();
      if (html && url.pathname === "/tools/risk-ledger") return route.fulfill({ contentType: "text/html", body: html });
      if (html && !url.pathname.startsWith("/api/risk-v0/ledger/")) return route.abort();
      if (!url.pathname.startsWith("/api/risk-v0/ledger/")) return route.continue();
      const key = url.pathname.split("/").pop();
      const cycle = cycles.find(c => c.id === url.searchParams.get("cycleId"));
      if (key === "usage") events.push(route.request().postDataJSON().event);
      if (key === "assessments" && route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        writes.push(body);
        rows.push({ ...seedRow, id: "added", fields: body.fields });
        return route.fulfill({ status: 201, json: { assessmentId: "added", assessment: rows.at(-1) } });
      }
      if (key === "scales" && cycle?.id === "draft" && writes.length && refresh === "scales unavailable") {
        return route.fulfill({ status: 503, json: { message: "척도 조회 실패" } });
      }
      const data: Record<string, unknown> = {
        context: { canAnalyzePhotos: true, organizations: [{ id: "org", name: "조직", sites: [{ id: "site", name: "현장" }] }] },
        cycles: { cycles }, assessments: { cycle, assessments: rows, bindings: [], scales: [] },
        scales: { builtins: [], registered: [] }, actions: { actions: [] }, decisions: { decisions: [] },
        records: { participation: [], sharing: [], tbmCards: [] },
        quality: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] }, usage: {}
      };
      return route.fulfill({ json: data[key ?? ""] ?? {} });
    });
    await page.addInitScript(() => {
      Object.defineProperty(window, "FaceDetector", { value: class { async detect() { return [{ boundingBox: { x: 4, y: 4, width: 16, height: 16 } }]; } } });
      localStorage.setItem("sb-127-auth-token", JSON.stringify({
        access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: "test", aud: "authenticated", user_metadata: {}, app_metadata: {} }
      }));
      const original = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (input !== "/api/input-photos/hazard-analysis") return original(input, init);
        if (!(init?.body instanceof FormData) || init.body.getAll("photos").length !== 1
          || new Headers(init.headers).get("accept") !== "text/event-stream") throw new Error("Invalid photo request");
        const candidate = { id: "ledge", label: "추락", detail: "발판 가장자리가 열려 있습니다." };
        const stream = new ReadableStream({
          start(controller) {
            const send = (kind: string, confirmed: boolean) => {
              const evidence = { sourceId: "ref", sourceType: "safeclaw-db", title: "발판 점검", excerpt: "난간을 확인합니다." };
              const row = { ...candidate,
                harness: { authority: "safeclaw-db-mcp", status: confirmed ? "confirmed" : "pending",
                  evidence: confirmed ? [evidence] : [], confirmedAt: confirmed ? "2026-12-05" : null,
                  confirmedControls: confirmed ? [{ text: "난간 점검", evidenceSourceIds: ["ref"] }] : [] },
                userDecision: { status: "pending", allowed: ["accepted"], requiresHarnessConfirmation: true }
              };
              const payload = { ok: true, analysis: { status: "analyzed", candidates: [row] } };
              controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ kind, payload })}\n\n`));
            };
            send("candidates", false);
            window.addEventListener("release-evidence", () => { send("final", true); controller.close(); }, { once: true });
          }
        });
        return Promise.resolve(new Response(stream, { headers: { "content-type": "text/event-stream" } }));
      };
    });
    await page.goto(`${baseUrl}/tools/risk-ledger`);
    const menu = page.getByRole("navigation", { name: "위험성평가 진행 단계" });
    await page.getByText("저장한 평가표 열기", { exact: true }).click();
    const panel = page.getByTestId("risk-photo-hazard");
    const input = panel.locator('input[type="file"]');
    expect(await input.isDisabled()).toBe(true);
    await page.getByTestId("cycle-select").selectOption("draft");
    await menu.getByRole("button", { name: /^고치기 /u }).click();
    await panel.getByRole("heading", { name: "사진으로 위험요인 찾기" }).waitFor();
    const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
    await input.setInputFiles({ name: "fixture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await panel.getByText("근거 확인 중", { exact: true }).waitFor();
    expect(await panel.getByText("추락", { exact: true }).isVisible()).toBe(true);
    const add = panel.getByRole("button", { name: "평가표에 넣기" });
    expect(await add.isDisabled()).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event("release-evidence")));
    await panel.getByText("근거 확정").waitFor();
    await panel.getByText(/난간을 확인합니다/u).waitFor();
    const heading = page.locator("#risk-step-fix h3").filter({ hasText: "평가표(" });
    const target = page.getByTestId("risk-actions").getByRole("combobox", { name: "대상 행" });
    const options = target.locator("option");
    expect(await heading.textContent()).toBe("평가표(16행)");
    expect(await options.last().textContent()).toContain("16번");
    await add.click();
    await panel.getByRole("button", { name: "평가표에 넣었어요" }).waitFor();
    expect(writes).toEqual([{ organizationId: "org", siteId: "site", cycleId: "draft",
      fields: { hazard: "추락 · 발판 가장자리가 열려 있습니다.", identificationMethod: "사진 분석 후보" } }]);
    expect(events.filter(e => e.startsWith("photo_"))).toEqual(["photo_suggest_view", "photo_suggest_add"]);
    expect.soft(await heading.textContent()).toBe("평가표(17행)");
    expect.soft(await options.last().textContent()).toBe("17번 · 추락 · 발판 가장자리가 열려 있습니다.");
    expect.soft(await options.last().getAttribute("value")).toBe("added");
    expect(await page.locator("#risk-step-fix td").filter({ hasText: "추락 · 발판 가장자리가 열려 있습니다." }).count()).toBe(1);
    await target.selectOption("added");
    expect(await target.inputValue()).toBe("added");
    await menu.getByRole("button", { name: /^시작하기 /u }).click();
    await page.getByTestId("cycle-select").selectOption("confirmed");
    // 조치 대상을 골라 두고 저장하지 않았으므로 먼저 묻는다
    await page.getByRole("button", { name: "저장하지 않고 열기", exact: true }).click();
    await menu.getByRole("button", { name: /^고치기 /u }).click();
    expect(await input.isDisabled()).toBe(true);
    expect(await panel.getByText("근거 확정").count()).toBe(0);
  } finally {
    await browser.close();
  }
}, 240_000);

it.skipIf(!offline)("tells the user when an edit was not saved and keeps text typed while a save is pending", async () => {
  const html = await buildOfflinePage();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const cycle = { id: "draft", status: "draft", cycle_label: "합성", assessment_type: "regular" };
    const scale = viewOf(Object.values(BUILTIN_SPECS)[0]);
    const rows = ["A", "B", "C"].map((id, i) => ({
      id, fields: { hazard: id }, scale: {}, anchorRow: i + 4, scaleId: null, acceptable: "unknown"
    }));
    const data: Record<string, unknown> = {
      context: { organizations: [{ id: "org", name: "조직", sites: [{ id: "site", name: "현장" }] }] },
      cycles: { cycles: [cycle] }, assessments: { cycle, assessments: rows, bindings: [], scales: [] },
      scales: { builtins: [scale], registered: [] }, actions: { actions: [] }, decisions: { decisions: [] },
      records: { participation: [], sharing: [], tbmCards: [] },
      quality: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] }
    };
    const writes: string[] = [];
    let release!: () => void;
    let pending = new Promise<void>(resolve => { release = resolve; });
    const recordPatches: Record<string, string>[] = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
      if (!url.pathname.startsWith("/api/risk-v0/ledger/")) return route.abort();
      const key = url.pathname.split("/").at(-1) ?? "";
      if (route.request().method() === "PATCH") {
        writes.push(key);
        if (key === "draft") recordPatches.push(route.request().postDataJSON());
        await pending;
        return route.fulfill({ json: key === "draft"
          ? { cycle: { ...cycle, person_in_charge: "합성 담당", conducted_from: recordPatches.at(-1)?.conductedFrom ?? null } }
          : { assessment: { id: key, acceptable: "acceptable" } } });
      }
      if (route.request().method() === "POST" && key === "confirm") {
        writes.push("confirm");
        return route.fulfill({ json: { cycle: { ...cycle, status: "confirmed" }, issued: 0 } });
      }
      if (key === "cycle-scale") return route.fulfill({ json: { scale: { name: "합성 척도" }, updated: 3 } });
      return route.fulfill({ json: data[key] ?? {} });
    });
    await page.addInitScript(() => localStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
      user: { id: "test", aud: "authenticated", user_metadata: {}, app_metadata: {} }
    })));
    await page.goto("http://127.0.0.1/");
    await page.getByText("저장한 평가표 열기", { exact: true }).click();
    await page.getByTestId("cycle-select").selectOption("draft");
    await page.getByRole("navigation").getByRole("button", { name: /^고치기 /u }).click();
    const inputs = page.locator('#risk-step-fix table select[aria-label$="행 허용 여부"]');
    await inputs.first().waitFor();
    await inputs.evaluateAll(selects => {
      for (const select of selects) {
        (select as HTMLSelectElement).value = "acceptable";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    // 같은 순간에 들어온 나머지 수정은 보내지 않고, 저장하지 못했다고 알린다
    await expect.poll(() => writes.slice()).toEqual(["A"]);
    release();
    const ledger = page.getByTestId("risk-ledger");
    await expect.poll(() => ledger.innerText()).toContain("한 번 더 눌러 주세요");
    await expect.poll(() => inputs.nth(1).isEnabled()).toBe(true);
    await inputs.nth(1).selectOption("acceptable");
    await expect.poll(() => writes.slice()).toEqual(["A", "B"]);
    await expect.poll(() => ledger.innerText()).not.toContain("한 번 더 눌러 주세요");

    // 평가 기록: 담당자를 저장하는 동안 적은 날짜가 남는다
    pending = new Promise<void>(resolve => { release = resolve; });
    await page.getByLabel("평가 담당자", { exact: true }).fill("합성 담당");
    await page.getByRole("button", { name: "실시 시기·담당자 저장", exact: true }).click();
    await expect.poll(() => writes.at(-1)).toBe("draft");
    await page.getByLabel("실시 시작일", { exact: true }).fill("2026-12-30");
    release();
    await expect.poll(() => ledger.innerText()).toContain("실시 시기·담당자를 저장했습니다.");
    expect(await page.getByLabel("실시 시작일", { exact: true }).inputValue()).toBe("2026-12-30");
    expect(await page.getByLabel("평가 담당자", { exact: true }).inputValue()).toBe("합성 담당");

    // 같은 회차를 다시 읽어도 저장하지 않은 날짜는 남는다
    await page.locator("#risk-step-fix").getByLabel("척도 바꾸기(이 회차 모든 행)").first().selectOption(`builtin:${scale.key}`);
    await page.getByRole("button", { name: "이 회차 모든 행에 척도 적용", exact: true }).click();
    await expect.poll(() => ledger.innerText()).toContain("합성 척도");
    await expect.poll(() => page.getByLabel("실시 시작일", { exact: true }).inputValue()).toBe("2026-12-30");

    // 다른 창에서 담당자가 바뀌었으면 적던 이름 대신 새 이름을 보여 준다
    await page.getByLabel("평가 담당자", { exact: true }).fill("적던 이름");
    data.assessments = { cycle: { ...cycle, person_in_charge: "다른 창" }, assessments: rows, bindings: [], scales: [] };
    await page.locator("#risk-step-fix").getByLabel("척도 바꾸기(이 회차 모든 행)").first().selectOption(`builtin:${scale.key}`);
    await page.getByRole("button", { name: "이 회차 모든 행에 척도 적용", exact: true }).click();
    await expect.poll(() => page.getByLabel("평가 담당자", { exact: true }).inputValue()).toBe("다른 창");
    expect(await page.getByLabel("실시 시작일", { exact: true }).inputValue()).toBe("2026-12-30");

    // 다른 창에서 허용 여부가 바뀌면 적던 조건을 비우고, 원래 값으로 돌아와도 되살리지 않는다
    const applyScale = async () => {
      await page.locator("#risk-step-fix").getByLabel("척도 바꾸기(이 회차 모든 행)").first().selectOption(`builtin:${scale.key}`);
      await page.getByRole("button", { name: "이 회차 모든 행에 척도 적용", exact: true }).click();
    };
    const reload = (acceptable: string) => {
      data.assessments = { cycle: { ...cycle, person_in_charge: "다른 창" }, assessments: rows.map(row => ({ ...row, acceptable })), bindings: [], scales: [] };
    };
    await inputs.nth(2).selectOption("conditional");
    const typedCondition = page.locator("#risk-step-fix table").getByLabel("허용 조건", { exact: true });
    await typedCondition.fill("적던 조건");
    reload("unacceptable");
    await applyScale();
    await expect.poll(() => inputs.nth(2).inputValue()).toBe("unacceptable");
    reload("unknown");
    await applyScale();
    await expect.poll(() => inputs.nth(2).inputValue()).toBe("unknown");
    expect(await typedCondition.count()).toBe(0);

    // 저장하지 않은 날짜가 있으면 확정을 막고, 저장하러 가게 한다
    await page.getByRole("button", { name: "확정·내려받기로", exact: true }).click();
    await page.locator("summary", { hasText: "평가 확정" }).click();
    await page.getByLabel("확정한 사람", { exact: true }).fill("합성 담당");
    const confirm = page.getByRole("button", { name: "평가 확정하기", exact: true });
    expect(await confirm.isDisabled()).toBe(true);
    await page.getByRole("button", { name: "저장하러 가기", exact: true }).click();
    await page.getByRole("button", { name: "실시 시기·담당자 저장", exact: true }).click();
    await expect.poll(() => writes.at(-1)).toBe("draft");
    await expect.poll(() => ledger.innerText()).toContain("실시 시기·담당자를 저장했습니다.");
    await page.getByRole("button", { name: "확정·내려받기로", exact: true }).click();
    await expect.poll(() => confirm.isEnabled()).toBe(true);
    await confirm.click();
    await expect.poll(() => writes.slice(-2)).toEqual(["draft", "confirm"]);
    expect(recordPatches.at(-1)).toMatchObject({ conductedFrom: "2026-12-30" });
  } finally {
    await browser.close();
  }
}, 120_000);

it.skipIf(!offline)("asks before opening another ledger or file when something is not saved", async () => {
  const html = await buildOfflinePage();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const cycles = ["draft", "other"].map(id => ({ id, status: "draft", cycle_label: "합성 " + id, assessment_type: "regular" }));
    const row = { fields: { hazard: "합성 위험" }, scale: {}, anchorRow: 4, scaleId: null, acceptable: "unknown" };
    const opened: string[] = [];
    const posts: string[] = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
      if (!url.pathname.startsWith("/api/risk-v0/ledger/")) return route.abort();
      const key = url.pathname.split("/").at(-1) ?? "";
      const cycle = cycles.find(item => item.id === url.searchParams.get("cycleId"));
      if (key === "assessments" && cycle) opened.push(cycle.id);
      if (route.request().method() === "POST" && key !== "usage") {
        posts.push(key);
        return route.fulfill({ status: 503, json: { message: "합성 실패" } });
      }
      const data: Record<string, unknown> = {
        context: { organizations: [{ id: "org", name: "조직", sites: [{ id: "site", name: "현장" }] }] },
        cycles: { cycles }, assessments: { cycle, assessments: [{ ...row, id: cycle?.id + "-row" }], bindings: [], scales: [] },
        scales: { builtins: [], registered: [] }, actions: { actions: [] }, decisions: { decisions: [] },
        records: { participation: [], sharing: [], tbmCards: [] },
        quality: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] }
      };
      return route.fulfill({ json: data[key] ?? {} });
    });
    await page.addInitScript(() => localStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
      user: { id: "test", aud: "authenticated", user_metadata: {}, app_metadata: {} }
    })));
    await page.goto("http://127.0.0.1/");
    const select = page.getByTestId("cycle-select");
    const step = (name: RegExp) => page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name }).click();
    const manager = page.getByLabel("평가 담당자", { exact: true });
    const ask = page.getByRole("group", { name: "저장하지 않은 내용이 있어요" });
    await page.getByText("저장한 평가표 열기", { exact: true }).click();

    // 적던 것이 없으면 묻지 않는다
    await select.selectOption("other");
    await expect.poll(() => opened.at(-1)).toBe("other");
    await step(/^시작하기 /u);
    await select.selectOption("draft");
    await expect.poll(() => opened.at(-1)).toBe("draft");
    expect(await ask.count()).toBe(0);

    // 적던 것이 있으면 먼저 묻고, 돌아가면 그대로 남아 있다
    await step(/^고치기 /u);
    await manager.fill("적던 이름");
    await step(/^시작하기 /u);
    const before = opened.length;
    await select.selectOption("other");
    await ask.waitFor();
    expect(await select.inputValue()).toBe("draft");
    expect(opened.length).toBe(before);
    await ask.getByRole("button", { name: "돌아가서 저장하기", exact: true }).click();
    await manager.waitFor({ state: "visible" });
    expect(await manager.inputValue()).toBe("적던 이름");

    // 다른 단계를 거쳐 가도 적던 화면으로 돌아간다
    await step(/^점검 결과 /u);
    await step(/^시작하기 /u);
    await select.selectOption("other");
    await ask.getByRole("button", { name: "돌아가서 저장하기", exact: true }).click();
    await manager.waitFor({ state: "visible" });

    // 새 회차를 만들거나 처음 만들기로 넘어갈 때도 묻는다
    await page.getByText("회차 설정", { exact: true }).click();
    await page.getByLabel("새 회차 이름", { exact: true }).fill("합성 새 회차");
    await page.getByRole("button", { name: "회차 만들기", exact: true }).click();
    await ask.waitFor();
    expect(posts).toEqual([]);
    await ask.getByRole("button", { name: "돌아가서 저장하기", exact: true }).click();
    expect(await ask.count()).toBe(0);
    expect(await manager.inputValue()).toBe("적던 이름");
    await page.getByLabel("새 회차 이름", { exact: true }).fill("");
    await step(/^시작하기 /u);
    await page.getByRole("button", { name: /^처음 만들어요/u }).click();
    await ask.waitFor();

    // 묻는 동안 다른 것을 고르면 앞서 고른 것은 버린다
    await page.getByRole("button", { name: /^쓰던 서식이 있어요/u }).click();
    await expect.poll(() => ask.count()).toBe(0);
    await step(/^고치기 /u);

    // 새 파일을 올릴 때도 묻는다
    await step(/^시작하기 /u);
    expect(await ask.count()).toBe(0);
    await page.getByRole("button", { name: /^쓰던 서식이 있어요/u }).click();
    const file = { name: "합성.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("PK") };
    await page.getByTestId("start-upload").setInputFiles(file);
    await ask.waitFor();
    expect(posts).toEqual([]);
    await ask.getByRole("button", { name: "저장하지 않고 열기", exact: true }).click();
    await expect.poll(() => posts.length).toBeGreaterThan(0);

    // 저장하지 않고 열기를 고르면 다른 평가표가 열린다
    await select.selectOption("other");
    await ask.getByRole("button", { name: "저장하지 않고 열기", exact: true }).click();
    await expect.poll(() => opened.at(-1)).toBe("other");
    await step(/^고치기 /u);
    expect(await manager.inputValue()).toBe("");
    expect(await ask.count()).toBe(0);
  } finally {
    await browser.close();
  }
}, 120_000);
