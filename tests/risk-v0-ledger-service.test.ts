import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { createFirstTimeSuggest, supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { snapshotClient } from "./acceptance/helpers/batch-snapshot";
import { memoryRiskFileStore, type MemoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, type RunOfficeJob } from "@/lib/risk-v0/ledger-service";
import { HAZARD_ID_MARKER, suggestTarget } from "@/lib/risk-v0/sheet-binding";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo } from "./helpers/risk-ledger-fakes";
import { TWO_TIER_SHEET, twoTierExtract } from "./fixtures/risk-v0/two-tier-extract";

// 합성 사용자·조직 — 실제가 아니다.
const USER_A = "00000000-0000-4000-8000-0000000000aa";
const USER_B = "00000000-0000-4000-8000-0000000000bb";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const ORG_B = "00000000-0000-4000-8000-00000000b001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const SITE_B = "00000000-0000-4000-8000-00000000b002";
const A = { organizationId: ORG_A, siteId: SITE_A };
const B = { organizationId: ORG_B, siteId: SITE_B };

function setup(worker?: (mem: MemoryRiskFileStore) => RunOfficeJob) {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger(
    [
      { id: ORG_A, name: "합성 조직 A", owner_id: USER_A },
      { id: ORG_B, name: "합성 조직 B", owner_id: USER_B }
    ],
    [
      { id: SITE_A, organization_id: ORG_A, name: "합성 사업장 A" },
      { id: SITE_B, organization_id: ORG_B, name: "합성 사업장 B" }
    ]
  );
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: worker?.(mem) ?? fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID });
  const api = (userId: string, method: string, path: string, body: unknown = {}, query = "") =>
    handleLedgerApi(service, userId, { method, segments: path.split("/"), query: new URLSearchParams(query), body });
  return { mem, ledger, service, api, jobs };
}

const original = () =>
  encodeWorkbook({
    sheets: [sheetInfo(TWO_TIER_SHEET.name, TWO_TIER_SHEET.dims, { merges: TWO_TIER_SHEET.merges, printArea: TWO_TIER_SHEET.printArea }), sheetInfo("Sheet1", "B2:G6")],
    extracts: { [TWO_TIER_SHEET.name]: twoTierExtract(), Sheet1: { ok: true, sheet: "Sheet1", headers: ["A"], rows: [], warnings: [] } }
  });

async function upload(ctx: ReturnType<typeof setup>, userId: string, scope: typeof A, cycleId: string, bytes: Uint8Array) {
  const up = await ctx.api(userId, "POST", "uploads", { ...scope, cycleId, fileName: "합성 서식.xlsx" });
  expect(up.status).toBe(200);
  const { path, upload: signed } = up.body as { path: string; upload: { url: string } };
  ctx.mem.put(signed.url, bytes);
  return ctx.api(userId, "POST", "sources", { ...scope, cycleId, path, fileName: "합성 서식.xlsx" });
}

describe("경로 A 수직 조각 — 서비스(가짜 작업자·메모리 원장)", () => {
  it("올리기 → 바인딩 저장 → 수정 → 확정 → 내려받기(ID) → 재업로드 ID 매칭 100%", async () => {
    const ctx = setup();
    const cycle = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2026 정기", assessmentType: "regular" });
    expect(cycle.status).toBe(201);
    const cycleId = (cycle.body.cycle as { id: string }).id;

    const reg = await upload(ctx, USER_A, A, cycleId, original());
    expect(reg.status).toBe(201);
    const registered = reg.body as unknown as {
      sourceFile: { id: string; sha256: string };
      sheetDecisions: { name: string; status: string }[];
      proposals: { sheet: string; binding: { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: { col: string; target: string }[] } }[];
    };
    expect(registered.sourceFile.sha256).toMatch(/^[0-9a-f]{64}$/u);
    // 평가 행이 없는 시트는 사람이 하나씩 정하지 않아도 「제외(사유)」로 제안된다(TOP5-3)
    expect(registered.sheetDecisions).toEqual([
      { name: "합성 작업", status: "adopted" },
      { name: "Sheet1", status: "excluded", reason: "평가 행이 없습니다(자동 제외 — 바꿀 수 있습니다)" }
    ]);
    const proposal = registered.proposals[0].binding;

    const saved = await ctx.api(USER_A, "POST", "bindings", {
      ...A,
      sourceFileId: registered.sourceFile.id,
      sheet: "합성 작업",
      headerRows: proposal.headerRows,
      dataStartRow: proposal.dataStartRow,
      dataEndRow: proposal.dataEndRow,
      columns: proposal.columns,
      sheetDecisions: [
        { name: "합성 작업", status: "adopted" },
        { name: "Sheet1", status: "excluded", reason: "척도표(가능성×중대성)" }
      ],
      scale: { scaleKey: "kogas-4x5", name: "합성 행렬 척도", formula: null }
    });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ saved: 4, rows: { adopted: 4, unresolved: [{ row: 10, reason: "위험요인 문장 없음" }] }, idMatch: { noId: 4, matched: 0 } });

    const list = await ctx.api(USER_A, "GET", "assessments", {}, `organizationId=${ORG_A}&siteId=${SITE_A}&cycleId=${cycleId}`);
    const rows = (list.body.assessments as { id: string; anchorRow: number }[]).sort((a, b) => a.anchorRow - b.anchorRow);
    const patched = await ctx.api(USER_A, "PATCH", `assessments/${rows[0].id}`, { ...A, scale: { severity: "4" }, fields: { owner: "합성 담당 이" } });
    expect(patched.status).toBe(200);
    const preview = await ctx.api(USER_A, "GET", "export-preview", {}, new URLSearchParams({ ...A, cycleId }).toString());
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ changes: expect.arrayContaining([{ cell: "N6", before: null, after: "합성 담당 이" }]), conflicts: [] });
    expect(ctx.ledger.tables.artifacts).toHaveLength(0);
    const added = await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields: { hazard: "사람이 더한 위험요인", taskDetail: "합성 세부작업" } });
    expect(added.status).toBe(201);

    const confirmed = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성: 참여·공유 기록은 다음 조각에서 입력" });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ issued: 5, carried: 0 });
    const afterConfirm = await ctx.api(USER_A, "PATCH", `assessments/${rows[0].id}`, { ...A, fields: { owner: "x" } });
    expect(afterConfirm.status).toBe(409);

    const exported = await ctx.api(USER_A, "POST", "exports", { ...A, cycleId });
    expect(exported.status).toBe(201);
    const exp = exported.body as unknown as { plan: { idColumn: string; counts: Record<string, number>; conflicts: unknown[] }; download: { url: string }; idsIncluded: boolean; intendedCells: string[] };
    expect(exp.idsIncluded).toBe(true);
    expect(exp.plan.idColumn).toBe("Q");
    expect(exp.plan.counts).toEqual({ updatedCells: 2, idCells: 5, newRows: 1, missingMarked: 0 });
    // 덧붙이는 13행의 칸도 의도한 변경이다(비교기가 새 행을 예상 밖 변경으로 보지 않게)
    expect(exp.intendedCells).toEqual(["Q5", "H6", "N6", "Q6", "Q7", "Q9", "Q11", "A13", "B13", "C13", "D13", "F13", "Q13"]);
    expect(ctx.ledger.tables.artifacts).toHaveLength(1);
    // ID 열은 관리용이라 숨겨서 내려보낸다(k-labor 1d26d37 hiddenColumns) — 열 문자는 계획이 고른 ID 열
    const fill = ctx.jobs.find((j) => j.op === "xlsx.fill")!;
    expect(fill.args?.hiddenColumns).toEqual([{ sheet: "합성 작업", columns: ["Q"] }]);
    expect((exported.body as { hiddenColumns: unknown }).hiddenColumns).toEqual([{ sheet: "합성 작업", columns: ["Q"] }]);

    // 다음 회차 — 내려받은 파일을 그대로 다시 올린다
    const next = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2027 정기", assessmentType: "regular", previousCycleId: cycleId });
    const nextId = (next.body.cycle as { id: string }).id;
    const downloaded = ctx.mem.get(exp.download.url);
    const reg2 = await upload(ctx, USER_A, A, nextId, downloaded);
    expect(reg2.status).toBe(201);
    const p2 = (reg2.body as unknown as typeof registered).proposals[0].binding as { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: { col: string; target: string }[]; idColumn: string };
    expect(p2.idColumn).toBe("Q");
    expect(p2.columns.find((c) => c.col === "Q")?.target).toBe("hazard_id");
    const saved2 = await ctx.api(USER_A, "POST", "bindings", {
      ...A,
      sourceFileId: (reg2.body as unknown as typeof registered).sourceFile.id,
      sheet: "합성 작업",
      headerRows: p2.headerRows,
      dataStartRow: p2.dataStartRow,
      dataEndRow: 13,
      columns: p2.columns,
      sheetDecisions: [
        { name: "합성 작업", status: "adopted" },
        { name: "Sheet1", status: "excluded", reason: "척도표" }
      ]
    });
    expect(saved2.status).toBe(201);
    expect(saved2.body).toMatchObject({ saved: 5, idMatch: { rows: expect.any(Array), withId: 5, matched: 5, unknownId: 0, noId: 0, duplicateId: 0 } });
    const issued = new Set(ctx.ledger.tables.hazards.map((h) => h.id));
    const nextRows = ctx.ledger.tables.assessments.filter((a) => a.cycle_id === nextId);
    expect(nextRows.every((r) => r.hazard_id && issued.has(r.hazard_id))).toBe(true);
    // 서버는 파일을 열지 않는다 — 모든 파일 작업이 작업자 op 로만 갔다
    expect(new Set(ctx.jobs.map((j) => j.op))).toEqual(new Set(["xlsx.inspect", "xlsx.extract", "xlsx.fill"]));
    expect(HAZARD_ID_MARKER).toBe("SAFECLAW_HAZARD_ID");
  });
});

async function localOffice() {
  const engine = await import(/* @vite-ignore */ pathToFileURL(process.env.RISK_TEST_OFFICE_MODULE!).href);
  return setup(mem => async job => {
    const bytes = job.inputUrl && mem.get(job.inputUrl);
    const options = { limits: engine.DEFAULT_LIMITS, ...job.args };
    const result = job.op === "xlsx.make" ? await engine.makeXlsxFromSpec(job.args?.spec, options)
      : job.op === "xlsx.inspect" ? await engine.inspectXlsx(bytes, options)
      : job.op === "xlsx.fill" ? await engine.fillXlsxTemplate(bytes, options)
      : await engine.extractXlsxRows(bytes, options);
    if (!result.ok) throw Error(result.message);
    const file = result.files?.[0];
    if (file && job.outputUrl) mem.put(job.outputUrl, file.bytes);
    return { ...result, meta: result.meta.engine?.commit ? result.meta : { op: job.op }, op: job.op, input: bytes && { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
      output: file && { bytes: file.size, sha256: file.sha256, contentType: file.mime } };
  });
}

// Set RISK_TEST_OFFICE_MODULE to the installed worker engine for a real binary round trip.
it.skipIf(!process.env.RISK_TEST_OFFICE_MODULE)("reopens the exported XLSX with untouched cells, merges and formulas intact", async () => {
  const ctx = await localOffice();
  const originalBook = new ExcelJS.Workbook();
  const sheet = originalBook.addWorksheet("합성 평가표");
  sheet.addRow(["정기평가"]);
  sheet.mergeCells("A1:E1");
  sheet.addRow(["작업", "유해위험요인", "현재 위험성", "담당자", "기한"]);
  sheet.addRow(["운반", "통로에서 넘어짐", { formula: "1+2", result: 3 }, "합성 담당", "2026-12-01"]);
  const notes = originalBook.addWorksheet("메모");
  notes.getCell("A1").value = "TBM 기록";
  notes.getCell("B2").value = { formula: "2*3", result: 6 };
  const created = await ctx.service.createCycle(USER_A, A, { assessmentType: "regular", cycleLabel: "합성 평가" });
  const cycleId = created.cycle.id;
  const reg = await upload(ctx, USER_A, A, cycleId, new Uint8Array(await originalBook.xlsx.writeBuffer()));
  expect(reg.status).toBe(201);
  const { proposals, sourceFile, sheetDecisions } = reg.body as unknown as Awaited<ReturnType<typeof ctx.service.registerSource>>;
  const proposal = proposals.find((item) => item.sheet === sheet.name)!;
  const saved = await ctx.service.saveBinding(USER_A, A, { ...proposal.binding, sourceFileId: sourceFile.id, sheetDecisions });
  expect(saved.saved).toBe(1);
  const ledger = await ctx.service.listAssessments(USER_A, A, cycleId);
  expect(ledger.bindings[0].rowClassification).toMatchObject({
    recordTraces: [
      { kind: "participation", sheet: "메모", text: "TBM 기록" },
      { kind: "sharing", sheet: "메모", text: "TBM 기록" }
    ]
  });
  const [row] = ledger.assessments;
  await ctx.service.updateAssessment(USER_A, A, { assessmentId: row.id, fields: { owner: "개선 담당" }, scale: { riskLevel: 4 } });
  const preview = await ctx.service.previewExport(USER_A, A, cycleId);
  expect(preview.changes).toEqual([{ cell: "D3", before: "합성 담당", after: "개선 담당" }]);
  expect(preview.conflicts).toEqual([{ row: 3, col: "C", reason: "수식 칸이라 쓰지 않음" }]);
  const exported = await ctx.service.exportWorkbook(USER_A, A, { cycleId });
  expect(exported.review).toEqual(preview);
  const result = new ExcelJS.Workbook();
  await result.xlsx.load(Uint8Array.from(ctx.mem.get(exported.download.url)).buffer);
  expect(result.worksheets.map((item) => item.name)).toEqual(originalBook.worksheets.map((item) => item.name));
  for (const before of originalBook.worksheets) {
    const after = result.getWorksheet(before.name)!;
    expect(after.model.merges).toEqual(before.model.merges);
    before.eachRow((r) => r.eachCell((cell) => {
      const expected = before.name === sheet.name && cell.address === "D3" ? "개선 담당" : cell.value;
      const actual = after.getCell(cell.address);
      if (cell.formula) expect(actual.formula).toBe(cell.formula);
      else expect(actual.value).toEqual(expected);
    }));
  }
}, 30000);

describe("교차 조직 — 403/404", () => {
  async function ownCycle(ctx: ReturnType<typeof setup>, userId: string, scope: typeof A) {
    const res = await ctx.api(userId, "POST", "cycles", { ...scope, cycleLabel: "정기", assessmentType: "regular" });
    return (res.body.cycle as { id: string }).id;
  }

  it("남의 조직 → 403 NOT_ORG_OWNER", async () => {
    const ctx = setup();
    const res = await ctx.api(USER_B, "GET", "cycles", {}, `organizationId=${ORG_A}&siteId=${SITE_A}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("NOT_ORG_OWNER");
    const write = await ctx.api(USER_B, "POST", "cycles", { ...A, cycleLabel: "x", assessmentType: "regular" });
    expect(write.status).toBe(403);
  });

  it("내 조직 + 남의 사업장 → 403 SITE_OTHER_ORG", async () => {
    const ctx = setup();
    const res = await ctx.api(USER_A, "POST", "cycles", { organizationId: ORG_A, siteId: SITE_B, cycleLabel: "x", assessmentType: "regular" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("SITE_OTHER_ORG");
  });

  it("내 범위 + 남의 회차·평가·파일 id → 404(존재도 알려주지 않는다)", async () => {
    const ctx = setup();
    const cycleB = await ownCycle(ctx, USER_B, B);
    await upload(ctx, USER_B, B, cycleB, original());
    const sourceB = ctx.ledger.tables.sources[0];
    await ownCycle(ctx, USER_A, A);
    for (const [method, path, body, query] of [
      ["GET", "assessments", {}, `organizationId=${ORG_A}&siteId=${SITE_A}&cycleId=${cycleB}`],
      ["POST", "uploads", { ...A, cycleId: cycleB, fileName: "a.xlsx" }, ""],
      ["POST", "confirm", { ...A, cycleId: cycleB, measuresCompletedOn: "2026-11-23", confirmedByName: "x" }, ""],
      ["POST", "exports", { ...A, cycleId: cycleB }, ""],
      ["POST", "bindings", { ...A, sourceFileId: sourceB.id, sheet: "합성 작업", headerRows: [4, 5], dataStartRow: 6, dataEndRow: 12, columns: [], sheetDecisions: [] }, ""]
    ] as const) {
      const res = await ctx.api(USER_A, method, path, body, query);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });

  it("남의 저장 경로를 접수시키면 403 PATH_OUT_OF_SCOPE", async () => {
    const ctx = setup();
    const cycleB = await ownCycle(ctx, USER_B, B);
    const up = await ctx.api(USER_B, "POST", "uploads", { ...B, cycleId: cycleB, fileName: "b.xlsx" });
    const cycleA = await ownCycle(ctx, USER_A, A);
    const res = await ctx.api(USER_A, "POST", "sources", { ...A, cycleId: cycleA, path: up.body.path, fileName: "b.xlsx" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PATH_OUT_OF_SCOPE");
  });

  it("남의 사업장 위험요인 ID 가 실린 파일은 매칭되지 않는다(모르는 ID → 사람 연결)", async () => {
    const ctx = setup();
    const foreign = (await ctx.ledger.store.issueHazards(B, randomUUID(), 1))[0];
    const extract = twoTierExtract();
    for (const row of extract.rows) {
      if (row.rowNumber === 5) row.cells.Q = { cell: "Q5", raw: HAZARD_ID_MARKER };
      if (row.rowNumber === 6) row.cells.Q = { cell: "Q6", raw: foreign };
    }
    extract.headers.push("Q");
    const bytes = encodeWorkbook({ sheets: [sheetInfo(TWO_TIER_SHEET.name, "A1:Q12")], extracts: { [TWO_TIER_SHEET.name]: extract } });
    const cycleA = await ownCycle(ctx, USER_A, A);
    const reg = await upload(ctx, USER_A, A, cycleA, bytes);
    const p = (reg.body as unknown as { proposals: { binding: { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: unknown[] } }[]; sourceFile: { id: string } });
    const saved = await ctx.api(USER_A, "POST", "bindings", {
      ...A,
      sourceFileId: p.sourceFile.id,
      sheet: "합성 작업",
      ...p.proposals[0].binding,
      sheetDecisions: [{ name: "합성 작업", status: "adopted" }]
    });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ idMatch: { matched: 0, unknownId: 1, noId: 3 } });
    expect(ctx.ledger.tables.assessments.every((a) => a.hazard_id === null)).toBe(true);
  });

  it("같은 회차에 같은 파일을 두 번 접수하면 같은 범위의 원본만 재사용", async () => {
    const ctx = setup();
    const cycleA = await ownCycle(ctx, USER_A, A);
    expect((await upload(ctx, USER_A, A, cycleA, original())).status).toBe(201);
    expect((await upload(ctx, USER_A, A, cycleA, original())).status).toBe(201);
    const cycleB = await ownCycle(ctx, USER_B, B);
    expect((await upload(ctx, USER_B, B, cycleB, original())).status).toBe(201);
    expect(ctx.ledger.tables.sources.map(s => s.cycle_id)).toEqual([cycleA, cycleB]);
  });

  it(".xlsx 가 아니면 415", async () => {
    const ctx = setup();
    const cycleA = await ownCycle(ctx, USER_A, A);
    const res = await ctx.api(USER_A, "POST", "uploads", { ...A, cycleId: cycleA, fileName: "old.xls" });
    expect(res.status).toBe(415);
  });
});

describe("이월 + 재업로드 병합", () => {
  it("이월한 회차에 내려받은 파일을 올리면 새 행을 만들지 않고 이월 행에 앵커·파일 값을 붙인다", async () => {
    const ctx = setup();
    const c1 = ((await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2026 정기", assessmentType: "regular" })).body.cycle as { id: string }).id;
    const reg = await upload(ctx, USER_A, A, c1, original());
    const r = reg.body as unknown as { sourceFile: { id: string }; proposals: { binding: { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: { col: string; target: string }[] } }[] };
    const decisions = [
      { name: "합성 작업", status: "adopted" },
      { name: "Sheet1", status: "excluded", reason: "척도표" }
    ];
    expect((await ctx.api(USER_A, "POST", "bindings", { ...A, sourceFileId: r.sourceFile.id, sheet: "합성 작업", ...r.proposals[0].binding, sheetDecisions: decisions })).status).toBe(201);
    expect((await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId: c1, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성 사유" })).status).toBe(200);
    const exp = (await ctx.api(USER_A, "POST", "exports", { ...A, cycleId: c1 })).body as unknown as { download: { url: string } };

    const c2 = ((await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2027 수시", assessmentType: "ad_hoc", previousCycleId: c1 })).body.cycle as { id: string }).id;
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2 })).body).toMatchObject({ carried: 4 });
    const carriedIds = new Set(ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c2).map((a) => a.id));

    const reg2 = await upload(ctx, USER_A, A, c2, ctx.mem.get(exp.download.url));
    const r2 = reg2.body as unknown as typeof r;
    const saved = await ctx.api(USER_A, "POST", "bindings", { ...A, sourceFileId: r2.sourceFile.id, sheet: "합성 작업", ...r2.proposals[0].binding, sheetDecisions: decisions });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ saved: 4, mergedIntoCarried: 4, idMatch: { matched: 4 } });
    const rows = ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c2);
    expect(rows).toHaveLength(4);
    expect(rows.every((a) => carriedIds.has(a.id) && a.anchor_row !== null && a.source_file_id === r2.sourceFile.id && a.carried_from_assessment_id)).toBe(true);
  });

  // 전 회차에서 사람이 「허용 가능」으로 정해 확정 → 이월 → 내려받은 파일을 다시 올린다.
  // 허용 열이 없는 옛 서식이면 종전 값을 지키고, 허용 열이 묶였는데 이번 칸이 비었거나 못 읽으면 종전 값을 쓰지 않고 unknown(확인 대상)
  async function carriedThenReupload(acceptableCol: string | null, firstAcceptableCol: string | null = null) {
    const ctx = setup();
    const c1 = ((await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2026 정기", assessmentType: "regular" })).body.cycle as { id: string }).id;
    const reg = await upload(ctx, USER_A, A, c1, original());
    const r = reg.body as unknown as { sourceFile: { id: string }; proposals: { binding: { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: { col: string; target: string }[] } }[] };
    const decisions = [
      { name: "합성 작업", status: "adopted" },
      { name: "Sheet1", status: "excluded", reason: "척도표" }
    ];
    const firstColumns = firstAcceptableCol ? r.proposals[0].binding.columns.map((c) => (c.col === firstAcceptableCol ? { ...c, target: "acceptable" } : c)) : r.proposals[0].binding.columns;
    expect((await ctx.api(USER_A, "POST", "bindings", { ...A, sourceFileId: r.sourceFile.id, sheet: "합성 작업", ...r.proposals[0].binding, columns: firstColumns, sheetDecisions: decisions })).status).toBe(201);
    for (const row of ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c1)) {
      expect((await ctx.api(USER_A, "PATCH", `assessments/${row.id}`, { ...A, acceptable: "acceptable" })).status).toBe(200);
    }
    expect((await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId: c1, measuresCompletedOn: "2026-11-23", confirmedByName: "합성 확정자", overrideReason: "합성 사유" })).status).toBe(200);
    const exp = (await ctx.api(USER_A, "POST", "exports", { ...A, cycleId: c1 })).body as unknown as { download: { url: string } };
    const c2 = ((await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2027 수시", assessmentType: "ad_hoc", previousCycleId: c1 })).body.cycle as { id: string }).id;
    expect((await ctx.api(USER_A, "POST", "carryover", { ...A, cycleId: c2 })).body).toMatchObject({ carried: 4 });
    expect(ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c2).every((a) => a.acceptable === "acceptable")).toBe(true);

    const r2 = (await upload(ctx, USER_A, A, c2, ctx.mem.get(exp.download.url))).body as unknown as typeof r;
    const binding = r2.proposals[0].binding;
    const columns = acceptableCol ? binding.columns.map((c) => (c.col === acceptableCol ? { ...c, target: "acceptable" } : c)) : binding.columns;
    const saved = await ctx.api(USER_A, "POST", "bindings", { ...A, sourceFileId: r2.sourceFile.id, sheet: "합성 작업", ...binding, columns, sheetDecisions: decisions });
    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({ mergedIntoCarried: 4 });
    return ctx.ledger.tables.assessments.filter((a) => a.cycle_id === c2).map((a) => a.acceptable);
  }

  it("허용 열 자체가 없는 옛 서식 — 이월 행의 종전 허용 여부를 그대로 둔다", async () => {
    expect(await carriedThenReupload(null)).toEqual(Array(4).fill("acceptable"));
  });

  it("허용 열이 묶였는데 이번 칸이 비었으면 종전 값을 쓰지 않고 unknown(검수 astra 7)", async () => {
    // M(완료일) 열은 자료 행이 모두 빈 칸 — 허용 여부 열로 묶는다
    expect(await carriedThenReupload("M")).toEqual(Array(4).fill("unknown"));
  });

  it("허용 여부를 되쓴 내려받은 파일을 다시 올리면 사람이 정한 값이 그대로다(검수 fable 4)", async () => {
    // 1회차부터 M 열을 허용 여부로 묶고 사람이 「허용 가능」으로 정한다 → 내려받은 파일 M 칸에 「허용」이 적힌다
    expect(await carriedThenReupload("M", "M")).toEqual(Array(4).fill("acceptable"));
  });
});

describe("공종 분류와 비정형 작업", () => {
  it("공종·작업 구분은 새 칸으로, 「세부작업」 한 칸은 종전대로 작업(task)으로 읽는다(실서식 대부분이 이 한 칸뿐)", () => {
    expect(["공종", "단위작업", "세부작업", "작업 구분"].map(suggestTarget))
      .toEqual(["field:process", "field:task", "field:task", "field:taskType"]);
  });

  it("기존 행의 빈 분류와 비정형 행 누락을 알리고 저장·재조회한 값으로 다시 점검한다", async () => {
    const { service, ledger } = setup();
    const { cycle } = await service.createCycle(USER_A, A, { cycleLabel: "합성 회차", assessmentType: "regular" });
    const saved = await service.addAssessment(USER_A, A, { cycleId: cycle.id, fields: { hazard: "합성 위험" } });
    const { assessmentId } = saved;
    const listed = await service.listAssessments(USER_A, A, cycle.id);
    expect(saved).toMatchObject({ assessment: listed.assessments.find(row => row.id === assessmentId) });
    const findings = async () => (await service.quality(USER_A, A, cycle.id)).findings;
    expect(await findings()).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "RQ-R15", field: "process", target: expect.objectContaining({ assessmentId }) }),
      expect.objectContaining({ ruleId: "RQ-C04", level: "warning" })
    ]));
    const fields = { process: "운반", task: "반송", taskDetail: "고장 난 운반대 회수", taskType: "일상 작업" };
    await service.updateAssessment(USER_A, A, { assessmentId, fields });
    expect(await findings()).not.toContainEqual(expect.objectContaining({ ruleId: "RQ-R15" }));
    expect(await findings()).toContainEqual(expect.objectContaining({ ruleId: "RQ-C04" }));
    await service.updateAssessment(USER_A, A, { assessmentId, fields: { taskType: "비정형 작업" } });
    const rows = await service.listAssessments(USER_A, A, cycle.id);
    expect(rows.assessments[0].fields).toMatchObject({ ...fields, taskType: "비정형 작업" });
    expect(ledger.tables.assessments[0].raw_values).toMatchObject({ extra: { taskDetail: fields.taskDetail, taskType: "비정형 작업" } });
    expect(await findings()).not.toContainEqual(expect.objectContaining({ ruleId: "RQ-C04" }));
  });
});

async function draftRows(ctx: ReturnType<typeof setup>, count = 1) {
  const { cycle } = await ctx.service.createCycle(USER_A, A, { cycleLabel: "테스트", assessmentType: "initial" });
  for (let i = 0; i < count; i++) await ctx.service.addAssessment(USER_A, A, { cycleId: cycle.id, fields: { hazard: "위험 " + i } });
  return { cycleId: cycle.id, assessmentId: ctx.ledger.tables.assessments[0].id };
}

it("05 preserves concurrent owner and due edits on one row", async () => {
  const ctx = setup();
  const { assessmentId } = await draftRows(ctx);
  const read = ctx.ledger.store.getAssessment;
  ctx.ledger.store.getAssessment = async (...args) => structuredClone(await read(...args));
  await Promise.all([{ owner: "담당 갑" }, { due: "2026-12-23" }].map(fields =>
    ctx.service.updateAssessment(USER_A, A, { assessmentId, fields })));
  const result = await ctx.service.updateAssessment(USER_A, A, { assessmentId, acceptable: "acceptable" });
  expect(result.assessment.fields).toMatchObject({ owner: "담당 갑", due: "2026-12-23" });
});

it("05 returns 409 after three stale updates", async () => {
  const ctx = setup();
  const { assessmentId } = await draftRows(ctx);
  let attempts = 0;
  const read = ctx.ledger.store.getAssessment;
  ctx.ledger.store.getAssessment = async (...args) => {
    attempts++;
    return { ...(await read(...args))!, updated_at: "2001-01-01T00:00:00.000Z" };
  };
  const response = await ctx.api(USER_A, "PATCH", "assessments/" + assessmentId, { ...A, fields: { owner: "갑" } });
  expect(response.status).toBe(409);
  expect(attempts).toBe(3);
});

it("C5 assigns 20 IDs in parallel and never confirms a failed batch", async () => {
  const ctx = setup();
  const { cycleId } = await draftRows(ctx, 41);
  const update = ctx.ledger.store.updateAssessment;
  let active = 0, peak = 0, calls = 0;
  ctx.ledger.store.updateAssessment = async (...args) => {
    peak = Math.max(peak, ++active);
    const n = ++calls;
    await Promise.resolve();
    active--;
    if (n === 21) throw new Error("write failed");
    return update(...args);
  };
  const confirm = () => ctx.service.confirmCycle(USER_A, A, { cycleId, measuresCompletedOn: "2026-12-21", confirmedByName: "갑", overrideReason: "테스트 확인" });
  await expect(confirm()).rejects.toThrow("write failed");
  expect(ctx.ledger.tables.cycles[0].status).toBe("draft");
  expect(peak).toBe(20);
  expect(calls).toBe(40);
  await confirm();
  expect(ctx.ledger.tables.assessments.filter(row => row.hazard_id)).toHaveLength(41);
  expect(ctx.ledger.tables.cycles[0].status).toBe("confirmed");
});

it("N1 reuses an unbound source after uploading the same workbook again", async () => {
  const ctx = setup();
  const { cycle } = await ctx.service.createCycle(USER_A, A, { cycleLabel: "초안", assessmentType: "initial" });
  const first = await upload(ctx, USER_A, A, cycle.id, original());
  const retry = await upload(ctx, USER_A, A, cycle.id, original());
  expect(retry.status).toBe(201);
  expect(retry.body.sourceFile).toEqual(first.body.sourceFile);
  expect(retry.body.proposals).toEqual(first.body.proposals);
  expect(ctx.ledger.tables.sources).toHaveLength(1);
});

it.each(["original", "standard", "meeting", "tbm", "education"] as const)("C1 signs the winning %s artifact on concurrent and repeat downloads", async kind => {
  const ctx = setup();
  const { service } = ctx;
  const { cycle } = await service.createCycle(USER_A, A, { cycleLabel: "원본", assessmentType: "initial" });
  const cycleId = cycle.id;
  const result = await upload(ctx, USER_A, A, cycleId, original());
  const { proposals, sourceFile, sheetDecisions } = result.body as unknown as Awaited<ReturnType<typeof service.registerSource>>;
  await service.saveBinding(USER_A, A, { ...proposals[0].binding, sheet: proposals[0].sheet, sourceFileId: sourceFile.id, sheetDecisions });
  await service.confirmCycle(USER_A, A, { cycleId, measuresCompletedOn: "2026-12-21", confirmedByName: "갑", overrideReason: "테스트 확인" });
  const download = () => ({
    original: () => service.exportWorkbook(USER_A, A, { cycleId }),
    standard: () => service.exportStandardWorkbook(USER_A, A, { cycleId }),
    meeting: () => service.exportMeeting(USER_A, A, { cycleId, kind: "final" }),
    tbm: () => service.exportTbm(USER_A, A, { cycleId, workDate: "2026-12-21" }),
    education: () => service.exportEducation(USER_A, A, { cycleId, educationDate: "2026-12-21", course: "hire" })
  })[kind]();
  const results = await Promise.all([download(), download(), download()]);
  results.push(await download());
  expect(ctx.ledger.tables.artifacts).toHaveLength(1);
  for (const out of results) {
    expect(out.artifact.id).toBe(ctx.ledger.tables.artifacts[0].id);
    expect(decodeURIComponent(out.download.url)).toContain(ctx.ledger.tables.artifacts[0].storage_path);
  }
});

it.each(["09", "10"])("%s preserves confirmed values in the standard workbook", async check => {
  const ctx = setup();
  const { cycleId, assessmentId } = await draftRows(ctx, 2);
  await ctx.service.updateCycle(USER_A, A, { cycleId, conductedFrom: "2026-12-02", conductedTo: "2026-12-11", personInCharge: "평가담당갑" });
  await ctx.service.updateAssessment(USER_A, A, { assessmentId, acceptable: "conditional", fields: { acceptanceCondition: "정지핀 고정 확인 후" } });
  await ctx.service.addDecision(USER_A, A, { cycleId, assessmentId, meetingKind: "final", meetingOn: "2026-12-12", status: "modified", confirmedByName: "확인자을", basis: "현장검토근거", decision: "교체 결정" });
  await ctx.service.confirmCycle(USER_A, A, { cycleId, measuresCompletedOn: "2026-12-21", confirmedByName: "갑", overrideReason: "테스트 확인" });
  const { download } = await ctx.service.exportStandardWorkbook(USER_A, A, { cycleId });
  const { spec } = JSON.parse(new TextDecoder().decode(ctx.mem.get(download.url)));
  if (check === "09") {
    expect(spec.sheets[3].rows[0]).toMatchObject({ acceptable: "조건부 허용", acceptanceCondition: "정지핀 고정 확인 후" });
    expect(spec.sheets[3].columns).toContainEqual(expect.objectContaining({ key: "acceptanceCondition" }));
    expect(JSON.stringify(spec.sheets[3].rows[1])).not.toContain("정지핀");
  } else {
    for (const value of ["2026-12-02", "2026-12-11", "평가담당갑"]) expect(JSON.stringify(spec.sheets[0].info)).toContain(value);
    for (const value of ["확인자을", "현장검토근거", "교체 결정", "2026-12-12", "수정"]) expect(JSON.stringify(spec.sheets[7].rows)).toContain(value);
    expect(spec.sheets[7].notes).toBeUndefined();
    expect(String(spec.sheets[7].rows[0].relatedNumbers)).toBe("1");
  }
});

it.each(["ad_hoc", "continuous"])("uses the download day for %s without reports", async assessmentType => {
  const ctx = setup();
  try {
    vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
    const creation = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "겨울 평가", assessmentType });
    const cycleId = (creation.body.cycle as { id: string }).id;
    expect((await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields: { hazard: "낙하" } })).status).toBe(201);
    vi.setSystemTime(new Date("2026-12-22T16:00:00Z"));
    const { download } = await ctx.service.exportStandardWorkbook(USER_A, A, { cycleId });
    const book = JSON.parse(new TextDecoder().decode(ctx.mem.get(download.url)));
    expect(JSON.stringify(book.spec.sheets[0])).toContain("2026-12-23");
  } finally {
    vi.useRealTimers();
  }
});

describe.skipIf(!process.env.RISK_TEST_OFFICE_MODULE)("standard cover round trip", () => {
  it("stores the building name on the cycle and the exported cover", async () => {
    const { service, mem } = await localOffice();
    const suggest = createFirstTimeSuggest(supabaseHazardSuggestionReader(snapshotClient().client), { excludeNoncommercial: true });
    const cycle = await service.createFirstTimeCycle(USER_A, A, {
      answers: { business: "C00000", typeId: "building", jobs: [], presence: {} }, suggest
    });
    expect(cycle.rowCount).toBe(32);
    expect(cycle.cycleLabel).toContain("건축공사");
    const exported = await service.exportStandardWorkbook(USER_A, A, { cycleId: cycle.cycleId });
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Uint8Array.from(mem.get(exported.download.url)).buffer);
    expect(book.worksheets[0].getColumn(2).values).toContain(cycle.cycleLabel);
    for (const sheet of book.worksheets) expect(JSON.stringify(sheet.getSheetValues())).not.toMatch(/C00012|조적·미장·견출/);
  }, 30000);
  it.each(["unchanged", "edited", "legacy", "foreign", "invalid", "filled"])("%s", async scenario => {
    const ctx = await localOffice();
    const { service, mem } = ctx;
    const source = await service.createFirstTimeCycle(USER_A, A, {
      answers: { business: "91002", typeId: "cafe", jobs: [], presence: {} }, suggest: async () => [],
      defaults: { personInCharge: "김사장", owner: "김사장", conductedFrom: "2026-12-24", due: "2027-01-07" }
    });
    const exported = await service.exportStandardWorkbook(USER_A, A, { cycleId: source.cycleId });
    const bytes = mem.get(exported.download.url);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Uint8Array.from(bytes).buffer);
    const cover = book.worksheets[0];
    const value = (label: string) => cover.getRows(1, cover.rowCount)!.find(row => row.getCell(1).text === label)!.getCell(2);
    expect(value("평가 종류").text).toBe("최초");
    if (scenario === "edited" || scenario === "filled") {
      value("평가 종류").value = "수시";
      value("평가 담당자").value = "박실장";
      value("실시 기간").value = "2026-11-22 ~ 2026-11-24";
    }
    if (scenario === "legacy") cover.spliceRows(Number(value("평가 종류").row), 1);
    if (scenario === "invalid") value("실시 기간").value = "2026-02-30 ~ 미정";
    if (scenario === "foreign") {
      cover.name = "다른 표지";
      const other = book.addWorksheet("추가 평가표");
      other.addRows([["공정", "위험요인", "감소대책"], ["배송", "상자 이동 중 넘어짐", "통로 정리"]]);
    }
    const { cycle } = await service.createCycle(USER_A, A, { cycleLabel: "가져오기", assessmentType: "regular" });
    const cycleId = cycle.id;
    if (scenario === "filled") await service.updateCycle(USER_A, A, { cycleId, assessmentType: "continuous", conductedFrom: "2026-10-05", personInCharge: "이대표" });
    const reg = await upload(ctx, USER_A, A, cycleId, scenario === "unchanged" ? bytes : new Uint8Array(await book.xlsx.writeBuffer()));
    expect(reg.status).toBe(201);
    const { proposals, sourceFile, sheetDecisions } = reg.body as unknown as Awaited<ReturnType<typeof service.registerSource>>;
    if (scenario === "foreign") {
      expect(sheetDecisions.find(d => d.name === "추가 평가표")?.status).toBe("unknown");
      return;
    }
    expect(sheetDecisions.filter(d => d.status === "excluded" && d.reason?.trim())).toHaveLength(7);
    const proposal = proposals.find(p => p.sheet === "3 위험성평가표")!;
    expect(proposal.sourceAssessmentType).toBe(scenario === "legacy" ? null : ["edited", "filled"].includes(scenario) ? "ad_hoc" : "initial");
    const saved = await service.saveBinding(USER_A, A, { ...proposal.binding, sourceFileId: sourceFile.id, sheetDecisions, useCoverType: scenario !== "filled" });
    expect(saved.saved).toBe(source.rowCount);
    const content = async (id: string) => (await service.listAssessments(USER_A, A, id)).assessments
      .map(({ fields }) => [fields.process, fields.hazard, fields.controlMeasure, fields.owner, fields.due]).sort();
    expect(await content(cycleId)).toEqual(await content(source.cycleId));
    const target = await ctx.ledger.store.getCycle(A, cycleId);
    expect(target?.assessment_type).toBe(({ legacy: "regular", edited: "ad_hoc", filled: "continuous" } as Record<string, string>)[scenario] ?? "initial");
    expect(target?.person_in_charge).toBe(scenario === "filled" ? "이대표" : scenario === "edited" ? "박실장" : "김사장");
    expect(target?.conducted_from ?? null).toBe(scenario === "invalid" ? null : scenario === "filled" ? "2026-10-05" : scenario === "edited" ? "2026-11-22" : "2026-12-24");
    expect(target?.conducted_to ?? null).toBe(["edited", "filled"].includes(scenario) ? "2026-11-24" : null);
  }, 30000);
});
