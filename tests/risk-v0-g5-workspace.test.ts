import { resolve } from "node:path";
import { chromium, type Browser } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parseSharing } from "@/lib/risk-v0/legal-records";

const origin = "http://127.0.0.1";
let script: string;
let browser: Browser;

beforeAll(async () => {
  const result = await build({
    envDir: false, configFile: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(origin),
      "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
    },
    build: { write: false, lib: { entry: resolve("tests/helpers/first-time-industry-page.ts"), name: "Workspace", formats: ["iife"] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  const chunk = "output" in bundle && bundle.output.find(item => item.type === "chunk");
  if (!chunk) throw new Error("Missing workspace bundle");
  script = chunk.code;
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => { await browser?.close(); });

const materials = [
  { id: "a", kind: "broadcast", fileName: "합성 전파본.pptx", date: "2026-12-13" },
  { id: "b", kind: "education", fileName: "합성 교안.pptx", date: "2026-12-13", course: "regular" },
];
const sharing = materials.map(({ id, kind, fileName }) => {
  const education = kind === "education";
  const parsed = parseSharing({
    timing: "after", sharedAt: "2026-12-13", audience: "포장팀", audienceCount: 2,
    evidenceRefs: [fileName, "별도 증빙"], resultConfirmed: !education,
    ...(education ? { method: "safety_education", course: "regular", materialId: id, instructorRole: "팀장" }
      : { method: "posting", artifactId: id }),
  }, education);
  if ("errors" in parsed) throw new Error(JSON.stringify(parsed.errors));
  return { id, ...parsed.value };
});

async function open(mode: "reuse" | "new" | "records", options: { doubleClick?: boolean; sameName?: boolean } = {}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const selected = { id: "selected", cycle_label: "지정 회차", status: "draft", assessment_type: "ad_hoc" };
  const saved = mode === "reuse" ? selected : { ...selected, id: "new", cycle_label: "정기 평가" };
  let created = false;
  const requests: unknown[] = [];
  const reads: string[] = [];
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const json = (value: unknown) => route.fulfill({ json: value });
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html",
      body: '<meta charset="utf-8"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>' });
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
    if (url.pathname === "/fixture-session") return json({
      access_token: "synthetic", refresh_token: "fixture", expires_at: 4102444800,
      user: { id: "worker", aud: "authenticated", user_metadata: {}, app_metadata: {} },
    });
    if (!url.pathname.startsWith("/api/risk-v0/ledger/")) return route.abort();
    switch (url.pathname.split("/").at(-1)) {
      case "context": return json({ organizations: [{ id: "org", name: "조직", sites: [{ id: "site", name: "현장" }] }] });
      case "cycles": return json({ cycles: created ? [saved] : [selected] });
      case "assessments":
        reads.push(url.searchParams.get("cycleId") ?? "");
        return json({ cycle: created ? saved : selected, assessments: created ? [
          { id: "row", fields: { hazard: "합성 위험" }, scale: {}, acceptable: null, scaleId: null },
        ] : [], bindings: [], scales: [] });
      case "actions": return json({ actions: [] });
      case "decisions": return json({ decisions: [] });
      case "records": {
        const copy = { ...materials[0], id: "second-edition" };
        const record = { ...sharing[0], evidence_refs: [
          ...sharing[0].evidence_refs, "사용 전파본 · a", "사용 전파본 · second-edition",
        ] };
        return json({ participation: [], tbmCards: [],
          materials: options.sameName ? [...materials, copy] : materials,
          sharing: options.sameName ? [record] : sharing });
      }
      case "quality": return json({ policy: "reason", summary: { required: 0, warning: 0 }, findings: [] });
      case "scales": return json({ builtins: [], registered: [] });
      case "usage": return json({});
      case "first-time-jobs": return json({ jobs: [{ id: "T00001", label: "현장 정리", initial: true }] });
      case "first-time-preview": return json({ rows: [
        { key: "T00001:C1", group: "C1", question: "위험", job: "현장 정리", hazard: "합성 위험", controlMeasure: "확인" },
      ] });
      case "first-time":
        requests.push(route.request().postDataJSON());
        created = true;
        return json({ cycleId: saved.id, cycleLabel: saved.cycle_label, rowCount: 1, needsCheck: 1, excluded: 0 });
      default: return route.abort();
    }
  });
  await page.goto(origin + "/#workspace-resume");
  if (mode !== "records") {
    await page.getByText("저장한 평가표 열기", { exact: true }).click();
    await page.getByTestId("cycle-select").selectOption(selected.id);
  }
  await page.getByRole("button", { name: /^처음 만들어요/ }).click();
  await page.getByRole("button", { name: /건물 관리/ }).click();
  await page.getByRole("button", { name: "건물 관리사무소", exact: true }).click();
  const submit = page.getByRole("button", { name: "평가표 만들기", exact: true });
  if (options.doubleClick) {
    await submit.evaluate(button => {
      if (!(button instanceof HTMLButtonElement)) throw new Error("Missing submit button");
      button.click();
      button.click();
    });
  } else await submit.click();
    await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
  return { page, requests, reads };
}

// 261213 루프 정지 — 고른 회차 연결(1번)은 삼각검수 2바퀴 연속 새 P1 로 이번 판에서 뺐다. 다음 판에서 회차 단위 설계와 함께.
it.todo("다음 판: 고른 빈 회차 연결 — 두 번 눌러도 한 번만 보낸다");

it("lists two distinct editions with the same filename once per publication ID", async () => {
  const { page } = await open("records", { sameName: true });
  await page.getByRole("button", { name: "확인하고 받기" }).click();
  await page.getByText("참여·공유·교육 기록과 보존 항목", { exact: true }).click();
  const name = materials[0].fileName;
  const text = await page.getByTestId("risk-records").locator("p").filter({ hasText: name }).textContent();
  expect(text?.split(name)).toHaveLength(3);
  expect(text).toContain("별도 증빙");
  await page.close();
}, 20_000);

it.todo("다음 판: 고른 빈 회차 연결 — 고른 회차를 보내고 새로 만든 행을 다시 읽는다");
it.todo("다음 판: 고른 빈 회차 연결 — 못 채우면 새 회차 이름을 바로 알린다");

it("renders each linked file once, preserving evidence and instructor in existing records", async () => {
  const { page, requests } = await open("records");
  expect(requests[0]).not.toHaveProperty("cycleId");
  await page.getByRole("button", { name: "확인하고 받기" }).click();
  await page.getByText("참여·공유·교육 기록과 보존 항목", { exact: true }).click();
  const records = page.getByTestId("risk-records");
  await records.waitFor();
  for (const { fileName, kind } of materials) {
    const text = await records.locator("p").filter({ hasText: fileName }).textContent();
    expect.soft(text?.split(fileName)).toHaveLength(2);
    expect(text).toContain("별도 증빙");
    expect(text).not.toContain("[object Object]");
    expect(text).toContain(kind === "broadcast" ? "네 항목 모두 공유" : "결과 공유 확인 필요");
    if (kind === "education") expect(text).toContain("교육자 역할 · 팀장");
  }
  await page.close();
}, 20_000);
