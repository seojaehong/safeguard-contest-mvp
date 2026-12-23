import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { LedgerStoreError, supabaseLedgerStore } from "@/lib/risk-v0/ledger-store";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo } from "./helpers/risk-ledger-fakes";
import { TWO_TIER_SHEET, twoTierExtract } from "./fixtures/risk-v0/two-tier-extract";

// 합성 사용자·조직 — 실제가 아니다.
const USER = "00000000-0000-4000-8000-0000000000aa";
const ORG = "00000000-0000-4000-8000-00000000a001";
const SITE = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG, siteId: SITE };
const CONFIRM = { measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성: 참여·공유 기록은 이 시험 범위 밖" };

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG, name: "합성 조직", owner_id: USER }], [{ id: SITE, organization_id: ORG, name: "합성 사업장" }]);
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem), scopeReader: ledger.reader, newId: randomUUID });
  const api = (method: string, path: string, body: unknown = {}, query = "") =>
    handleLedgerApi(service, USER, { method, segments: path.split("/"), query: new URLSearchParams(query), body });
  return { mem, ledger, api };
}
type Ctx = ReturnType<typeof setup>;

/** 회차를 만들고 합성 서식(평가 행 4개)을 올려 연결한 뒤, 손으로 extra 행을 더한다 */
async function draftCycle(ctx: Ctx, extra = 0) {
  const made = await ctx.api("POST", "cycles", { ...A, cycleLabel: "2026 정기", assessmentType: "regular" });
  const cycleId = (made.body.cycle as { id: string }).id;
  const up = await ctx.api("POST", "uploads", { ...A, cycleId, fileName: "합성 서식.xlsx" });
  const { path, upload } = up.body as { path: string; upload: { url: string } };
  ctx.mem.put(upload.url, encodeWorkbook({
    sheets: [sheetInfo(TWO_TIER_SHEET.name, TWO_TIER_SHEET.dims, { merges: TWO_TIER_SHEET.merges, printArea: TWO_TIER_SHEET.printArea })],
    extracts: { [TWO_TIER_SHEET.name]: twoTierExtract() }
  }));
  const reg = await ctx.api("POST", "sources", { ...A, cycleId, path, fileName: "합성 서식.xlsx" });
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
  for (let i = 0; i < extra; i++) {
    expect((await ctx.api("POST", "assessments", { ...A, cycleId, fields: { hazard: `손으로 더한 합성 위험 ${i + 1}` } })).status).toBe(201);
  }
  return cycleId;
}

/** 위험요인 ID 를 붙이는 수정 중 nth 번째(1부터)만 한 번 실패시킨다 */
function failHazardPatch(ctx: Ctx, nth: number) {
  const update = ctx.ledger.store.updateAssessment.bind(ctx.ledger.store);
  let seen = 0;
  vi.spyOn(ctx.ledger.store, "updateAssessment").mockImplementation(async (scope, id, patch, expectedAt) => {
    if (patch.hazard_id && ++seen === nth) throw new LedgerStoreError("57014", "합성: 문 실행 시간 초과");
    return update(scope, id, patch, expectedAt);
  });
}

const rowsOf = (ctx: Ctx, cycleId: string) => ctx.ledger.tables.assessments.filter((a) => a.cycle_id === cycleId);

describe("확정이 중간에 끊긴 뒤 다시 확정", () => {
  it("끊긴 시도가 발급해 둔 위험요인 ID 를 다시 쓰고, 어느 행에도 안 붙은 ID 를 남기지 않는다", async () => {
    const ctx = setup();
    const cycleId = await draftCycle(ctx, 21);
    const rows = rowsOf(ctx, cycleId);
    expect(rows).toHaveLength(25);
    failHazardPatch(ctx, 22);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const broken = await ctx.api("POST", "confirm", { ...A, cycleId, ...CONFIRM });
    expect(broken.status).not.toBe(200);
    // 재현 전제 — 전량 발급됐고 한 행만 ID 가 없다. 회차는 아직 초안이다
    expect(ctx.ledger.tables.hazards).toHaveLength(25);
    expect(rowsOf(ctx, cycleId).filter((row) => row.hazard_id === null)).toHaveLength(1);
    expect(ctx.ledger.tables.cycles.find((c) => c.id === cycleId)?.status).toBe("draft");

    const again = await ctx.api("POST", "confirm", { ...A, cycleId, ...CONFIRM });
    expect(again.status).toBe(200);
    // 이 회차에서 새로 붙인 ID 는 25개, 전 회차에서 온 ID 는 없다
    expect(again.body).toMatchObject({ issued: 25, carried: 0 });
    const attached = rowsOf(ctx, cycleId).map((row) => row.hazard_id);
    expect(new Set(attached).size).toBe(25);
    expect(ctx.ledger.tables.hazards.map((h) => h.id).sort()).toEqual([...attached].sort());
  });

  it("다른 회차 행이 이미 쓰는 ID 는 다시 쓰지 않는다", async () => {
    const ctx = setup();
    const cycleId = await draftCycle(ctx);
    failHazardPatch(ctx, 2);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await ctx.api("POST", "confirm", { ...A, cycleId, ...CONFIRM })).status).not.toBe(200);

    const attached = new Set(rowsOf(ctx, cycleId).map((row) => row.hazard_id));
    const spare = ctx.ledger.tables.hazards.find((h) => !attached.has(h.id))!.id;
    // 합성: 그 사이 같은 사업장의 다른 회차 행이 이 ID 를 쓰게 됐다
    ctx.ledger.tables.assessments.push({ ...rowsOf(ctx, cycleId)[0], id: randomUUID(), cycle_id: randomUUID(), hazard_id: spare });

    const again = await ctx.api("POST", "confirm", { ...A, cycleId, ...CONFIRM });
    expect(again.status).toBe(200);
    const final = rowsOf(ctx, cycleId).map((row) => row.hazard_id);
    expect(final).not.toContain(spare);
    expect(new Set(final).size).toBe(4);
  });

  it("끊긴 적 없는 확정의 집계는 그대로다", async () => {
    const ctx = setup();
    const cycleId = await draftCycle(ctx, 1);
    const done = await ctx.api("POST", "confirm", { ...A, cycleId, ...CONFIRM });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ issued: 5, carried: 0 });
    expect(ctx.ledger.tables.hazards).toHaveLength(5);
  });
});

describe("저장 계층 — 이 회차에서 발급한 위험요인 ID", () => {
  it("범위·회차로 걸러 읽고, 평가 행이 쓰는지 100개씩 나눠 확인한다", async () => {
    const calls: URL[] = [];
    const issued = Array.from({ length: 150 }, (_, i) => `h${String(i).padStart(3, "0")}`);
    const client = createClient("http://localhost", "synthetic", {
      auth: { persistSession: false },
      global: { fetch: async (input) => {
        const url = new URL(String(input));
        calls.push(url);
        if (url.pathname.endsWith("/ra_hazards")) return Response.json(issued.map((id) => ({ id })));
        const asked = url.searchParams.get("hazard_id")!.slice(4, -1).split(",");
        // 짝수 번호만 평가 행이 쓰고 있다
        return Response.json(asked.filter((id) => Number(id.slice(1)) % 2 === 0).map((hazard_id) => ({ hazard_id })));
      } }
    });

    const found = await supabaseLedgerStore(client).hazardsIssuedIn({ organizationId: "org", siteId: "site" }, "c");

    expect(found).toHaveLength(150);
    expect(found.filter((h) => h.assigned).map((h) => h.id)).toEqual(issued.filter((_, i) => i % 2 === 0));
    const hazardCalls = calls.filter((url) => url.pathname.endsWith("/ra_hazards"));
    const assessmentCalls = calls.filter((url) => url.pathname.endsWith("/ra_assessments"));
    expect(hazardCalls).toHaveLength(1);
    expect(hazardCalls[0].searchParams.get("issued_in_cycle_id")).toBe("eq.c");
    expect(assessmentCalls).toHaveLength(2);
    for (const url of calls) {
      expect(url.searchParams.get("organization_id")).toBe("eq.org");
      expect(url.searchParams.get("site_id")).toBe("eq.site");
    }
  });
});
