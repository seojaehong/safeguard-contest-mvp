import { chromium } from "playwright";
import { expect, it } from "vitest";

const port = process.env.RISK_PHOTO_BROWSER_PORT;
it.skipIf(!port)("adds a streamed photo candidate to a draft ledger only once", async () => {
  const baseUrl = new URL(`http://127.0.0.1:${Number(port)}`).origin;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const cycles = ["draft", "confirmed"].map(status => ({ id: status, status, cycle_label: status, assessment_type: "regular" }));
    const seedRow = { id: "first", fields: { hazard: "기존 행" }, scale: {}, anchorRow: null, scaleId: null, acceptable: "unknown" };
    const rows = [seedRow];
    const writes: unknown[] = [];
    const events: string[] = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== baseUrl) return route.abort();
      if (!url.pathname.startsWith("/api/risk-v0/ledger/")) return route.continue();
      const key = url.pathname.split("/").pop();
      const cycle = cycles.find(c => c.id === url.searchParams.get("cycleId"));
      if (key === "usage") events.push(route.request().postDataJSON().event);
      if (key === "assessments" && route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        writes.push(body);
        rows.push({ ...seedRow, id: "added", fields: body.fields });
        return route.fulfill({ json: { assessmentId: "added" } });
      }
      const data: Record<string, unknown> = {
        context: { organizations: [{ id: "org", name: "조직", sites: [{ id: "site", name: "현장" }] }] },
        cycles: { cycles }, assessments: { cycle, assessments: rows, bindings: [], scales: [] },
        scales: { builtins: [], registered: [] }, actions: { actions: [] }, decisions: { decisions: [] },
        records: { participation: [], sharing: [], tbmCards: [] },
        quality: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] }, usage: {}
      };
      return route.fulfill({ json: data[key ?? ""] ?? {} });
    });
    await page.addInitScript(() => {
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
    await add.click();
    await panel.getByRole("button", { name: "평가표에 넣었어요" }).waitFor();
    expect(writes).toEqual([{ organizationId: "org", siteId: "site", cycleId: "draft",
      fields: { hazard: "추락 · 발판 가장자리가 열려 있습니다.", identificationMethod: "사진 분석 후보" } }]);
    expect(events.filter(e => e.startsWith("photo_"))).toEqual(["photo_suggest_view", "photo_suggest_add"]);
    expect(await page.locator("#risk-step-fix td").filter({ hasText: "추락 · 발판 가장자리가 열려 있습니다." }).count()).toBe(1);
    await menu.getByRole("button", { name: /^시작하기 /u }).click();
    await page.getByTestId("cycle-select").selectOption("confirmed");
    await menu.getByRole("button", { name: /^고치기 /u }).click();
    expect(await input.isDisabled()).toBe(true);
    expect(await panel.getByText("근거 확정").count()).toBe(0);
  } finally {
    await browser.close();
  }
}, 240_000);
