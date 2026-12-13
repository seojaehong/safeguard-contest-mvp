import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { HazardSuggestion, HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { LedgerStoreError, supabaseLedgerStore, type AssessmentRow } from "@/lib/risk-v0/ledger-store";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

const user = randomUUID();
const scope = { organizationId: randomUUID(), siteId: randomUUID() };
const other = { organizationId: randomUUID(), siteId: randomUUID() };
const concept = "C-COLLISION-FORKLIFT-MATERIAL_HANDLING";
const hazard = "지게차가 화물을 높이 든 채 전진하다 시야가 가려 통로를 건너던 작업자를 들이받음";
const suggestion: HazardSuggestion = {
  source: "library", id: concept, hazard, measures: ["합성 대책"], harm: null, agent: null, task: null,
  hazardGroup: null, severity: 3, legalBasis: [], sources: [], status: "overlap_passed", statusLabel: null,
  restricted: null, weight: 1, libraryVersion: 1,
};

function setup() {
  const files = memoryRiskFileStore("http://127.0.0.1:9");
  const scopes = [scope, other];
  const ledger = memoryLedger(
    scopes.map(s => ({ id: s.organizationId, name: "합성 조직", owner_id: user })),
    scopes.map(s => ({ id: s.siteId, organization_id: s.organizationId, name: "합성 현장" })),
  );
  const service = createLedgerService({
    store: ledger.store, files: files.store, scopeReader: ledger.reader,
    runJob: fakeWorker(files), newId: randomUUID, today: () => "2026-12-13",
  });
  const jobs = [["T04907", "원자재 입고"], ["T04915", "포장"], ["T04916", "출고"]]
    .map(([id, label]) => ({ id, label, procCodes: [id] }));
  const hazards: HazardSuggestionReader = {
    firstTimeIndustry: async id => ({ id, jobs }),
    firstTimeByProcess: vi.fn(async (codes: string[]) => new Map(codes.map(code => [code, [suggestion]]))),
    libraryLinks: async () => [], library: async () => [], taxonomy: async () => [],
  };
  const create = (cycleId?: string | null, actor = user, assessmentType?: string) => handleLedgerApi(service, actor, {
    method: "POST", segments: ["first-time"], query: new URLSearchParams(),
    body: { ...scope, cycleId, assessmentType, answers: { business: "20004", jobs: [], presence: {} } },
  }, { hazards, allIndustries: true });
  const empty = async (cycleLabel: string, target = scope, assessmentType = "ad_hoc") =>
    (await service.createCycle(user, target, { cycleLabel, assessmentType })).cycle;
  return { create, empty, hazards, jobs, tables: ledger.tables, store: ledger.store };
}

it("fills the selected empty draft and keeps its name and type after an earlier assessment", async () => {
  const { create, empty, tables } = setup();
  (await empty("2026 최초 위험성평가", scope, "initial")).status = "confirmed";
  const selected = await empty("[시험] PR D 확인 1213");
  const result = await create(selected.id);
  expect(result).toMatchObject({ status: 201, body: {
    cycleId: selected.id, cycleLabel: selected.cycle_label, assessmentType: "ad_hoc", rowCount: 3,
  } });
  expect(tables.cycles).toHaveLength(2);
  expect(tables.assessments.map(row => row.cycle_id)).toEqual(Array(3).fill(selected.id));
});

it.each(["populated", "confirmed"])("opens a new cycle for a %s selection without taking another draft", async state => {
  const { create, empty, tables } = setup();
  const selected = await empty("기존 회차", scope, "initial");
  if (state === "confirmed") selected.status = "confirmed";
  else await create(selected.id);
  const spare = await empty("2026 정기 위험성평가", scope, "regular");
  const before = tables.assessments.slice();
  const result = await create(selected.id);
  expect(result).toMatchObject({ status: 201, body: { cycleLabel: "2026 정기 위험성평가 (2)" } });
  expect([selected.id, spare.id]).not.toContain(result.body.cycleId);
  expect(tables.assessments.slice(0, before.length)).toEqual(before);
  expect(tables.assessments.slice(before.length).map(row => row.cycle_id)).toEqual(Array(3).fill(result.body.cycleId));
});

it("checks membership and selected cycle scope before loading suggestions or writing", async () => {
  const { create, empty, tables, hazards } = setup();
  const foreign = await empty("다른 조직 회차", other);
  expect((await create(foreign.id, randomUUID())).status).toBe(403);
  expect((await create(foreign.id)).status).toBe(404);
  expect((await create(randomUUID())).status).toBe(404);
  expect(hazards.firstTimeByProcess).not.toHaveBeenCalled();
  expect(tables.cycles).toHaveLength(1);
  expect(tables.assessments).toHaveLength(0);
});

it.todo("다음 판: 작업 칸을 모든 산출물에 — 검토안에서 다른 작업의 같은 위험 구분");
it.todo("다음 판: 작업 칸을 모든 산출물에 — 이름이 같은 작업도 ID로 구분");
it.todo("다음 판: 작업 칸을 모든 산출물에 — 같은 작업의 같은 위험은 답을 적용한 뒤 합치기");

it("prefers the selected initial draft to a matching automatic draft", async () => {
  const { create, empty } = setup();
  await empty("2026 최초 위험성평가", scope, "initial");
  const selected = await empty("지정 회차", scope, "initial");
  expect(await create(selected.id)).toMatchObject({ status: 201, body: { cycleId: selected.id } });
});

it.each([null, ""])("treats cycleId %j as unselected", async cycleId => {
  const { create, empty } = setup();
  const auto = await empty("2026 최초 위험성평가", scope, "initial");
  expect(await create(cycleId)).toMatchObject({ status: 201, body: { cycleId: auto.id } });
});

it.each([
  [false, "regular", undefined, "initial"],
  [false, "ad_hoc", undefined, "initial"],
  [true, "initial", undefined, "regular"],
  [true, "continuous", undefined, "regular"],
  [true, "regular", "ad_hoc", "ad_hoc"],
  [true, "ad_hoc", "regular", "regular"],
] as const)("opens a compatible cycle (earlier=%s, selected=%s, requested=%s)", async (earlier, kind, requested, expected) => {
  const { create, empty, tables } = setup();
  if (earlier) (await empty("이전 평가", scope, "initial")).status = "confirmed";
  const selected = await empty("지정 회차", scope, kind);
  const result = await create(selected.id, user, requested);
  expect(result).toMatchObject({ status: 201, body: { assessmentType: expected } });
  expect(result.body.cycleId).not.toBe(selected.id);
  expect(tables.assessments.every(row => row.cycle_id === result.body.cycleId)).toBe(true);
});

it.each(["previous", "file"])("preserves empty drafts reserved for %s", async link => {
  const { create, empty, store, tables } = setup();
  const previous = await empty("이전 평가", scope, "initial");
  previous.status = "confirmed";
  const selected = await empty("지정 회차", scope, "regular");
  if (link === "previous") selected.previous_cycle_id = previous.id;
  else await store.insertSourceFile(scope, {
    id: randomUUID(), cycle_id: selected.id, sha256: "a".repeat(64), file_name: "원본.xlsx",
    file_format: "xlsx", storage_path: "fixture", size_bytes: 100, created_by: user,
  });
  const result = await create(selected.id);
  expect(result).toMatchObject({ status: 201, body: { assessmentType: "regular" } });
  expect(result.body.cycleId).not.toBe(selected.id);
  expect(tables.assessments.some(row => row.cycle_id === selected.id)).toBe(false);
});

it.each(["new scale", "existing scale", "Supabase insert"])("commits one batch under contention with %s", async mode => {
  const { create, empty, store, tables } = setup();
  const selected = await empty("경합", scope, "initial");
  if (mode !== "new scale") {
    // Simulate a previous failed attempt that committed the scale but no rows.
    vi.spyOn(store, "insertAssessments").mockRejectedValueOnce(new LedgerStoreError("23514", "check failed"));
    expect((await create(selected.id)).status).toBe(422);
    expect(tables.scales).toHaveLength(1);
    expect(tables.assessments).toHaveLength(0);
  }
  const batches: AssessmentRow[][] = [];
  if (mode === "Supabase insert") {
    // Exercise the real PostgREST serialization with an in-process primary-key check.
    const client = createClient("http://127.0.0.1:9", "fixture", { global: {
      fetch: async (url, init) => {
        expect(String(url)).toContain("/rest/v1/ra_assessments?");
        expect(init?.method).toBe("POST");
        const rows: AssessmentRow[] = JSON.parse(String(init?.body));
        batches.push(rows);
        if (rows.some(row => tables.assessments.some(saved => saved.id === row.id))) {
          return Response.json({ code: "23505", message: "ra_assessments_pkey" }, { status: 409 });
        }
        tables.assessments.push(...rows);
        return Response.json(rows, { status: 201 });
      },
    } });
    store.insertAssessments = supabaseLedgerStore(client).insertAssessments;
  }
  const results = await Promise.all([create(selected.id), create(selected.id)]);
  expect(results.map(result => result.status).sort()).toEqual([201, 409]);
  expect(results.find(result => result.status === 409)?.body.message).toBe("이미 이 회차에 평가표가 만들어지고 있어요");
  expect(results.find(result => result.status === 201)?.body).toMatchObject({ cycleId: selected.id, rowCount: 3 });
  expect(tables.cycles).toHaveLength(1);
  expect(tables.assessments.map(row => row.display_order)).toEqual([1, 2, 3]);
  expect(new Set(tables.assessments.map(row => row.id)).size).toBe(3);
  if (mode === "Supabase insert") {
    expect(batches.map(batch => batch.length)).toEqual([3, 3]);
    for (const row of batches.flat()) expect(row).toMatchObject({
      organization_id: scope.organizationId, site_id: scope.siteId, cycle_id: selected.id, id: expect.any(String),
    });
  }
});
