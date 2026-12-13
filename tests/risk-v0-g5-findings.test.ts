import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { firstTimeDraft, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import type { HazardSuggestion, HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, fieldsOf } from "@/lib/risk-v0/ledger-service";
import { ledgerRowToV0Row } from "@/lib/risk-v0/meeting-export";
import { buildMeetingSnapshot } from "@/lib/risk-v0/meeting-snapshot";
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
  const create = (cycleId?: string, actor = user) => handleLedgerApi(service, actor, {
    method: "POST", segments: ["first-time"], query: new URLSearchParams(),
    body: { ...scope, cycleId, answers: { business: "20004", jobs: [], presence: {} } },
  }, { hazards, allIndustries: true });
  const empty = async (cycleLabel: string, target = scope, assessmentType = "ad_hoc") =>
    (await service.createCycle(user, target, { cycleLabel, assessmentType })).cycle;
  return { create, empty, hazards, jobs, tables: ledger.tables };
}

it("fills the selected empty draft and keeps its name and type, even with a matching automatic draft", async () => {
  const { create, empty, tables } = setup();
  await empty("2026 최초 위험성평가", scope, "initial");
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
  const selected = await empty("기존 회차");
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

it("keeps distinct bakery jobs identifiable in the pre-meeting review", async () => {
  const { create, tables } = setup();
  expect((await create()).status).toBe(201);
  const rows = tables.assessments.map(row => ledgerRowToV0Row(row, fieldsOf(row), null));
  expect(rows.map(row => row.process)).toEqual(["원자재 입고", "포장", "출고"]);
  expect(rows.map(row => row.hazard)).toEqual([hazard, hazard, hazard]);
  const snapshot = buildMeetingSnapshot({ kind: "pre", site: "합성 현장", cycle: "시험", basisDate: "2026-12-13",
    status: { label: "초안" }, rows });
  expect(snapshot.hazards.map(h => h.situation)).toEqual(rows.map(row => expect.stringContaining(row.process)));
  expect(snapshot.hazards.every(h => h.situation.endsWith(hazard))).toBe(true);
  expect(snapshot.hazards.map(h => h.measures?.unclassified)).toEqual(Array(3).fill("합성 대책"));
  const final = buildMeetingSnapshot({ kind: "final", site: "합성 현장", cycle: "시험", basisDate: "2026-12-13",
    status: { label: "확정", version: 1 }, rows });
  expect(final.hazards.map(h => h.situation)).toEqual([hazard, hazard, hazard]);
});

it("keeps different job IDs separate even when their names happen to match", async () => {
  const { create, tables, jobs } = setup();
  jobs[1].label = jobs[0].label;
  expect((await create()).status).toBe(201);
  expect(tables.assessments.map(row => row.process)).toEqual(["원자재 입고", "원자재 입고", "출고"]);
});

it("saves one copy of the same hazard in one job after applying both answers", async () => {
  const { jobs } = setup();
  const second = { ...suggestion, id: "C-COLLISION-FORKLIFT-DRIVING", measures: ["합성 대책", "추가 대책"] };
  const input = {
    answers: { business: "20004", jobs: [jobs[0].id], presence: {} },
    readIndustry: async (id: string) => ({ id, jobs }), suggest: async () => [suggestion, second],
  };
  const keys = (await firstTimePreview(input)).rows.map(row => row.key);
  expect(keys).toHaveLength(2);
  expect((await firstTimeDraft({ ...input, guest: true })).rows).toHaveLength(2);
  const draft = await firstTimeDraft(input);
  expect(draft.rows).toHaveLength(1);
  expect(draft.rows[0].fields.controlMeasure).toBe("합성 대책\n추가 대책");
  const keepSecond = await firstTimeDraft({ ...input, answers: {
    ...input.answers, presence: { [keys[0]]: "no", [keys[1]]: "yes" },
  } });
  expect(keepSecond.rows.map(row => row.conceptId)).toEqual([second.id]);
  expect(keepSecond.excluded).toBe(1);
});
