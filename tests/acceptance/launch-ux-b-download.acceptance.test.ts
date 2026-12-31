import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMockAskResponse } from "@/lib/mock-data";
import {
  memoryRiskFileStore, supabaseRiskFileStore, type RiskFileStore, type SignedTransfer, type StorageBucketApi,
} from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";

const userId = "00000000-0000-4000-8000-0000000000aa";
const scope = {
  organizationId: "00000000-0000-4000-8000-00000000a001",
  siteId: "00000000-0000-4000-8000-00000000a002",
};

const storagePath = [
  scope.organizationId, scope.siteId, "00000000-0000-4000-8000-0000000000c1",
  "artifacts", "00000000-0000-4000-8000-0000000000f1.xlsx",
].join("/");
const koreanFileName = "2026 정기 위험성평가 (8)_SafeClaw_초안.xlsx";

function signingFixture() {
  const fakeBucket: StorageBucketApi = {
    async createSignedUploadUrl() { throw new Error("내려받기 시험에서 업로드를 요청했습니다"); },
    async createSignedUrl(path, _exp, options) {
      const base = `https://x.supabase.co/storage/v1/object/sign/ra-files/${path}?token=t`;
      const download = options?.download;
      const signedUrl = download
        ? encodeURI(base + "&" + new URLSearchParams({ download: download === true ? "" : download }).toString())
        : base;
      return { data: { signedUrl }, error: null };
    },
  };
  const signer = vi.spyOn(fakeBucket, "createSignedUrl");
  return { files: supabaseRiskFileStore(() => fakeBucket), signer };
}

describe("저장소 내려받기 서명", () => {
  it("F1·F2 한글 파일명이 한 번만 인코딩되고 기존 서명 토큰이 남는다", async () => {
    const { files, signer } = signingFixture();
    const signed = await files.signDownload(storagePath, { downloadName: koreanFileName });
    const params = new URL(signed.url).searchParams;
    expect(params.get("download")).toBe(koreanFileName);
    expect(params.get("token")).toBe("t");
    expect(signer.mock.calls.some(([, , options]) => options?.download !== undefined)).toBe(false);
  });

  it("F2 이름을 지정하지 않으면 서명 주소에 내려받기 쿼리가 없다", async () => {
    const { files } = signingFixture();
    const signed = await files.signDownload(storagePath);
    const params = new URL(signed.url).searchParams;
    expect(params.has("download")).toBe(false);
    expect(params.get("token")).toBe("t");
  });
});

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger(
    [{ id: scope.organizationId, name: "합성 조직", owner_id: userId }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: "합성 현장" }],
  );
  const files: RiskFileStore = mem.store;
  const signatures: (SignedTransfer & { fileName: string })[] = [];
  const sign = files.signDownload.bind(files);
  vi.spyOn(files, "signDownload").mockImplementation(async (path, options) => {
    const transfer = await sign(path, options);
    if (options?.downloadName !== undefined) signatures.push({ ...transfer, fileName: options.downloadName });
    return transfer;
  });
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({
    store: ledger.store, files, runJob: fakeWorker(mem, jobs),
    scopeReader: ledger.reader, newId: randomUUID,
  });
  const api = (method: string, path: string, body: unknown) => handleLedgerApi(service, userId, {
    method, segments: path.split("/"), query: new URLSearchParams(), body,
  });
  return { api, signatures };
}

async function standardExport(cycleLabel: string) {
  const { api, signatures } = setup();
  const created = await api("POST", "cycles", { ...scope, cycleLabel, assessmentType: "initial" });
  if (!created.body.cycle) throw new Error(`합성 회차 「${cycleLabel}」 생성 실패 (HTTP ${created.status})`);
  const { id: cycleId } = created.body.cycle as { id: string };
  const row = await api("POST", "assessments", {
    ...scope, cycleId, fields: { process: "합성 공정", hazard: "합성 미끄러짐", controlMeasure: "합성 매트" },
  });
  expect(row.status).toBe(201);
  const result = await api("POST", "standard-exports", { ...scope, cycleId, siteName: "합성 현장" });
  expect(result.status).toBe(201);
  return { body: result.body, signatures };
}

describe("회원 원장의 기본 서식 내보내기", () => {
  it("S1·S3 서명에 쓴 이름과 유효 시간을 돌려주고 식별자 포함 여부는 거짓이다", async () => {
    const cycleLabel = "2026 정기 위험성평가 (8)";
    const { body, signatures } = await standardExport(cycleLabel);
    const download = body.download as { url: string; fileName: string; expiresInSeconds: number };
    const signed = signatures.find(item => item.url === download.url);
    if (!signed) throw new Error("응답 주소와 일치하는 파일명 지정 서명을 찾을 수 없습니다");
    expect(download.fileName).toBe(signed.fileName);
    expect(download.fileName).toContain(cycleLabel);
    expect(download.fileName).toMatch(/\.xlsx$/);
    expect(download.expiresInSeconds).toEqual(expect.any(Number));
    expect(download.expiresInSeconds).toBe(signed.expiresInSeconds);
    expect(body.idsIncluded).toBe(false);
  });

  it("S4 회차 이름의 빗금은 기본 서식 파일명에서 밑줄이 된다", async () => {
    const { body } = await standardExport("2026/12 합성 정기");
    const { fileName } = body.download as { fileName: string };
    expect(fileName).toContain("2026_12 합성 정기");
    expect(fileName).not.toContain("/");
  });
});

const origin = "http://127.0.0.1";
const ledgerPath = "/api/risk-v0/ledger/";
const cycle = { id: "cycle", cycle_label: "합성 회차", status: "draft", assessment_type: "initial", conducted_from: "2026-12-23", person_in_charge: "합성 담당", created_at: "2026-12-22T16:00:00Z" };
const site = { id: "site", name: "합성 현장" };
const org = { id: "org", name: "합성 조직", sites: [site] };
const session = {
  access_token: "synthetic-token", refresh_token: "fixture", expires_at: 4102444800,
  user: { id: "worker", aud: "authenticated", email: "worker@example.test", user_metadata: { name: "합성 담당" }, app_metadata: {} },
};
const previewRow = {
  key: "T00001:C1", group: "C1", question: "합성 위험이 있나요?", job: "현장 정리",
  hazard: "합성 선반 낙하", controlMeasure: "합성 받침대 고정",
};

const formats = [
  { label: "초안 엑셀 받기", endpoint: "standard-exports", extension: "xlsx", retryLabel: "엑셀 다시 받기" },
  { label: "회의 전 검토안 PPT 받기", endpoint: "meeting-exports", extension: "pptx", retryLabel: "PPT 다시 받기" },
] as const;
type Format = (typeof formats)[number];
const exportLabels = [
  ...formats.map(f => f.label), "회의 후 확정본 받기",
  "회의 결과 전파본 받기", "작업 전 점검(TBM) 자료 받기", "교육 교안 PPT 받기",
];
const busyLabel = "만드는 중…";
const expiresInSeconds = 600;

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
    if (url.pathname === ledgerPath + "worker-reports" && route.request().method() === "GET") {
      return route.fulfill({ json: { reports: [] } });
    }
    switch (url.pathname.slice(ledgerPath.length)) {
      case "context": return route.fulfill({ json: { organizations: [org] } });
      case "cycles": return route.fulfill({ json: { cycles: created ? [cycle] : [] } });
      case "first-time-jobs": return route.fulfill({ json: { jobs: [{ id: "T00001", label: "현장 정리",
        initial: true }] } });
      case "first-time-preview": return route.fulfill({ json: { rows: [previewRow], customJobCandidates: [] } });
      case "first-time":
        created = true;
        return route.fulfill({ json: { cycleId: cycle.id, cycleLabel: cycle.cycle_label, rowCount: 1, needsCheck: 1, excluded: 0 } });
      case "assessments": return route.fulfill({ json: {
        cycle, assessments: [{
          id: "row", firstTime: true, anchorRow: null, anchorSheet: null, fields: { hazard: previewRow.hazard, process: "합성 공정", controlMeasure: previewRow.controlMeasure, owner: "합성 담당", due: "2027-01-06" },
          scale: { riskLevel: "하" }, acceptable: "acceptable", scaleId: null,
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
  await page.getByRole("heading", { name: "어떤 곳인가요?", exact: true }).waitFor();
  await page.getByRole("group", { name: "사업 유형" }).getByRole("button").first().click();
  await page.getByRole("button", { name: "평가표 만들기", exact: true }).click();
  await page.getByRole("heading", { name: "정하기", exact: true }).waitFor();
  await page.getByText(/위험 1개를 다 채워 두었어요/).first().waitFor();
  await page.getByRole("button", { name: "확인하고 받기", exact: true }).click();
  await page.getByRole("button", { name: "초안 엑셀 받기", exact: true }).waitFor();
  expect(await page.getByRole("button", { name: "엑셀 받기", exact: true }).count()).toBe(0);
  await revealExports(page);
}

// Expand the record and material sections before testing every export lock.
async function revealExports(page: Page) {
  for (const label of exportLabels) {
    const control = page.getByRole("button", { name: label, exact: true });
    for (let i = 0; i < 5 && !(await control.isVisible()); i++) {
      const closed = page.locator("details:not([open])").filter({ has: page.getByRole("button", { name: label, exact: true, includeHidden: true }) });
      const summary = closed.locator(":scope > summary:visible").first();
      if (await summary.isVisible()) await summary.click();
      else {
        const topic = /회의 전|회의 후/.test(label) ? /근로자 참여/ : /전파/.test(label) ? /결과 공유/ : /교육|작업 전/;
        const toggle = page.getByRole("button", { name: topic, expanded: false })
          .or(page.getByRole("button", { name: /기록|자료|더 보기/, expanded: false })).first();
        await toggle.click();
      }
    }
    await control.waitFor();
  }
}

async function stubExport(page: Page, format: Format, gate = Promise.resolve()) {
  const postUrl = origin + ledgerPath + format.endpoint;
  const storageOrigin = "http://127.0.0.1:8491";
  const path = `/storage/v1/object/sign/ra-files/fixture.${format.extension}`;
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x11]);
  const fileName = `합성 회차 (8)_${format.label}_초안.${format.extension}`;
  const signedUrls: string[] = [];
  const storageRequests: { url: string; type: string }[] = [];

  await page.route(postUrl, async route => {
    if (route.request().method() !== "POST") return route.fulfill({ status: 405 });
    const url = `${storageOrigin}${path}?token=t${signedUrls.length + 1}&download=${encodeURIComponent(fileName)}`;
    signedUrls.push(url);
    await gate;
    return route.fulfill({ status: 201, json: {
      artifact: { edition: "초안", sizeBytes: bytes.length },
      idsIncluded: false, download: { fileName, url, expiresInSeconds },
    } });
  });
  await page.route(url => url.origin === storageOrigin, route => {
    const req = route.request();
    const url = new URL(req.url());
    storageRequests.push({ url: url.href, type: req.resourceType() });
    const download = url.searchParams.get("download");
    if (url.pathname !== path || download === null) return route.fulfill({ status: 404 });
    return route.fulfill({
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(download)}`,
      },
      body: bytes,
    });
  });
  return { postUrl, fileName, signedUrls, storageRequests };
}

describe("회원 작업공간에서 파일 내려받기", { timeout: 30_000 }, () => {
  let browser: Browser;
  let page: Page;
  let script: string;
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
  afterAll(async () => { await browser?.close(); }, 60_000);
  beforeEach(async () => {
    page = await browser.newPage({ acceptDownloads: true });
    page.setDefaultTimeout(15_000);
    await page.clock.install();
    await openMemberCycle(page, script);
  });
  afterEach(async () => { await page?.close(); });

  it.each(formats)("U1·U2·U4 「$label」를 한 번 누르면 한글 이름으로 저장되고 다시 받기 링크로 같은 파일을 받는다", async format => {
    const file = await stubExport(page, format);
    const popup = vi.fn();
    page.on("popup", popup);
    const button = page.getByRole("button", { name: format.label, exact: true });
    const [first] = await Promise.all([page.waitForEvent("download"), button.click()]);
    expect(file.signedUrls).toHaveLength(1);
    const [url] = file.signedUrls;
    expect(first.suggestedFilename()).toBe(file.fileName);
    expect(first.url()).toBe(url);
    expect(popup).not.toHaveBeenCalled();
    expect(file.storageRequests).toEqual([{ url, type: "document" }]);

    const retry = page.locator(`a[aria-label="${format.retryLabel}"]`);
    await retry.waitFor();
    expect(await retry.getAttribute("href")).toBe(url);
    const [again] = await Promise.all([page.waitForEvent("download"), retry.click()]);
    expect(again.suggestedFilename()).toBe(file.fileName);
    expect(again.url()).toBe(url);
    expect(file.signedUrls).toHaveLength(1);
    expect(file.storageRequests).toEqual([{ url, type: "document" }, { url, type: "document" }]);
  });

  it("U3 엑셀 생성 중에는 진행 안내를 보이고 내보내기를 잠그며 응답 뒤 파일을 받는다", async () => {
    const gate = requestGate();
    const file = await stubExport(page, formats[0], gate.wait);
    const button = page.getByRole("button", { name: formats[0].label, exact: true });
    await button.waitFor();
    const pressed = await button.elementHandle();
    if (!pressed) throw Error("Missing export button");
    const buttons = page.getByRole("button", { name: new RegExp(`^(?:${[...exportLabels, busyLabel].map(value => value.replace(/[()]/gu, "\\$&")).join("|")})$`) });
    const count = await buttons.count();
    expect(count).toBe(exportLabels.length);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      (async () => {
        try {
          await Promise.all([page.waitForRequest(file.postUrl), button.click()]);
          await page.getByText(/^(?:처리하고 있어요|처리 중입니다|만드는 중)[….]*$/).waitFor();
          expect(file.storageRequests).toEqual([]);
          expect(await pressed.isDisabled()).toBe(true);
          expect(await buttons.count()).toBe(count);
          for (const other of await buttons.all()) expect(await other.isDisabled()).toBe(true);
        } finally {
          gate.release();
        }
      })(),
    ]);
    expect(await download.failure()).toBeNull();
    expect(download.suggestedFilename()).toBe(file.fileName);
  });

  // 바꾼 결정(261211, 비평 2차): 만료 뒤 자동 재생성은 TBM 카드 중복 발행·사용량 중복을 낳아 뗐다.
  // 만료되면 낡은 주소로 이동하지 않고, 다시 만들지도 않고, 버튼으로 다시 만들라고 안내한다.
  it("U5 만료 후 엑셀 다시 받기는 낡은 주소로 가지 않고 다시 만들라고 안내한다", async () => {
    const file = await stubExport(page, formats[0]);
    const [first] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: formats[0].label, exact: true }).click()]);
    expect(file.signedUrls).toHaveLength(1);
    const [oldUrl] = file.signedUrls;
    expect(first.url()).toBe(oldUrl);

    const retry = page.locator('a[aria-label="엑셀 다시 받기"]');
    await retry.waitFor();
    await page.clock.fastForward((expiresInSeconds + 1) * 1000);
    await retry.click();
    await page.getByText("받기 주소가 만료됐어요. 위 버튼으로 다시 만들어 주세요.").waitFor();
    expect(file.signedUrls).toHaveLength(1);
    expect(file.storageRequests).toEqual([{ url: oldUrl, type: "document" }]);
    expect(await page.locator('a[aria-label="엑셀 다시 받기"]').count()).toBe(0);
  });
});
