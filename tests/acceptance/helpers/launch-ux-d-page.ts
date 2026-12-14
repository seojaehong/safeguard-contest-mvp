import { resolve } from "node:path";
import type { Page } from "playwright";
import { build } from "vite";
// 갱신 261214 — 안내서 17·28~29·58~61쪽. 저장 후 재조회에는 서버가 변환한 대표 답과 결과 증빙을 돌려준다.
import { parseParticipation, parseSharing } from "@/lib/risk-v0/legal-records"; // 갱신 261214 — 17·28~29·58~61쪽

const origin = "http://127.0.0.1";
export const scope = { organizationId: "org", siteId: "site", cycleId: "cycle" };
export const today = "2026-12-13"; // 16:30 UTC on December 12.
export const member = "합성 담당자";
export const site = "합성 현장";
export const label = "겨울 정기평가";
type Json = Record<string, unknown>;
export type Options = {
  uploaded?: boolean; confirmed?: boolean; required?: number; policy?: "block" | "reason";
  // 갱신 261214 — 안내서 17·28~29·61쪽. 건수를 지정한 경우와 네 단계 전체를 구분한다.
  participation?: number; allStages?: boolean; legacy?: boolean; // 갱신 261214 — 17·28~29·61쪽
  // 갱신 261214 — 안내서 27·58~60쪽. 확인 표지가 있는 회차 결과와 메모만 있는 기록을 구분한다.
  shared?: number; educated?: number; memoOnly?: boolean; // 갱신 261214 — 27·58~60쪽
  previewGate?: Promise<void>;
  // Install a service-backed route after the static fixture, before initial navigation.
  connectLedger?: (page: Page) => Promise<void>;
  selectedCycleId?: string;
};

export async function memberBundle() {
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } }, oxc: { jsx: { runtime: "automatic", development: false } },
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(origin),
      "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify("fixture"),
    },
    build: { write: false, lib: { entry: resolve("tests/helpers/first-time-industry-page.ts"), name: "Member", formats: ["iife"] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!("output" in bundle)) throw new Error("Missing member workspace bundle");
  const js = bundle.output.find(x => x.type === "chunk");
  const css = bundle.output.find(x => x.type === "asset" && x.fileName.endsWith(".css"));
  if (!js || !css || css.type !== "asset") throw new Error("Missing member workspace script or stylesheet");
  return { js: js.code, css: Buffer.from(css.source) };
}

export const button = (p: Page, name: string | RegExp) => p.getByRole("button", { name, exact: true });
export const disclosure = (p: Page, name: RegExp) => button(p, name)
  .or(p.getByRole("link", { name })).or(p.locator("summary:visible").filter({ hasText: name }));

export async function openCycle(page: Page, assets: Awaited<ReturnType<typeof memberBundle>>, opt: Options = {}) {
  const writes: { path: string; body: Json }[] = [];
  const cycle = { id: scope.cycleId, cycle_label: label, assessment_type: "initial", status: opt.confirmed ? "confirmed" : "draft" };
  const rows = ["선반 낙하", "통로 미끄러짐"].map((hazard, i) => ({
    id: "row" + i, fields: { process: "정리", hazard, controlMeasure: "통로 확보", owner: opt.required ? "" : "반장" },
    // 갱신 261214 — 안내서 61쪽. 낮음·허용 가능은 원장의 실제 판정값을 사용한다.
    scale: opt.required ? {} : { riskLevel: "낮음" }, acceptable: opt.required ? null : "acceptable", scaleId: null, // 갱신 261214 — 61쪽
    anchorSheet: opt.uploaded ? "평가표" : null, anchorRow: opt.uploaded ? 5 + i : null, cells: { A: hazard },
  }));
  const findings = rows.slice(0, opt.required ?? 0).map(row => ({
    ruleId: "RQ-R01", level: "required", message: "담당자를 정해 주세요.", basis: [],
    target: { kind: "row", assessmentId: row.id, hazardId: null, anchorRow: row.anchorRow },
  }));
  const review = { sheet: "평가표", counts: { updatedCells: 1, newRows: 0, idCells: 0, missingMarked: 0 },
    idColumn: "J", changes: [{ cell: "A5", before: "통로", after: "통로 확보" }],
    conflicts: [{ col: "C", row: 6, reason: "수식 칸이라 쓰지 않음" }] };
  const binding = { sheet: "평가표", columns: [{ col: "A", header: "위험요인", field: "hazard" }],
    rowClassification: { recordTraces: [
      { kind: "participation", sheet: "회의록", cell: "B7", text: "참석 역할" },
      { kind: "sharing", sheet: "전파대장", cell: "D9", text: "공유 서명" },
    ] } };
  // 갱신 261214 — 안내서 17·28~29·61쪽. 이전 기록은 한 단계 반복, 네 단계 완성은 별도로 요청한다.
  if (opt.allStages && (opt.participation !== undefined || opt.legacy)) throw new Error("Conflicting participation fixtures"); // 갱신 261214 — 17·28~29·61쪽
  const stages = ["hazard_identification", "risk_determination", "control_planning", "post_control_check"]; // 갱신 261214 — 17·28~29·61쪽
  const participation: Json[] = Array.from({ length: opt.allStages ? stages.length : opt.participation ?? 0 }, (_, i) => ({ // 갱신 261214 — 17·28~29·61쪽
    id: "p" + i, held_at: today, stage: opt.legacy ? "risk_determination" : stages[i % stages.length], // 갱신 261214 — 17·28~29·61쪽
    method: "site_walkthrough", participant_count: 2, participant_roles: "반장", note: "", // 갱신 261214 — 17·28~29·61쪽
    ...(opt.legacy ? {} : { worker_rep_requested: false, worker_rep_participated: null }),
  }));
  // 갱신 261214 — 안내서 58~60쪽. 기존 이력은 서버 증빙 표지를 사용하며 메모에 복사한 두 문구는 인정하지 않는다.
  const topics = "유해·위험 요인, 위험성 수준, 개선대책, 이행 결과"; // 갱신 261214 — 58~60쪽
  const marker = "회차 결과 네 항목 확인 · " + topics; // 갱신 261214 — 58~60쪽
  const sharing: Json[] = [...Array<string>(opt.shared ?? 0).fill("posting"), ...Array<string>(opt.educated ?? 0).fill("safety_education")].map((method, i) => ({
    id: "s" + i, method, shared_at: today, timing: "after", audience: "작업자", audience_count: 2, // 갱신 261214 — 58~60쪽
    evidence_refs: opt.legacy || opt.memoOnly ? [] : [marker], // 갱신 261214 — 58~60쪽
    note: opt.memoOnly ? (i === 0 ? "결과 공유 확인 · " + topics : marker) : "", // 갱신 261214 — 58~60쪽
  }));
  await page.clock.setFixedTime(new Date("2026-12-12T16:30:00Z"));
  await page.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    switch (url.pathname) {
      case "/": return route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script></html>' });
      case "/app.css": return route.fulfill({ contentType: "text/css", body: assets.css });
      case "/app.js": return route.fulfill({ contentType: "application/javascript", body: assets.js });
      case "/fixture-session": return route.fulfill({ json: { access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
        user: { id: "worker", email: "worker@example.test", aud: "authenticated", user_metadata: { name: member, full_name: member }, app_metadata: {} } } });
      case "/file": return route.fulfill({ headers: { "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(url.searchParams.get("name")!) }, body: "fixture" });
    }
    if (/^\/fonts\/[\w-]+\.ttf$/.test(url.pathname) || url.pathname === "/brand/ClawMark.svg") return route.fulfill({ path: resolve("public" + url.pathname) });
    if (!url.pathname.startsWith("/api/risk-v0/ledger/")) return route.abort();
    const path = url.pathname.split("/").pop()!;
    if (path === "export-preview") await opt.previewGate;
    const body: Json = req.method() === "POST" ? req.postDataJSON() : {};
    if (req.method() === "POST") writes.push({ path, body });
    const data: Record<string, unknown> = {
      context: { organizations: [{ id: "org", name: "합성 조직", sites: [{ id: "site", name: site }] }] },
      cycles: { cycles: [cycle] }, assessments: { cycle, assessments: rows, bindings: opt.uploaded ? [binding] : [], scales: [] },
      quality: { policy: opt.policy ?? "reason", summary: { required: findings.length, warning: 0 }, findings },
      actions: { actions: [] }, decisions: { decisions: [] }, scales: { builtins: [], registered: [] },
      records: { participation, sharing, tbmCards: [] }, usage: {}, "export-preview": review,
    };
    if (path in data) return route.fulfill({ json: data[path] });
    if (req.method() !== "POST") return route.fulfill({ status: 405 });
    const meetingFiles: Record<string, string> = { pre: "검토안.pptx", final: "확정본.pptx", broadcast: "전파본.pptx" };
    const fileKinds: Record<string, string> = { "standard-exports": "기본.xlsx", exports: "원본.xlsx",
      "meeting-exports": meetingFiles[String(body.kind)], "education-exports": "교안.pptx", "tbm-exports": "작업전점검.pptx" };
    if (path in fileKinds) {
      const fileName = "SafeClaw " + fileKinds[path];
      return route.fulfill({ status: 201, json: { download: { url: origin + "/file?name=" + encodeURIComponent(fileName), fileName, expiresInSeconds: 600 },
        artifact: { id: "file", edition: "초안", issued_at: today }, plan: review, review, slides: [], omitted: [], overflowEstimates: [] } });
    }
    if (path === "confirm") {
      cycle.status = "confirmed";
      return route.fulfill({ json: { cycle, issued: rows.length } });
    }
    // 갱신 261214 — 안내서 17·28~29·58~61쪽. POST 원문과 서버가 저장한 이력을 분리한다.
    if (path === "participation" || path === "sharing") { // 갱신 261214 — 17·28~29·58~61쪽
      const parsed = path === "participation" ? parseParticipation(body) : parseSharing(body); // 갱신 261214 — 17·28~29·58~61쪽
      if ("errors" in parsed) return route.fulfill({ status: 400, json: parsed }); // 갱신 261214 — 17·28~29·58~61쪽
      const records = path === "participation" ? participation : sharing; // 갱신 261214 — 17·28~29·58~61쪽
      records.push({ id: "added-" + records.length, ...parsed.value }); // 갱신 261214 — 17·28~29·58~61쪽
    } else if (path !== "tbm-logs") return route.fulfill({ status: 404, json: { message: "Unknown fixture route: " + path } }); // 갱신 261214 — 17·28~29·58~61쪽
    return route.fulfill({ status: 201, json: { id: "saved" } });
  });
  await opt.connectLedger?.(page);
  await page.goto(origin + "/#workspace-resume", { timeout: 12_000 }); // 갱신 261214 — 61쪽. Windows에서 최초 화면 로드가 4초를 넘겼다.
  await disclosure(page, /^저장한 평가표 열기$/).click();
  await page.getByRole("combobox", { name: "회차", exact: true }).selectOption(opt.selectedCycleId ?? scope.cycleId);
  // 갱신 261214 — 안내서 61쪽 화면 진입 시 Windows에서 회차 로딩 후 클릭이 4초를 넘겨 이 동작에만 여유를 둔다.
  await page.getByRole("navigation", { name: "위험성평가 진행 단계" }).getByRole("button", { name: /^확정·내려받기/ }).click({ timeout: 12_000 }); // 갱신 261214 — 61쪽
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  return (path: string) => writes.filter(w => w.path === path).map(w => w.body);
}
