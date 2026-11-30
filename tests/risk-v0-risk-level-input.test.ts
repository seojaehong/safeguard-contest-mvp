// 행별 위험성 수준 입력 — 척도 고르기(내장·등록된 척도·새 자체 척도) → 행 입력(범위 검사·계산) → 품질 점검 → 내려받기 칸.
// 합성 자료만 쓴다(실제 사업장 자료 아님).
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { encodeWorkbook, fakeWorker, memoryLedger, sheetInfo } from "./helpers/risk-ledger-fakes";
import { KOGAS_CUSTOM } from "./helpers/risk-scale-fixtures";
import { TWO_TIER_SHEET, twoTierExtract } from "./fixtures/risk-v0/two-tier-extract";

const USER_A = "00000000-0000-4000-8000-0000000000aa";
const USER_B = "00000000-0000-4000-8000-0000000000bb";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const ORG_B = "00000000-0000-4000-8000-00000000b001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const SITE_B = "00000000-0000-4000-8000-00000000b002";
const A = { organizationId: ORG_A, siteId: SITE_A };
const B = { organizationId: ORG_B, siteId: SITE_B };
const qs = (scope: typeof A, cycleId: string) => `organizationId=${scope.organizationId}&siteId=${scope.siteId}&cycleId=${cycleId}`;

type Row = { id: string; anchorRow: number | null; scaleId: string | null; scale: Record<string, unknown>; fields: Record<string, string> };
type View = { id?: string; key: string; shape: string; builtin: boolean; name: string };

function setup() {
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
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID });
  const api = (userId: string, method: string, path: string, body: unknown = {}, query = "") =>
    handleLedgerApi(service, userId, { method, segments: path.split("/"), query: new URLSearchParams(query), body });
  return { mem, ledger, api, jobs };
}

const workbook = () =>
  encodeWorkbook({
    sheets: [sheetInfo(TWO_TIER_SHEET.name, TWO_TIER_SHEET.dims, { merges: TWO_TIER_SHEET.merges, printArea: TWO_TIER_SHEET.printArea }), sheetInfo("Sheet1", "B2:G6")],
    extracts: { [TWO_TIER_SHEET.name]: twoTierExtract(), Sheet1: { ok: true, sheet: "Sheet1", headers: ["A"], rows: [], warnings: [] } }
  });

/** 회차 만들고 표본을 올려 scaleChoice 로 바인딩 저장 */
async function boundCycle(ctx: ReturnType<typeof setup>, scaleChoice: unknown, label = "합성 회차") {
  const cycle = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: label, assessmentType: "regular" });
  const cycleId = (cycle.body.cycle as { id: string }).id;
  const up = await ctx.api(USER_A, "POST", "uploads", { ...A, cycleId, fileName: "합성.xlsx" });
  const { path, upload: signed } = up.body as { path: string; upload: { url: string } };
  ctx.mem.put(signed.url, workbook());
  const reg = await ctx.api(USER_A, "POST", "sources", { ...A, cycleId, path, fileName: "합성.xlsx" });
  const r = reg.body as unknown as { sourceFile: { id: string }; proposals: { binding: { headerRows: number[]; dataStartRow: number; dataEndRow: number; columns: { col: string; target: string }[] } }[] };
  const b = r.proposals[0].binding;
  const saved = await ctx.api(USER_A, "POST", "bindings", {
    ...A,
    sourceFileId: r.sourceFile.id,
    sheet: TWO_TIER_SHEET.name,
    headerRows: b.headerRows,
    dataStartRow: b.dataStartRow,
    dataEndRow: b.dataEndRow,
    columns: b.columns,
    sheetDecisions: [
      { name: TWO_TIER_SHEET.name, status: "adopted" },
      { name: "Sheet1", status: "excluded", reason: "척도표" }
    ],
    scaleChoice
  });
  return { cycleId, saved, columns: b.columns };
}

async function rowsOf(ctx: ReturnType<typeof setup>, cycleId: string) {
  const list = await ctx.api(USER_A, "GET", "assessments", {}, qs(A, cycleId));
  return { rows: (list.body.assessments as Row[]).sort((a, b) => (a.anchorRow ?? 1e9) - (b.anchorRow ?? 1e9)), scales: list.body.scales as View[] };
}

const ruleCount = async (ctx: ReturnType<typeof setup>, cycleId: string, rule: string) =>
  ((await ctx.api(USER_A, "GET", "quality", {}, qs(A, cycleId))).body.findings as { ruleId: string }[]).filter((f) => f.ruleId === rule).length;

describe("척도 고르기", () => {
  it("바인딩 단계에서 새 자체 척도(5×4 행렬표)를 등록하면 모든 행에 걸린다", async () => {
    const ctx = setup();
    const { cycleId, saved } = await boundCycle(ctx, { kind: "custom", scale: KOGAS_CUSTOM });
    expect(saved.status).toBe(201);
    const { rows, scales } = await rowsOf(ctx, cycleId);
    expect(scales).toHaveLength(1);
    expect(scales[0]).toMatchObject({ shape: "frequency_severity", builtin: false, name: KOGAS_CUSTOM.name });
    expect(rows.every((r) => r.scaleId === scales[0].id)).toBe(true);
  });

  it("잘못된 자체 척도(행렬표 칸 빔)는 400 이고 바인딩을 남기지 않는다", async () => {
    const ctx = setup();
    const { saved } = await boundCycle(ctx, { kind: "custom", scale: { ...KOGAS_CUSTOM, matrix: {} } });
    expect(saved.status).toBe(400);
    expect(saved.body.code).toBe("BAD_SCALE");
    expect(ctx.ledger.tables.bindings).toHaveLength(0);
  });

  it("목록 = 내장 7종 + 이 조직 등록 척도(다른 조직 것은 안 보임) + 제안값", async () => {
    const ctx = setup();
    const first = await boundCycle(ctx, { kind: "custom", scale: KOGAS_CUSTOM }, "1회차");
    // 다른 조직 B 의 자체 척도
    const cB = await ctx.api(USER_B, "POST", "cycles", { ...B, cycleLabel: "B", assessmentType: "regular" });
    await ctx.ledger.store.insertScaleRow(B, { cycle_id: (cB.body.cycle as { id: string }).id, scale_key: "custom-b", name: "B 조직 척도", method: "", formula: null, axes: [{ key: "riskLevel", label: "x", values: ["가", "나"] }], matrix: null, bands: [], grade_labels: [], acceptable_boundary: null });
    const second = await boundCycle(ctx, { kind: "none" }, "2회차");
    const options = (await ctx.api(USER_A, "GET", "scales", {}, qs(A, second.cycleId))).body as { builtins: View[]; registered: View[]; suggestedScaleId: string | null };
    expect(options.builtins.map((v) => v.key).sort()).toEqual(["checklist_v1", "chem_4x4", "direct_v1", "kosha_3x3_v1", "kras_5x4", "safeclaw_5x5", "three_level_v1"]);
    expect(options.registered.map((v) => v.name)).toEqual([KOGAS_CUSTOM.name]);
    expect(options.suggestedScaleId).toBeNull();
    const firstOptions = (await ctx.api(USER_A, "GET", "scales", {}, qs(A, first.cycleId))).body as { suggestedScaleId: string };
    expect(firstOptions.suggestedScaleId).toBe((await rowsOf(ctx, first.cycleId)).scales[0].id);
    // B 는 A 회차 척도 목록을 못 본다
    expect((await ctx.api(USER_B, "GET", "scales", {}, qs(A, first.cycleId))).status).toBe(403);
  });

  it("이미 등록된 척도를 다른 회차에서 고르면 같은 scale_key 로 그 회차에 복사(5단계 빈칸)", async () => {
    const ctx = setup();
    const first = await boundCycle(ctx, { kind: "custom", scale: KOGAS_CUSTOM }, "1회차");
    const registeredId = (await rowsOf(ctx, first.cycleId)).scales[0].id!;
    const second = await boundCycle(ctx, { kind: "registered", scaleId: registeredId }, "2회차");
    expect(second.saved.status).toBe(201);
    const { scales, rows } = await rowsOf(ctx, second.cycleId);
    expect(scales).toHaveLength(1);
    expect(scales[0].id).not.toBe(registeredId);
    expect(scales[0].key).toBe((await rowsOf(ctx, first.cycleId)).scales[0].key);
    expect(rows.every((r) => r.scaleId === scales[0].id)).toBe(true);
    // 다른 조직의 척도 id 는 없음(404)
    const foreign = await ctx.api(USER_B, "POST", "cycles", { ...B, cycleLabel: "B", assessmentType: "regular" });
    const fs = await ctx.ledger.store.insertScaleRow(B, { cycle_id: (foreign.body.cycle as { id: string }).id, scale_key: "custom-b", name: "B", method: "", formula: null, axes: [], matrix: null, bands: [], grade_labels: [], acceptable_boundary: null });
    const steal = await ctx.api(USER_A, "POST", "cycle-scale", { ...A, cycleId: second.cycleId, choice: { kind: "registered", scaleId: fs.id } });
    expect(steal.status).toBe(404);
  });

  it("회차 척도 바꾸기 — 내장 척도를 실체화해 모든 행에 걸고 원값은 그대로, 확정 뒤에는 409", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "none" });
    const before = await rowsOf(ctx, cycleId);
    const set = await ctx.api(USER_A, "POST", "cycle-scale", { ...A, cycleId, choice: { kind: "builtin", id: "three_level_v1" } });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ updated: before.rows.length, scale: { key: "three_level_v1", shape: "level", builtin: true } });
    const again = await ctx.api(USER_A, "POST", "cycle-scale", { ...A, cycleId, choice: { kind: "builtin", id: "three_level_v1" } });
    expect((again.body.scale as View).id).toBe((set.body.scale as View).id);
    const after = await rowsOf(ctx, cycleId);
    expect(after.rows.map((r) => r.scale)).toEqual(before.rows.map((r) => r.scale));
    expect((await ctx.api(USER_A, "POST", "cycle-scale", { ...A, cycleId, choice: { kind: "builtin", id: "nope" } })).status).toBe(400);
  });
});

describe("행별 입력 — 척도 모양마다", () => {
  it("행렬표: 가능성·중대성을 넣으면 서버가 Ⅰ~Ⅵ 을 계산, 범위 밖은 400(서버 검사)", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "custom", scale: KOGAS_CUSTOM });
    const { rows } = await rowsOf(ctx, cycleId);
    const ok = await ctx.api(USER_A, "PATCH", `assessments/${rows[0].id}`, { ...A, scale: { likelihood: 5, severity: 3, riskLevel: "Ⅰ", residualLikelihood: 2, residualSeverity: 2 }, fields: { owner: "합성 담당", due: "2026-12-31" } });
    expect(ok.status).toBe(200);
    expect((ok.body.assessment as Row).scale).toMatchObject({ likelihood: 5, severity: 3, riskLevel: "Ⅴ", residualLikelihood: 2, residualSeverity: 2, residualRiskLevel: "Ⅱ" });
    const bad = await ctx.api(USER_A, "PATCH", `assessments/${rows[0].id}`, { ...A, scale: { severity: 5 } });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("OUT_OF_SCALE");
    // 거부된 요청은 아무것도 바꾸지 않는다
    expect((await rowsOf(ctx, cycleId)).rows[0].scale).toMatchObject({ severity: 3, riskLevel: "Ⅴ" });
    // 사람이 더한 행도 회차 척도를 따른다
    const added = await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields: { hazard: "합성 추가" }, scale: { likelihood: 1, severity: 1 } });
    expect(added.status).toBe(201);
    const addedRow = (await rowsOf(ctx, cycleId)).rows.find((r) => r.anchorRow === null)!;
    expect(addedRow.scale.riskLevel).toBe("Ⅰ");
    expect((await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields: { hazard: "x" }, scale: { likelihood: 9 } })).status).toBe(400);
  });

  it("3단계: 상·중·하만, 가능성 칸은 거부", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "builtin", id: "three_level_v1" });
    const { rows } = await rowsOf(ctx, cycleId);
    expect((await ctx.api(USER_A, "PATCH", `assessments/${rows[1].id}`, { ...A, scale: { riskLevel: "상", residualRiskLevel: "하" } })).status).toBe(200);
    expect((await ctx.api(USER_A, "PATCH", `assessments/${rows[1].id}`, { ...A, scale: { riskLevel: "매우높음" } })).status).toBe(400);
    expect((await ctx.api(USER_A, "PATCH", `assessments/${rows[2].id}`, { ...A, scale: { likelihood: 2 } })).status).toBe(400);
  });

  it("체크리스트: 적정·보완·불량", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "builtin", id: "checklist_v1" });
    const { rows } = await rowsOf(ctx, cycleId);
    expect((await ctx.api(USER_A, "PATCH", `assessments/${rows[1].id}`, { ...A, scale: { riskLevel: "보완" } })).status).toBe(200);
    expect((await ctx.api(USER_A, "PATCH", `assessments/${rows[1].id}`, { ...A, scale: { riskLevel: "상" } })).status).toBe(400);
  });

  it("미등록 척도는 지금처럼 원값을 그대로 받는다(기존 E2E 경로)", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "none" });
    const { rows } = await rowsOf(ctx, cycleId);
    const res = await ctx.api(USER_A, "PATCH", `assessments/${rows[0].id}`, { ...A, scale: { likelihood: "3", severity: "2", riskLevel: "Ⅱ" } });
    expect(res.status).toBe(200);
    expect((res.body.assessment as Row).scale).toMatchObject({ likelihood: "3", severity: "2", riskLevel: "Ⅱ" });
  });
});

describe("품질 점검 연동", () => {
  it("위험성 공란(RQ-R01 필수)은 입력하면 풀리고, OPS 로 바꾸면 공란도 누락이 아니다", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "custom", scale: KOGAS_CUSTOM });
    const { rows } = await rowsOf(ctx, cycleId);
    const r01Before = await ruleCount(ctx, cycleId, "RQ-R01");
    expect(r01Before).toBe(rows.filter((r) => r.scale.riskLevel === null || r.scale.riskLevel === undefined).length);
    expect(r01Before).toBeGreaterThan(0);
    for (const row of rows) await ctx.api(USER_A, "PATCH", `assessments/${row.id}`, { ...A, scale: { likelihood: 2, severity: 2 } });
    expect(await ruleCount(ctx, cycleId, "RQ-R01")).toBe(0);
    expect(await ruleCount(ctx, cycleId, "RQ-C03")).toBe(0);

    const ops = await boundCycle(ctx, { kind: "builtin", id: "direct_v1" }, "OPS 회차");
    const opsRows = (await rowsOf(ctx, ops.cycleId)).rows;
    expect(await ruleCount(ctx, ops.cycleId, "RQ-R01")).toBe(0);
    expect(await ruleCount(ctx, ops.cycleId, "RQ-R07")).toBe(0);
    expect(await ruleCount(ctx, ops.cycleId, "RQ-C03")).toBe(0);
    // OPS 행에 수준 값을 넣으려 하면 거부
    expect((await ctx.api(USER_A, "PATCH", `assessments/${opsRows[0].id}`, { ...A, scale: { riskLevel: "상" } })).status).toBe(400);
  });
});

describe("내려받기 연동", () => {
  it("입력한 값이 바인딩된 열(G·H·I·K)에 서식 표기 그대로 써진다 — 바인딩 없는 개선 후 가능성·중대성은 쓰지 않는다", async () => {
    const ctx = setup();
    const { cycleId, columns } = await boundCycle(ctx, { kind: "custom", scale: KOGAS_CUSTOM });
    const target = (t: string) => columns.find((c) => c.target === t)?.col;
    expect([target("scale:likelihood"), target("scale:severity"), target("scale:riskLevel"), target("scale:residualRiskLevel")]).toEqual(["G", "H", "I", "K"]);
    expect(columns.some((c) => c.target === "scale:residualLikelihood" || c.target === "scale:residualSeverity")).toBe(false);
    const { rows } = await rowsOf(ctx, cycleId);
    const row9 = rows.find((r) => r.anchorRow === 9)!;
    const row7 = rows.find((r) => r.anchorRow === 7)!;
    await ctx.api(USER_A, "PATCH", `assessments/${row9.id}`, { ...A, scale: { likelihood: 4, severity: 4, residualLikelihood: 1, residualSeverity: 2 } });
    // 7행 I 칸은 수식(G7*H7) — 쓰지 않고 충돌로 돌린다
    await ctx.api(USER_A, "PATCH", `assessments/${row7.id}`, { ...A, scale: { likelihood: 1, severity: 1 } });
    const exported = await ctx.api(USER_A, "POST", "exports", { ...A, cycleId });
    expect(exported.status).toBe(201);
    const fill = ctx.jobs.find((j) => j.op === "xlsx.fill")!;
    const cells = (fill.args?.cells as { cell: string; value: unknown }[]).filter((c) => /^[A-P][79]$/u.test(c.cell));
    expect(Object.fromEntries(cells.filter((c) => c.cell.endsWith("9")).map((c) => [c.cell, c.value]))).toEqual({ G9: 4, H9: 4, I9: "Ⅵ", K9: "Ⅰ" });
    expect(cells.some((c) => c.cell === "I7")).toBe(false);
    expect((exported.body.plan as { conflicts: { row: number; col: string }[] }).conflicts).toContainEqual(expect.objectContaining({ row: 7, col: "I" }));
  });

  it("3단계 값은 「상」 글자로 I 열에", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "builtin", id: "three_level_v1" });
    const row9 = (await rowsOf(ctx, cycleId)).rows.find((r) => r.anchorRow === 9)!;
    await ctx.api(USER_A, "PATCH", `assessments/${row9.id}`, { ...A, scale: { riskLevel: "상" } });
    await ctx.api(USER_A, "POST", "exports", { ...A, cycleId });
    const fill = ctx.jobs.find((j) => j.op === "xlsx.fill")!;
    const cells = (fill.args?.cells as { cell: string; value: unknown }[]).filter((c) => /^[A-P]9$/u.test(c.cell));
    expect(cells).toEqual([expect.objectContaining({ cell: "I9", value: "상" })]);
  });
});

describe("핵심요인 기술법(OPS) 행 입력", () => {
  it("누가 위험한가·추가 개선 필요 여부는 원값(raw_values.ops)으로, 현재 안전조치는 원장 칸으로 — 다른 저장에도 남는다", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "builtin", id: "direct_v1" });
    const row = (await rowsOf(ctx, cycleId)).rows[0];
    const res = await ctx.api(USER_A, "PATCH", `assessments/${row.id}`, { ...A, fields: { currentControls: "합성: 방호울 설치" }, ops: { who: "합성: 지게차 운전원", needsImprovement: "yes" } });
    expect(res.status).toBe(200);
    expect(res.body.assessment).toMatchObject({ fields: { currentControls: "합성: 방호울 설치" }, ops: { who: "합성: 지게차 운전원", needsImprovement: "yes" } });
    await ctx.api(USER_A, "PATCH", `assessments/${row.id}`, { ...A, fields: { owner: "합성 담당" } });
    const again = (await ctx.api(USER_A, "GET", "assessments", {}, qs(A, cycleId))).body.assessments as (Row & { ops: unknown })[];
    expect(again.find((r) => r.id === row.id)?.ops).toEqual({ who: "합성: 지게차 운전원", needsImprovement: "yes" });
    expect((await ctx.api(USER_A, "PATCH", `assessments/${row.id}`, { ...A, ops: { needsImprovement: "maybe" } })).status).toBe(400);
    expect((await ctx.api(USER_A, "PATCH", `assessments/${row.id}`, { ...A, ops: { color: "x" } })).status).toBe(400);
  });
});

describe("B4 회차 기준과 행별 조건", () => {
  it("회차 척도의 허용 경계와 등급별 관리기준을 저장하고 다시 읽는다", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "builtin", id: "kosha_3x3_v1" });
    const { scales } = await rowsOf(ctx, cycleId);
    const boundary = { acceptableGrades: ["낮음"], conditionalGrades: ["보통"], management: [
      { grade: "보통", deadline: "작업 전", work: "점검 후 시작", approver: "현장 담당" }
    ] };
    const path = `scales/${scales[0].id}`;
    const body = { ...A, cycleId, boundary };
    expect((await ctx.api(USER_A, "PATCH", path, body)).status).toBe(200);
    expect((await rowsOf(ctx, cycleId)).scales[0]).toMatchObject({ acceptableBoundary: boundary });
    expect((await ctx.api(USER_B, "PATCH", path, body)).status).toBe(403);
    expect((await ctx.api(USER_A, "PATCH", path, { ...body, boundary: { acceptableGrades: ["없는 등급"] } })).status).toBe(400);
  });
  it("조건부 허용과 조건을 한 번에 저장하고 다른 칸을 고쳐도 보존한다", async () => {
    const ctx = setup();
    const { cycleId } = await boundCycle(ctx, { kind: "none" });
    const { rows } = await rowsOf(ctx, cycleId);
    const path = `assessments/${rows[0].id}`;
    expect((await ctx.api(USER_A, "PATCH", path, { ...A, acceptable: "conditional", fields: { acceptanceCondition: "덮개를 확인한 뒤 작업" } })).status).toBe(200);
    await ctx.api(USER_A, "PATCH", path, { ...A, fields: { owner: "설비 담당" } });
    expect((await rowsOf(ctx, cycleId)).rows[0]).toMatchObject({ acceptable: "conditional", fields: { acceptanceCondition: "덮개를 확인한 뒤 작업" } });
  });
});
