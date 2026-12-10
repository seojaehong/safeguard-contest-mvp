import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { chromium, type Browser, type Download, type Locator, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMockAskResponse } from "@/lib/mock-data";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";

const userId = "00000000-0000-4000-8000-0000000000aa";
const scope = {
  organizationId: "00000000-0000-4000-8000-00000000a001",
  siteId: "00000000-0000-4000-8000-00000000a002",
};
const cycleLabel = "합성 정기 위험성평가 (8)";

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger(
    [{ id: scope.organizationId, name: "합성 조직", owner_id: userId }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: "합성 현장" }],
  );
  const signDownload = vi.spyOn(mem.store, "signDownload");
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({
    store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs),
    scopeReader: ledger.reader, newId: randomUUID,
  });
  const api = (method: string, path: string, body: unknown) => handleLedgerApi(service, userId, {
    method, segments: path.split("/"), query: new URLSearchParams(), body,
  });
  return { api, signDownload };
}

describe("회원 원장의 표준 엑셀 응답", () => {
  it("S1·S2 서명에 쓴 파일명을 돌려주고 회차 이름과 확장자를 보존하며 UUID·해시를 넣지 않는다", async () => {
    const ctx = setup();
    const created = await ctx.api("POST", "cycles", { ...scope, cycleLabel, assessmentType: "initial" });
    const { id: cycleId } = created.body.cycle as { id: string };
    for (const hazard of ["합성 화상", "합성 미끄러짐"]) {
      const row = await ctx.api("POST", "assessments", {
        ...scope, cycleId, fields: { process: "합성 공정", hazard, controlMeasure: `${hazard} 대책` },
      });
      expect(row.status).toBe(201);
    }
    ctx.signDownload.mockClear();
    const res = await ctx.api("POST", "standard-exports", { ...scope, cycleId, siteName: "합성 현장" });
    expect(res.status).toBe(201);
    expect(res.body.download).toMatchObject({ fileName: expect.any(String) });
    const { fileName } = res.body.download as { fileName: string };
    expect(ctx.signDownload.mock.lastCall, "산출물 서명에 전달한 이름").toContain(fileName);
    expect(fileName).toContain(cycleLabel);
    expect(fileName).toMatch(/\.xlsx$/);
    expect(fileName).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{6,}/i);
  });

  // exports는 원본 파일과 바인딩 준비 예시가 없다. meeting-exports, tbm-exports,
  // education-exports는 성공 요청 본문과 가짜 작업자의 PPT 성공 응답 예시가 없다.
  // 이 네 서비스 응답은 제외한다. 아래 회의 전 PPT 시험은 브라우저 저장 동작을 검증한다.
});

const origin = "http://127.0.0.1";
const ledgerPath = "/api/risk-v0/ledger/";
const cycle = { id: "cycle", cycle_label: "합성 회차", status: "draft", assessment_type: "initial" };
const site = { id: "site", name: "합성 현장" };
const org = { id: "org", name: "합성 조직", sites: [site] };
const session = {
  access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
  user: { id: "worker", aud: "authenticated", email: "worker@example.test", user_metadata: {}, app_metadata: {} },
};
const previewRow = {
  key: "T00001:C1", group: "C1", question: "합성 위험이 있나요?", job: "현장 정리",
  hazard: "합성 선반 낙하", controlMeasure: "합성 받침대 고정",
};

const formats = [
  { label: "기본 서식으로 내려받기", endpoint: "standard-exports", extension: "xlsx" },
  { label: "회의 전 검토안 PPT", endpoint: "meeting-exports", extension: "pptx" },
] as const;
type Format = (typeof formats)[number];
const exportLabels = [
  ...formats.map(f => f.label), "같은 서식으로 내려받기", "회의 후 확정본 PPT",
  "회의 결과 전파본 PPT", "TBM 카드 PPT", "교육 교안 PPT",
];
const busyLabel = "만드는 중…";
const retryLabel = "다시 받기";
const errorNotice = "자동으로 받지 못했어요. 다시 받기를 눌러 주세요";
declare global {
  interface Window { revokedExportUrls: string[] }
}

function requestGate() {
  let release!: () => void;
  const wait = new Promise<void>(resolveGate => { release = resolveGate; });
  return { wait, release };
}

async function openMemberCycle(page: Page, script: string) {
  let created = false;
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({
      contentType: "text/html",
      body: '<meta charset="utf-8"><div id="root"></div><script>window.process={env:{},browser:true}</script><script src="/app.js"></script>',
    });
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
    if (url.pathname === "/fixture-session") return route.fulfill({ json: session });
    if (url.pathname === "/fixture-workpack") return route.fulfill({ json: buildMockAskResponse("합성 현장", [], "mock", "test") });
    if (!url.pathname.startsWith(ledgerPath)) return route.abort();
    switch (url.pathname.slice(ledgerPath.length)) {
      case "context": return route.fulfill({ json: { organizations: [org] } });
      case "cycles": return route.fulfill({ json: { cycles: created ? [cycle] : [] } });
      case "first-time-jobs": return route.fulfill({ json: { jobs: [{ id: "T00001", label: "현장 정리" }] } });
      case "first-time-preview": return route.fulfill({ json: { rows: [previewRow], customJobCandidates: [] } });
      case "first-time":
        created = true;
        return route.fulfill({ json: { cycleId: cycle.id, cycleLabel: cycle.cycle_label, rowCount: 1, needsCheck: 1, excluded: 0 } });
      case "assessments": return route.fulfill({ json: {
        cycle, assessments: [{
          id: "row", fields: { hazard: previewRow.hazard, process: "합성 공정", controlMeasure: previewRow.controlMeasure },
          scale: {}, acceptable: null, scaleId: null,
        }], bindings: [], scales: [],
      } });
      case "actions": return route.fulfill({ json: { actions: [] } });
      case "decisions": return route.fulfill({ json: { decisions: [] } });
      case "records": return route.fulfill({ json: { participation: [], sharing: [], tbmCards: [] } });
      case "quality": return route.fulfill({ json: { policy: "reason", summary: { required: 0, warning: 0 }, findings: [] } });
      case "scales": return route.fulfill({ json: { builtins: [], registered: [] } });
      case "usage": return route.fulfill({ json: {} });
      default: throw new Error(`예시에 없는 회원 원장 요청: ${url.pathname}`);
    }
  });
  await page.goto(origin + "/?#workspace-resume");
  await page.getByRole("button", { name: /^처음 만들어요/ }).click();
  await page.getByRole("button", { name: /건물 관리/ }).click();
  await page.getByRole("button", { name: "평가표 만들기", exact: true }).click();
  await page.getByRole("button", { name: /^평가표 고치기/ }).click();
  await page.getByText(/「합성 회차」 초안을 만들었어요/).waitFor();
  // 하네스 보정(Claude 261211): 내려받기 버튼은 5단계 「확정·내려받기」 화면에 있다
  await page.getByRole("button", { name: "확정·내려받기로", exact: true }).first().click();
}

async function stubExport(page: Page, format: Format, gate = Promise.resolve(), failFirstFile = false) {
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0xff, format.extension === "xlsx" ? 1 : 2]);
  const download = {
    fileName: `합성 회차 (8)_${format.label}_초안.${format.extension}`,
    url: `${origin}/fixture-files/${format.extension}/opaque?download=%25ED%2595%25A9`,
  };
  const calls: string[] = [];
  const postUrl = origin + ledgerPath + format.endpoint;
  await page.route(url => url.href === postUrl, async route => {
    calls.push(`${route.request().method()} 내보내기`);
    await gate;
    return route.fulfill({ status: 201, json: {
      artifact: { edition: "초안", sizeBytes: bytes.length }, download,
    } });
  });
  await page.route(url => url.href === download.url, route => {
    calls.push(`${route.request().method()} 파일`);
    if (failFirstFile) {
      failFirstFile = false;
      return route.fulfill({ status: 500, contentType: "text/plain", body: "합성 파일 오류" });
    }
    return route.fulfill({ contentType: "application/octet-stream", body: bytes });
  });
  return { download, postUrl, bytes, calls };
}

async function checkSaved(page: Page, saved: Download, file: Awaited<ReturnType<typeof stubExport>>) {
  expect(saved.suggestedFilename()).toBe(file.download.fileName);
  expect(saved.url()).toMatch(/^blob:/);
  const stream = await saved.createReadStream();
  if (!stream) throw new Error("저장된 파일 바이트를 열 수 없습니다");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  expect(Buffer.concat(chunks)).toEqual(file.bytes);
  await page.waitForFunction(url => window.revokedExportUrls.includes(url), saved.url());
}

// 결과 문구의 카피는 명세에 없다. 기존 화면의 글과 링크 자체를 제외하고,
// 다시 받기와 함께 새로 나타난 결과 문장을 찾는다. 다른 조작 영역의 글은 세지 않는다.
async function summaryBeside(retry: Locator, before: string[]) {
  return retry.evaluate((link, previous) => {
    const label = link.textContent?.trim() ?? "";
    const action = link.closest("button, a, [role=button], [role=link]") ?? link;
    for (let block = action.parentElement; block && block !== document.body; block = block.parentElement) {
      const controls = [...block.querySelectorAll("button, a, input, select, textarea, [role=button], [role=link]")];
      if (controls.some(el => el !== action && el.getClientRects().length > 0)) break;
      const lines = block.innerText.split("\n").map(line => line.replace(label, "").trim());
      const summary = lines.find(line => /[가-힣a-z0-9]/i.test(line) && !previous.includes(line));
      if (summary) return summary;
    }
    return "";
  }, before);
}

describe("회원 작업공간에서 파일 내려받기", { timeout: 30_000 }, () => {
  let browser: Browser;
  let page: Page;
  let script: string;
  let errors: string[];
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
    if (!chunk) throw new Error("회원 작업공간 번들이 없습니다");
    script = chunk.code;
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => { await browser?.close(); }, 30_000);
  beforeEach(async () => {
    page = await browser.newPage({ acceptDownloads: true });
    errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      window.revokedExportUrls = [];
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = url => {
        revoke(url);
        window.revokedExportUrls.push(url);
      };
    });
    await openMemberCycle(page, script);
  });
  afterEach(async () => {
    await page?.close();
    expect(errors).toEqual([]);
  });

  it.each(formats)("U1·U2·U3·U5 「$label」를 한 번 누르면 저장되고 요약과 다시 받기가 남는다", async format => {
    const gate = requestGate();
    const file = await stubExport(page, format, gate.wait);
    const button = format.endpoint === "standard-exports" ? page.getByTestId("standard-export")
      : page.getByRole("button", { name: format.label, exact: true });
    await button.waitFor();
    expect((await button.innerText()).trim()).toBe(format.label);
    const before = (await page.locator("body").innerText()).split("\n").map(line => line.trim());
    const exportButtons = page.getByRole("button", { name: new RegExp(`^(?:${[...exportLabels, busyLabel].join("|")})$`) });
    const available = await exportButtons.count();
    const downloads: Download[] = [];
    page.on("download", item => downloads.push(item));
    const [saved] = await Promise.all([
      page.waitForEvent("download"),
      (async () => {
        try {
          await Promise.all([page.waitForRequest(file.postUrl), button.click()]);
          const busy = format.endpoint === "standard-exports" ? page.getByTestId("standard-export")
            : page.getByRole("button", { name: busyLabel, exact: true }).first();
          await expect.poll(() => busy.innerText()).toBe(busyLabel);
          expect(await busy.isDisabled()).toBe(true);
          if (format.endpoint === "meeting-exports") expect(await button.count()).toBe(0);
          expect(await exportButtons.count()).toBe(available);
          for (const other of await exportButtons.all()) expect(await other.isDisabled()).toBe(true);
        } finally { gate.release(); }
      })(),
    ]);
    expect(file.calls).toEqual(["POST 내보내기", "GET 파일"]);
    await checkSaved(page, saved, file);
    const retry = page.getByText(retryLabel, { exact: true });
    await retry.waitFor();
    await expect.poll(() => summaryBeside(retry, before)).not.toBe("");
    expect(downloads).toHaveLength(1);
    const [again] = await Promise.all([page.waitForEvent("download"), retry.click()]);
    await checkSaved(page, again, file);
    expect(downloads).toHaveLength(2);
  });

  it("U4 파일이 만료되면 저장하지 않고 안내를 보이며 다시 받기로 복구한다", async () => {
    const file = await stubExport(page, formats[0], Promise.resolve(), true);
    const names: string[] = [];
    page.on("download", download => names.push(download.suggestedFilename()));
    await page.getByTestId("standard-export").click();
    await page.getByText(errorNotice, { exact: true }).waitFor();
    const retry = page.getByText(retryLabel, { exact: true });
    await retry.waitFor();
    expect(file.calls).toEqual(["POST 내보내기", "GET 파일"]);
    expect(names).toEqual([]);
    const [saved] = await Promise.all([page.waitForEvent("download"), retry.click()]);
    await checkSaved(page, saved, file);
    expect(names).toEqual([file.download.fileName]);
  });
});
