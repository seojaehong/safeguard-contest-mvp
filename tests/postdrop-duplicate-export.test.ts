import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { artifactPath, memoryRiskFileStore, supabaseRiskFileStore, type StorageBucketApi } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo } from "./helpers/risk-ledger-fakes";
import { TWO_TIER_SHEET, twoTierExtract } from "./fixtures/risk-v0/two-tier-extract";

// 합성 사용자·조직 — 실제가 아니다.
const USER = "00000000-0000-4000-8000-0000000000aa";
const ORG = "00000000-0000-4000-8000-00000000a001";
const SITE = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG, siteId: SITE };
const CONFIRM = { measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성: 참여·공유 기록은 이 시험 범위 밖" };

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG, name: "합성 조직", owner_id: USER }], [{ id: SITE, organization_id: ORG, name: "합성 사업장" }]);
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID });
  const api = (method: string, path: string, body: unknown = {}, query = "") =>
    handleLedgerApi(service, USER, { method, segments: path.split("/"), query: new URLSearchParams(query), body });
  return { mem, ledger, api };
}
type Ctx = ReturnType<typeof setup>;
type Exported = { artifact: { id: string; sha256: string; edition: string }; download: { url: string; fileName: string } };

const original = () =>
  encodeWorkbook({
    sheets: [sheetInfo(TWO_TIER_SHEET.name, TWO_TIER_SHEET.dims, { merges: TWO_TIER_SHEET.merges, printArea: TWO_TIER_SHEET.printArea })],
    extracts: { [TWO_TIER_SHEET.name]: twoTierExtract() }
  });

async function newCycle(ctx: Ctx, label: string, previousCycleId?: string) {
  const made = await ctx.api("POST", "cycles", { ...A, cycleLabel: label, assessmentType: "regular", ...(previousCycleId ? { previousCycleId } : {}) });
  expect(made.status).toBe(201);
  return (made.body.cycle as { id: string }).id;
}

/** 올리기 → 연결 저장. 제안된 연결을 그대로 쓴다 */
async function uploadAndBind(ctx: Ctx, cycleId: string, bytes: Uint8Array) {
  const up = await ctx.api("POST", "uploads", { ...A, cycleId, fileName: "합성 서식.xlsx" });
  const { path, upload } = up.body as { path: string; upload: { url: string } };
  ctx.mem.put(upload.url, bytes);
  const reg = await ctx.api("POST", "sources", { ...A, cycleId, path, fileName: "합성 서식.xlsx" });
  expect(reg.status).toBe(201);
  const registered = reg.body as unknown as {
    sourceFile: { id: string };
    proposals: { binding: { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: { col: string; target: string }[] } }[];
  };
  const proposal = registered.proposals[0].binding;
  const saved = await ctx.api("POST", "bindings", {
    ...A, sourceFileId: registered.sourceFile.id, sheet: TWO_TIER_SHEET.name,
    headerRows: proposal.headerRows, dataStartRow: proposal.dataStartRow, dataEndRow: proposal.dataEndRow, columns: proposal.columns,
    sheetDecisions: [{ name: TWO_TIER_SHEET.name, status: "adopted" }],
    scale: { scaleKey: "kogas-4x5", name: "합성 행렬 척도", formula: null }
  });
  expect(saved.status).toBe(201);
}

async function exportSame(ctx: Ctx, cycleId: string) {
  const out = await ctx.api("POST", "exports", { ...A, cycleId });
  expect(out.status).toBe(201);
  return out.body as unknown as Exported;
}

/** 저장소에 남은 발행 파일 경로 */
const storedArtifacts = (ctx: Ctx) => [...ctx.mem.objects.keys()].filter((path) => path.includes("/artifacts/")).sort();
const recordedArtifacts = (ctx: Ctx) => ctx.ledger.tables.artifacts.map((a) => a.storage_path).sort();

afterEach(() => {
  vi.restoreAllMocks();
});

describe("같은 내용 다시 내려받기 — 저장소 객체", () => {
  it("같은 서식 엑셀을 변경 없이 두 번 받으면 저장소에는 기록된 파일만 남는다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    await uploadAndBind(ctx, cycleId, original());

    const first = await exportSame(ctx, cycleId);
    const second = await exportSame(ctx, cycleId);

    expect(second.artifact.id).toBe(first.artifact.id);
    expect(ctx.ledger.tables.artifacts).toHaveLength(1);
    expect(storedArtifacts(ctx)).toEqual(recordedArtifacts(ctx));
    // 기록된 파일은 그대로 받을 수 있다
    expect(ctx.mem.get(second.download.url)).toEqual(ctx.mem.get(first.download.url));
  });

  it("기본 서식·회의자료도 같은 내용 재발행 때 새 객체를 남기지 않는다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    await uploadAndBind(ctx, cycleId, original());

    for (const [path, body] of [["standard-exports", { siteName: "합성 사업장" }], ["meeting-exports", { kind: "pre", siteName: "합성 사업장" }]] as const) {
      const first = await ctx.api("POST", path, { ...A, cycleId, ...body });
      const second = await ctx.api("POST", path, { ...A, cycleId, ...body });
      expect([first.status, second.status]).toEqual([201, 201]);
      expect((second.body.artifact as { id: string }).id).toBe((first.body.artifact as { id: string }).id);
    }
    expect(ctx.ledger.tables.artifacts).toHaveLength(2);
    expect(storedArtifacts(ctx)).toEqual(recordedArtifacts(ctx));
  });

  it("새 객체를 지우지 못해도 내려받기는 된다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    await uploadAndBind(ctx, cycleId, original());
    const first = await exportSame(ctx, cycleId);
    vi.spyOn(ctx.mem.store, "remove").mockRejectedValue(new Error("합성 저장소 오류"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const second = await exportSame(ctx, cycleId);

    expect(second.artifact.id).toBe(first.artifact.id);
    expect(ctx.mem.get(second.download.url)).toEqual(ctx.mem.get(first.download.url));
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("내용이 달라지면 새 파일을 그대로 둔다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    await uploadAndBind(ctx, cycleId, original());
    await exportSame(ctx, cycleId);
    const rows = ctx.ledger.tables.assessments.filter((a) => a.cycle_id === cycleId);
    expect((await ctx.api("PATCH", `assessments/${rows[0].id}`, { ...A, fields: { owner: "합성 담당 삼" } })).status).toBe(200);
    await exportSame(ctx, cycleId);

    expect(ctx.ledger.tables.artifacts).toHaveLength(2);
    expect(storedArtifacts(ctx)).toEqual(recordedArtifacts(ctx));
  });
});

describe("파일 저장 어댑터 — 지우기", () => {
  const path = artifactPath(A, "00000000-0000-4000-8000-0000000000c1", "00000000-0000-4000-8000-0000000000f1", "xlsx");

  it("Supabase 구현은 경로를 검사한 뒤 그 객체 하나만 지운다", async () => {
    const removed: string[][] = [];
    const bucket: StorageBucketApi = {
      async createSignedUploadUrl() { throw new Error("지우기 시험에서 업로드를 요청했습니다"); },
      async createSignedUrl() { throw new Error("지우기 시험에서 내려받기를 요청했습니다"); },
      async remove(paths) { removed.push(paths); return { data: [], error: null }; }
    };
    const store = supabaseRiskFileStore(() => bucket);
    await store.remove(path);
    expect(removed).toEqual([[path]]);
    await expect(store.remove("../etc/passwd")).rejects.toThrow();
    expect(removed).toHaveLength(1);
  });

  it("Supabase 저장소 오류는 오류로 올린다", async () => {
    const store = supabaseRiskFileStore(() => ({
      async createSignedUploadUrl() { return { data: null, error: { message: "unused" } }; },
      async createSignedUrl() { return { data: null, error: { message: "unused" } }; },
      async remove() { return { data: null, error: { message: "Object locked" } }; }
    }));
    await expect(store.remove(path)).rejects.toThrow(/Object locked/);
  });

  it("메모리 구현은 객체를 지우고, 없는 객체는 조용히 지나간다", async () => {
    const mem = memoryRiskFileStore("http://127.0.0.1:9");
    mem.put((await mem.store.signUpload(path)).url, new Uint8Array([1]));
    await mem.store.remove(path);
    expect(mem.objects.has(path)).toBe(false);
    await expect(mem.store.remove(path)).resolves.toBeUndefined();
  });
});

describe("초안·확정 파일 바이트가 같을 때 — 응답과 발행 기록의 판 표시", () => {
  it("응답의 판 표시는 저장된 발행 기록과 같다", async () => {
    const ctx = setup();
    // 앞 회차를 확정해 위험요인 ID 가 실린 파일을 받는다
    const first = await newCycle(ctx, "2026 정기");
    await uploadAndBind(ctx, first, original());
    expect((await ctx.api("POST", "confirm", { ...A, cycleId: first, ...CONFIRM })).status).toBe(200);
    const withIds = ctx.mem.get((await exportSame(ctx, first)).download.url);

    // 다음 회차 — 그 파일을 그대로 올리면 모든 행이 이미 ID 를 가진다
    const next = await newCycle(ctx, "2027 정기", first);
    await uploadAndBind(ctx, next, withIds);
    const rows = ctx.ledger.tables.assessments.filter((a) => a.cycle_id === next);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.hazard_id)).toBe(true);

    const draft = await exportSame(ctx, next);
    expect((await ctx.api("POST", "confirm", { ...A, cycleId: next, ...CONFIRM })).body).toMatchObject({ issued: 0, carried: rows.length });
    const confirmed = await exportSame(ctx, next);

    // 재현 전제 — 초안과 확정의 파일 바이트가 같다
    expect(confirmed.artifact.sha256).toBe(draft.artifact.sha256);
    const recorded = ctx.ledger.tables.artifacts.filter((a) => a.cycle_id === next);
    expect(recorded).toHaveLength(1);
    expect(confirmed.artifact.id).toBe(recorded[0].id);
    expect(confirmed.artifact.edition).toBe(recorded[0].edition);
    expect(draft.artifact.edition).toBe(recorded[0].edition);
  });

  it("바이트가 다르면 판 표시는 지금 회차 상태를 따른다", async () => {
    const ctx = setup();
    const cycleId = await newCycle(ctx, "2026 정기");
    await uploadAndBind(ctx, cycleId, original());
    const draft = await exportSame(ctx, cycleId);
    expect((await ctx.api("POST", "confirm", { ...A, cycleId, ...CONFIRM })).status).toBe(200);
    const confirmed = await exportSame(ctx, cycleId);

    expect(confirmed.artifact.sha256).not.toBe(draft.artifact.sha256);
    expect(draft.artifact.edition).toBe("2026 정기 r1 초안");
    expect(confirmed.artifact.edition).toBe("2026 정기 r1 확정");
    expect(ctx.ledger.tables.artifacts.map((a) => a.edition).sort()).toEqual(["2026 정기 r1 초안", "2026 정기 r1 확정"].sort());
  });
});
