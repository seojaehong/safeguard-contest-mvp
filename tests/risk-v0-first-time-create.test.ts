// 처음 만들어요 — 답 → 새 최초 회차(실제 원장 서비스 + 메모리 원장). 합성 값만.
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import { parseFirstTimeAnswers } from "@/lib/risk-v0/first-time/create";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { toSubmittedPresence, unanswered } from "@/lib/risk-v0/first-time/row-answers";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { HazardSuggestion, HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, FIRST_TIME_SCALE, LedgerServiceError } from "@/lib/risk-v0/ledger-service";
import { createRateLimiter } from "@/lib/rate-limit";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

// Only reviewed pairs reach a restaurant draft, so register this file's synthetic sentences as reviewed.
vi.mock("@/lib/risk-v0/first-time/type-review.json", async importOriginal => {
  const { default: reviews } = await importOriginal<{ default: { industry: string; typeId: string; wording: object[] }[] }>();
  const pair = (job: string, concept: string, hazard: string, measure: string) =>
    ({ job, concept, beforeHazard: hazard, beforeMeasure: measure, hazard, measure });
  return { default: reviews.map(entry => entry.industry !== "91002" || entry.typeId !== "korean" ? entry : { ...entry, wording: [
    ...entry.wording, pair("T07287", "C-C", "화상", "화상 대책"), pair("T07287", "C-C", "화상", "대책"),
    pair("T07289", "C-E", "미끄러짐", "미끄러짐 대책"), pair("T07287", "C-HOT", "화상", "화상 대책"), pair("T07287", "C-CAR", "차량", "차량 대책"),
    ...["keep", "remove", "check", "later"].map(id => pair("T07287", id, `합성 위험 ${id}`, `합성 위험 ${id} 대책`))
  ] }) };
});

const USER_A = "00000000-0000-4000-8000-0000000000aa";
const USER_B = "00000000-0000-4000-8000-0000000000bb";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG_A, siteId: SITE_A };

function item(id: string, hazard: string, extra: Partial<HazardSuggestion> = {}): HazardSuggestion {
  return {
    source: "library", id, hazard, measures: [`${hazard} 대책`], harm: null, agent: null, task: null, hazardGroup: null,
    severity: 2, legalBasis: [], sources: [], status: "overlap_passed", statusLabel: null, restricted: null, weight: 1, libraryVersion: 3, ...extra
  };
}

const LIB: Record<string, HazardSuggestion[]> = {
  T07287: [item("C-C", "화상"), item("P-1", "확인 중 문장", { source: "safeclaw_taxonomy", statusLabel: "확인 중", libraryVersion: null })],
  T07289: [item("C-E", "미끄러짐")]
};

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG_A, name: "합성 조직 A", owner_id: USER_A }], [{ id: SITE_A, organization_id: ORG_A, name: "합성 사업장 A" }]);
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []), scopeReader: ledger.reader, newId: randomUUID, today: () => "2026-11-30" });
  const procs: string[] = [];
  const suggest = async (procCd: string) => {
    procs.push(procCd);
    return LIB[procCd] ?? [];
  };
  return { service, ledger, procs, suggest, mem };
}

const answers = { business: "other" as const, jobs: ["cooking" as const, "washing" as const], presence: { "cooking:C-C": "yes" as const } };

describe("처음 만들어요 — 답 → 새 최초 회차", () => {
  it("keeps all original codes in whole groups and puts also before other choices", async () => {
    const jobs = await firstTimeJobs("91001", undefined, "supply");
    const initial = jobs.filter(job => job.initial);
    expect(initial).toHaveLength(5);
    expect(initial.flatMap(job => job.codes ?? [job.id])).toHaveLength(9);
    expect(initial.find(job => job.id === "T07298")?.codes).toEqual(["T07298", "T07303"]);
    const selected = { business: "91001", typeId: "supply", jobs: ["T07298", "T07303"] };
    const concept = "C-FALL_HEIGHT-VEHICLE-MATERIAL_HANDLING";
    const suggest = async (code: string) => [item(concept, code), item("C-unreviewed", code)];
    const preview = await firstTimePreview({ answers: selected, suggest });
    expect(preview.rows.map(r => r.key).sort()).toEqual(["T07298:" + concept, "T07303:" + concept]);
    const stay = await firstTimeJobs("91002", undefined, "stay");
    expect(stay.filter(job => !job.initial).slice(0, 9).every(job => job.also)).toBe(true);
    await expect(firstTimePreview({ answers: { business: "91002", typeId: "all", jobs: [] }, guest: true, suggest }))
      .rejects.toMatchObject({ code: "TOO_MANY_JOBS" });
  });

  it("keeps a typed proposal, its library links and new hazards through storage, quality, carry and Excel", async () => {
    const { service, ledger, mem } = setup();
    const offline = async () => { throw new Error("offline"); };
    const options = await firstTimeJobs("90504", offline, "beauty");
    const jobs = options.filter(j => j.initial).flatMap(j => j.codes ?? [j.id]);
    expect(jobs).toHaveLength(6);
    expect(options.find(j => j.label === "염색약·소모품 발주와 재고 관리")).toMatchObject({ initial: false, also: true });
    expect(jobs).not.toContain("T01085");
    const raw = { business: "90504", typeId: "beauty", jobs, presence: {} };
    const parsed = parseFirstTimeAnswers(raw, { allIndustries: true });
    expect(parsed).toMatchObject(raw);
    const input = { answers: parsed, suggest: offline, readIndustry: offline };
    const preview = await firstTimePreview(input);
    const added = preview.rows.filter(row => row.key.startsWith("S-"));
    expect(added.some(r => /:[CF]-/.test(r.key))).toBe(true);
    expect(added.some(r => r.key.includes(":N-"))).toBe(true);
    expect(added.every(r => r.hazard && r.controlMeasure && !r.job.startsWith("S-"))).toBe(true);
    const { cycleId } = await service.createFirstTimeCycle(USER_A, A, input);
    const { assessments } = await service.listAssessments(USER_A, A, cycleId);
    expect(assessments.map(row => row.fields.hazard)).toEqual(preview.rows.map(row => row.hazard));
    const row = assessments.find(r => r.fields.hazard === added[0].hazard)!;
    expect((await ledger.store.getAssessment(A, row.id))?.raw_values).toMatchObject({
      origin: { typeId: "beauty", conceptId: added[0].key.split(":")[1] }
    });
    const check = await service.quality(USER_A, A, cycleId);
    expect(JSON.stringify(check)).toContain(row.id);
    const { download } = await service.exportStandardWorkbook(USER_A, A, { cycleId });
    const book = new TextDecoder().decode(mem.get(download.url));
    for (const r of added) expect(book).toContain(r.hazard);
    await service.confirmCycle(USER_A, A, { cycleId, measuresCompletedOn: "2026-12-21", confirmedByName: "Kim", overrideReason: "합성 시험" });
    const target = await service.createCycle(USER_A, A, { cycleLabel: "Next", assessmentType: "regular", previousCycleId: cycleId });
    await service.carryOver(USER_A, A, { cycleId: target.cycle.id });
    expect((await service.listAssessments(USER_A, A, target.cycle.id)).assessments.map(r => r.fields.hazard))
      .toEqual(assessments.map(r => r.fields.hazard));
  });

  it("keeps each custom job separate in the workbook and carried cycle", async () => {
    const { service, suggest, mem } = setup();
    const names = ["재고 조사", "급여 정산", "발주", "신규 교육", "방문 상담"];
    const answers = parseFirstTimeAnswers({ business: "91002", typeId: "korean", jobs: [], customOnly: true,
      customJobs: names, presence: {} }, { allIndustries: true });
    const { cycleId } = await service.createFirstTimeCycle(USER_A, A, { answers, suggest });
    const { download } = await service.exportStandardWorkbook(USER_A, A, { cycleId });
    const book = new TextDecoder().decode(mem.get(download.url));
    for (const name of names) expect(book).toContain(name);
    expect(book).toContain("이 일에서 다칠 수 있는 상황을 적어 주세요");
    expect(book).not.toContain("준비된 질문이 없어요");
    await service.confirmCycle(USER_A, A, { cycleId, measuresCompletedOn: "2026-12-21", confirmedByName: "Kim", overrideReason: "합성 시험" });
    const target = await service.createCycle(USER_A, A, { cycleLabel: "Next", assessmentType: "regular", previousCycleId: cycleId });
    await service.carryOver(USER_A, A, { cycleId: target.cycle.id });
    const carried = await service.listAssessments(USER_A, A, target.cycle.id);
    expect(carried.assessments.map(r => r.fields.process)).toEqual(names);
    expect(carried.assessments.every(r => r.firstTime && r.carriedFrom && !r.defaultAssignment)).toBe(true);
    expect(carried.cycle).toMatchObject({ assessment_type: "regular", previous_cycle_id: cycleId });
    expect(carried.cycle.conducted_from).toBeFalsy();
    expect(carried.cycle.person_in_charge).toBeFalsy();
  });

  it("adds a manual risk with assignment defaults to a draft, the workbook and the next cycle only", async () => {
    const { service, ledger, suggest, mem } = setup();
    const { cycleId } = await service.createFirstTimeCycle(USER_A, A, { answers, suggest });
    const fields = { process: "야간 정리", hazard: "발이 걸려 넘어짐", controlMeasure: "통로를 비워 둬요", owner: "Kim", due: "2026-12-14" };
    const add = () => handleLedgerApi(service, USER_A, { method: "POST", segments: ["assessments"],
      query: new URLSearchParams(), body: { ...A, cycleId, defaultAssignment: true, fields } });
    expect((await add()).status).toBe(201);
    const row = (await service.listAssessments(USER_A, A, cycleId)).assessments.at(-1)!;
    expect(row).toMatchObject({ fields, defaultAssignment: true });
    expect((await ledger.store.getAssessment(A, row.id))?.raw_values).toMatchObject({ origin: { kind: "manual" } });
    const { download } = await service.exportStandardWorkbook(USER_A, A, { cycleId });
    const book = new TextDecoder().decode(mem.get(download.url));
    for (const value of Object.values(fields)) expect(book).toContain(value);
    await service.confirmCycle(USER_A, A, { cycleId, measuresCompletedOn: "2026-12-21", confirmedByName: "Kim", overrideReason: "합성 시험" });
    expect((await add()).status).toBeGreaterThanOrEqual(400);
    const target = await service.createCycle(USER_A, A, { cycleLabel: "Next", assessmentType: "regular", previousCycleId: cycleId });
    await service.carryOver(USER_A, A, { cycleId: target.cycle.id });
    expect((await service.listAssessments(USER_A, A, target.cycle.id)).assessments.some(r => r.fields.hazard === fields.hazard)).toBe(true);
  });

  it("offers local business type hazards to guests and members without a library reader", async () => {
    const raw = { business: "90504", typeId: "nail", jobs: [] };
    const { service } = setup();
    const guest = await handleGuestFirstTime({ method: "POST", action: "preview", body: { answers: raw }, clientKey: "local" },
      { enabled: true, allIndustries: true });
    expect(guest.status).toBe(200);
    expect(guest.body.rows).toHaveLength(10);
    const member = await handleLedgerApi(service, USER_A, { method: "POST", segments: ["first-time-preview"],
      query: new URLSearchParams(), body: { ...A, answers: raw } }, { allIndustries: true });
    expect(member.body.rows).toEqual(guest.body.rows);
  });

  it("never expands a supplement-only business type to the entire industry", async () => {
    const raw = { business: "90715", typeId: "academy", jobs: [] };
    const answers = parseFirstTimeAnswers(raw, { allIndustries: true });
    const draft = await firstTimeDraft({ answers, suggest: async () => [] });
    expect(draft.rows.length).toBeGreaterThan(0);
    expect(draft.rows.every(r => r.jobId.startsWith("S-"))).toBe(true);
    expect(() => parseFirstTimeAnswers({ ...raw, business: "90504" }, { allIndustries: true })).toThrow();
    const fallback = await firstTimeDraft({ answers: { business: "91002", typeId: "stay", jobs: [], presence: {} },
      suggest: async () => { throw new Error("offline"); } });
    expect(fallback.jobs).toHaveLength(5);
    expect(fallback.rows).toHaveLength(13);
    expect([...new Set(fallback.rows.map(r => r.fields.process))]).toEqual([
      "온라인 예약 관리·체크인과 고객 응대", "객실 청소·침구 교체", "욕실 청소(직접 하는 경우)", "세탁·린넨 관리", "시설 점검·간단한 수선"
    ]);
  });

  it("keeps process codes for hazards and exports the saved process text verbatim", async () => {
    const ctx = setup();
    const code = "T99001";
    const input = {
      answers: { business: "99888", jobs: [code], presence: { [code + ":C-TEST"]: "yes" as const } },
      readIndustry: async (id: string) => ({ id, jobs: [{ id: code, label: "WATER이송/취급", procCodes: [code] }] }),
      suggest: async (id: string) => {
        expect(id).toBe(code);
        return [item("C-TEST", "물 튐")];
      }
    };
    const name = "물 이송과 취급";
    const preview = await ctx.service.previewFirstTime(USER_A, A, input);
    expect(preview.rows).toMatchObject([{ key: code + ":C-TEST", job: name }]);
    const { cycleId } = await ctx.service.createFirstTimeCycle(USER_A, A, input);
    const [row] = await ctx.ledger.store.listAssessments(A, cycleId);
    expect(row).toMatchObject({ process: name, raw_values: { origin: { jobId: code, conceptId: "C-TEST" } } });
    const check = async (process: string) => {
      expect((await ctx.service.listAssessments(USER_A, A, cycleId)).assessments[0].fields.process).toBe(process);
      const { download } = await ctx.service.exportStandardWorkbook(USER_A, A, { cycleId });
      const workbook = JSON.parse(new TextDecoder().decode(ctx.mem.get(download.url))) as { spec: { sheets: { rows: { process?: string }[] }[] } };
      expect(workbook.spec.sheets[3].rows[0].process).toBe(process);
    };
    await check(name);
    await ctx.service.updateAssessment(USER_A, A, { assessmentId: row.id, fields: { process: "WATER이송/취급" } });
    await check("WATER이송/취급");
  });

  it("protects manually cleared assignments on reload while allowing untouched blanks", async () => {
    const { service, suggest } = setup();
    const defaults = { owner: "Kim", personInCharge: "Kim", conductedFrom: "2026-11-30", due: "2026-12-14" };
    const { cycleId } = await service.createFirstTimeCycle(USER_A, A, { answers, suggest, defaults });
    const [first] = (await service.listAssessments(USER_A, A, cycleId)).assessments;
    await service.updateAssessment(USER_A, A, { assessmentId: first.id, fields: { owner: "Lee", due: "" } });
    const changed = (await service.listAssessments(USER_A, A, cycleId)).assessments[0];
    expect(changed).toMatchObject({ manualAssignment: true, fields: { due: "" } });
    await expect(service.updateAssessment(USER_A, A, { assessmentId: first.id, bulkAssignment: true, fields: { due: defaults.due } }))
      .rejects.toMatchObject({ status: 409 });
    const blank = await service.createFirstTimeCycle(USER_A, A, { answers, suggest });
    const [row] = (await service.listAssessments(USER_A, A, blank.cycleId)).assessments;
    await expect(service.updateAssessment(USER_A, A, { assessmentId: row.id, bulkAssignment: true, expectedAssignment: { owner: "", due: "" }, fields: { due: defaults.due } }))
      .resolves.toMatchObject({ assessment: { fields: { due: defaults.due } } });
  });

  it("reopens only the same site and creator's completed carry before asking for a kind", async () => {
    const { service, suggest } = setup();
    const requestId = randomUUID();
    await service.createFirstTimeCycle(USER_A, A, { answers, suggest, requestId });
    const preview = (id: string) => service.previewFirstTime(USER_A, A, { answers, suggest, requestId: id });
    expect(await preview(requestId)).toMatchObject({ resumedCycleId: requestId, hasEarlierCycles: false });
    expect(await preview(randomUUID())).toMatchObject({ hasEarlierCycles: true });
  });

  it("saves the cycle record and defaults only on rows with measures", async () => {
    const { service, suggest } = setup();
    const defaults = { owner: "Kim", personInCharge: "Kim", conductedFrom: "2026-11-30", due: "2026-12-14" };
    const { cycleId } = await service.createFirstTimeCycle(USER_A, A, { answers, suggest, defaults });
    const { cycle, assessments } = await service.listAssessments(USER_A, A, cycleId);
    expect(cycle).toMatchObject({ conducted_from: defaults.conductedFrom, person_in_charge: "Kim" });
    expect(assessments[0]).toMatchObject({ firstTime: true, defaultAssignment: true, fields: { owner: "Kim", due: defaults.due } });
    await service.updateAssessment(USER_A, A, { assessmentId: assessments[0].id, fields: { owner: "Lee" } });
    expect((await service.listAssessments(USER_A, A, cycleId)).assessments[0]).toMatchObject({ defaultAssignment: false });
    expect(assessments[1].defaultAssignment).toBe(true);
    await service.updateAssessment(USER_A, A, { assessmentId: assessments[1].id, fields: { controlMeasure: "직접 적은 대책" } });
    await expect(service.updateAssessment(USER_A, A, { assessmentId: assessments[1].id, bulkAssignment: true, fields: { owner: "Other" } }))
      .rejects.toMatchObject({ status: 409 });
  });
  it("행별 답으로 만든 비회원 초안과 회원 회차가 같은 위험을 표준 서식에 남긴다", async () => {
    const ctx = setup();
    const suggest = async () => ["keep", "remove", "check", "later"].map(id => item(id, `합성 위험 ${id}`));
    const presence = toSubmittedPresence({
      "cooking:keep": { value: "yes", source: "question" },
      "cooking:remove": { value: "no", source: "proposal" },
      "cooking:check": { value: "unknown", source: "question" },
      "cooking:later": unanswered,
    });
    expect(presence).toEqual({ "cooking:keep": "yes", "cooking:remove": "no",
      "cooking:check": "unknown" });
    const input = { answers: parseFirstTimeAnswers({ business: "other", jobs: ["cooking"], presence }), suggest };
    const draft = await firstTimeDraft({ ...input, guest: true });
    const expected = ["keep", "check", "later"].map(id => `합성 위험 ${id}`);
    expect(draft.rows.map(row => row.fields.hazard)).toEqual(expected);
    const cycle = await ctx.service.createFirstTimeCycle(USER_A, A, input);
    expect(cycle).toMatchObject({ rowCount: 3, excluded: 1 });
    const rows = await ctx.ledger.store.listAssessments(A, cycle.cycleId);
    expect(rows.map(row => row.hazard_text)).toEqual(expected);
    const { download } = await ctx.service.exportStandardWorkbook(USER_A, A, { cycleId: cycle.cycleId });
    const workbook = new TextDecoder().decode(ctx.mem.get(download.url));
    for (const hazard of expected) expect(workbook).toContain(hazard + " 대책");
    expect(workbook).not.toContain("합성 위험 remove");
  });
  it("행을 한 번에 넣고 기본 척도를 걸며, 행마다 답 코드·질문 목록 판·개념·라이브러리 판을 남긴다", async () => {
    const ctx = setup();
    const out = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest });
    expect(ctx.procs).toEqual(["T07287", "T07280", "T07289", "T07282"]);
    expect(out).toMatchObject({ cycleLabel: "2026 최초 위험성평가", rowCount: 2, needsCheck: 1, excluded: 0, qsetVersion: "qset-kras-v3" });
    const rows = await ctx.ledger.store.listAssessments(A, out.cycleId);
    expect(rows.map((r) => r.display_order)).toEqual([1, 2]);
    const scales = await ctx.ledger.store.listScales(A, out.cycleId);
    expect(scales.map((s) => s.scale_key)).toEqual([FIRST_TIME_SCALE]);
    expect(rows.every((r) => r.scale_id === scales[0].id)).toBe(true);
    const origins = rows.map((r) => (r.raw_values as { origin?: Record<string, unknown> }).origin);
    // 261201 — 중대성 2 → 추천 하·허용(origin.recommended 에 남겨 「추천값 그대로」를 가린다)
    const recommended = { riskLevel: "하", acceptable: "acceptable", severity: 2 };
    expect(origins).toEqual([
      { kind: "first_time", qsetVersion: "qset-kras-v3", business: "other", jobId: "cooking", conceptId: "C-C", libraryVersion: 3, presence: "yes", answered: true, recommended },
      { kind: "first_time", qsetVersion: "qset-kras-v3", business: "other", jobId: "washing", conceptId: "C-E", libraryVersion: 3, presence: "unknown", answered: false, recommended }
    ]);
  });

  it("추천값은 위험성 칸(riskLevel)과 허용 여부에 그대로 들어가고, 같은 답이면 같은 값이다(261201)", async () => {
    const ctx = setup();
    const lib = { T07287: [item("C-HOT", "화상", { severity: 3 }), item("C-CAR", "차량", { severity: 4 })], T07289: [item("C-E", "미끄러짐")] };
    const suggest = async (procCd: string) => (lib as Record<string, HazardSuggestion[]>)[procCd] ?? [];
    const read = async () => {
      const out = await ctx.service.createFirstTimeCycle(USER_A, A, { answers: { business: "other", jobs: ["cooking", "washing"], presence: {} }, suggest });
      const rows = await ctx.ledger.store.listAssessments(A, out.cycleId);
      return rows.map((r) => [(r.raw_values as { scale?: { riskLevel?: string } }).scale?.riskLevel, r.acceptable]);
    };
    const first = await read();
    expect(first).toEqual([["중", "unacceptable"], ["상", "unacceptable"], ["하", "acceptable"]]);
    expect(await read()).toEqual(first);
  });

  it("「모르겠음」·답하지 않은 행은 품질 점검의 「현장 확인」(RQ-R14)으로 뜨고, 「있음」 행은 뜨지 않는다", async () => {
    const ctx = setup();
    const out = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest });
    const rows = await ctx.ledger.store.listAssessments(A, out.cycleId);
    const q = (await ctx.service.quality(USER_A, A, out.cycleId)) as { findings: { ruleId: string; target: { assessmentId?: string } }[] };
    const r14 = q.findings.filter((f) => f.ruleId === "RQ-R14");
    expect(r14.map((f) => f.target.assessmentId)).toEqual([rows[1].id]);
  });

  it("고른 일을 공종 칸에 담으므로 비어 있는 작업 칸은 알리지 않고, 공종까지 비면 알린다(261223)", async () => {
    const ctx = setup();
    const out = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest });
    const [first] = await ctx.ledger.store.listAssessments(A, out.cycleId);
    const r15 = async () => ((await ctx.service.quality(USER_A, A, out.cycleId)) as { findings: { ruleId: string; message: string; target: { assessmentId?: string } }[] })
      .findings.filter((f) => f.ruleId === "RQ-R15");
    expect(await r15()).toEqual([]);
    await ctx.service.updateAssessment(USER_A, A, { assessmentId: first.id, fields: { process: "" } });
    expect((await r15()).map((f) => f.target.assessmentId)).toEqual([first.id]);
  });

  it("대책을 고친 행만 「고쳤음」으로 남아 덱에서 줄이지 않는다 — 허용 여부만 바꾸면 그대로다", async () => {
    const ctx = setup();
    const out = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest });
    const [first] = await ctx.ledger.store.listAssessments(A, out.cycleId);
    const edited = async () => ((await ctx.ledger.store.getAssessment(A, first.id))?.raw_values as { origin?: { conceptId?: string; measureEdited?: boolean } }).origin;
    await ctx.service.updateAssessment(USER_A, A, { assessmentId: first.id, acceptable: "unacceptable" });
    expect(await edited()).not.toHaveProperty("measureEdited");
    await ctx.service.updateAssessment(USER_A, A, { assessmentId: first.id, fields: { controlMeasure: "이상 발생 시\n즉시 멈춘다." } });
    expect(await edited()).toMatchObject({ conceptId: "C-C", measureEdited: true });
    await ctx.service.updateAssessment(USER_A, A, { assessmentId: first.id, fields: { owner: "합성 담당" } });
    expect(await edited()).toMatchObject({ measureEdited: true });
  });

  it("분류표 확인대기 행(「확인 중」)은 초안에 넣지 않는다", async () => {
    const ctx = setup();
    const out = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest });
    const rows = await ctx.ledger.store.listAssessments(A, out.cycleId);
    expect(JSON.stringify(rows)).not.toContain("확인 중 문장");
  });

  it("행을 고쳐도 재현 기록은 남는다", async () => {
    const ctx = setup();
    const out = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest });
    const [row] = await ctx.ledger.store.listAssessments(A, out.cycleId);
    await ctx.service.updateAssessment(USER_A, A, { assessmentId: row.id, fields: { hazard: "사람이 고친 문장" } });
    const after = await ctx.ledger.store.getAssessment(A, row.id);
    expect((after?.raw_values as { origin?: { conceptId: string } }).origin?.conceptId).toBe("C-C");
  });

  it("남의 조직이면 라이브러리를 조회하기 전에 거부한다", async () => {
    const ctx = setup();
    await expect(ctx.service.createFirstTimeCycle(USER_B, A, { answers, suggest: ctx.suggest })).rejects.toMatchObject({ status: 403 });
    expect(ctx.procs).toEqual([]);
  });

  it("지난번에 실패해 남은 빈 회차는 다시 쓰고, 이미 평가한 회차가 있으면 최초가 아니라 정기(기본)·수시로 만든다", async () => {
    const ctx = setup();
    const empty = await ctx.service.createCycle(USER_A, A, { cycleLabel: "2026 최초 위험성평가", assessmentType: "initial" });
    const first = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest });
    expect(first.cycleId).toBe(empty.cycle.id);
    expect(first.assessmentType).toBe("initial");
    expect((await ctx.service.previewFirstTime(USER_A, A, { answers, suggest: ctx.suggest })).hasEarlierCycles).toBe(true);
    const second = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest });
    expect(second).toMatchObject({ cycleLabel: "2026 정기 위험성평가", assessmentType: "regular" });
    const third = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest, assessmentType: "ad_hoc" });
    expect(third).toMatchObject({ cycleLabel: "2026 수시 위험성평가", assessmentType: "ad_hoc" });
    const fourth = await ctx.service.createFirstTimeCycle(USER_A, A, { answers, suggest: ctx.suggest, assessmentType: "initial" });
    expect(fourth).toMatchObject({ cycleLabel: "2026 정기 위험성평가 (2)", assessmentType: "regular" });
  });

  it("처음인 사업장의 미리보기는 정기·수시를 묻지 않는다", async () => {
    const ctx = setup();
    expect((await ctx.service.previewFirstTime(USER_A, A, { answers, suggest: ctx.suggest })).hasEarlierCycles).toBe(false);
  });

  it("모두 「없음」이면 400 NO_ROWS 이고 회차를 만들지 않는다", async () => {
    const ctx = setup();
    const err = await ctx.service
      .createFirstTimeCycle(USER_A, A, { answers: { business: "other", jobs: ["washing"], presence: { "washing:C-E": "no" } }, suggest: ctx.suggest })
      .catch((e) => e);
    expect(err).toBeInstanceOf(LedgerServiceError);
    expect(err).toMatchObject({ status: 400, code: "NO_ROWS" });
    expect(await ctx.ledger.store.listCycles(A)).toEqual([]);
  });

  it("보여 주지 않은 행에 대한 답(열쇠 오타)은 400 이다", async () => {
    const ctx = setup();
    await expect(
      ctx.service.createFirstTimeCycle(USER_A, A, { answers: { ...answers, presence: { "cookin:C-C": "no" } }, suggest: ctx.suggest })
    ).rejects.toMatchObject({ status: 400, code: "BAD_INPUT" });
  });

  it("미리보기는 물을 행(열쇠·우리 이름·질문 묶음·문장)만 돌려주고 공정 코드는 싣지 않는다", async () => {
    const ctx = setup();
    const out = await ctx.service.previewFirstTime(USER_A, A, { answers: { business: "other", jobs: ["cooking"] }, suggest: ctx.suggest });
    expect(out.rows).toEqual([{ key: "cooking:C-C", job: "조리", group: "C-C", question: "화상", hazard: "화상", controlMeasure: "화상 대책" }]);
    expect(JSON.stringify(out)).not.toMatch(/T0\d{4}/u);
  });
});

describe("요청 본문의 답", () => {
  it("선택지 코드만 받는다", () => {
    expect(parseFirstTimeAnswers({ business: "korean", jobs: ["cooking", "cooking"], presence: { "cooking:C-C": "no" } })).toEqual({
      business: "korean",
      jobs: ["cooking"],
      presence: { "cooking:C-C": "no" }
    });
    const code = (fn: () => unknown) => {
      try {
        fn();
        return "통과";
      } catch (e) {
        return (e as LedgerServiceError).code;
      }
    };
    expect(code(() => parseFirstTimeAnswers({ business: "constructor", jobs: [] }))).toBe("BAD_INPUT");
    expect(code(() => parseFirstTimeAnswers({ business: "korean", jobs: "cooking" }))).toBe("BAD_INPUT");
    expect(code(() => parseFirstTimeAnswers({ business: "korean", jobs: [], presence: { "cooking:C-C": "maybe" } }))).toBe("BAD_INPUT");
    expect(code(() => parseFirstTimeAnswers({ business: "korean", jobs: [], presence: { [`cooking:${"x".repeat(200)}`]: "no" } }))).toBe("BAD_INPUT");
    expect(code(() => parseFirstTimeAnswers({ business: "korean", jobs: [] }, { presenceRequired: true }))).toBe("BAD_INPUT");
  });
});

describe("라우터 — POST workplace · first-time-preview · first-time", () => {
  const req = (action: string, body: unknown = {}) => ({ method: "POST", segments: [action], query: new URLSearchParams(), body });

  it("번호는 본문으로 받고, 틀리면 400, 키 없으면 no-key, 성공은 인원 구간·음식점 힌트, 사용자별 상한을 넘으면 429", async () => {
    const { service } = setup();
    expect((await handleLedgerApi(service, USER_A, req("workplace", { bizNo: "123" }))).status).toBe(400);
    // 10자리여도 검증숫자가 틀리면 400 — 화면은 이 문구를 그대로 보인다
    expect(await handleLedgerApi(service, USER_A, req("workplace", { bizNo: "1234567890" }))).toEqual({
      status: 400, body: { ok: false, code: "BAD_INPUT", message: "사업자등록번호 10자리를 확인해 주세요" }
    });
    expect((await handleLedgerApi(service, USER_A, req("workplace", { bizNo: "101-81-00001" }))).body).toEqual({ ok: false, reason: "no-key" });
    const seen: string[] = [];
    const extras = {
      workplaceLimiter: createRateLimiter({ limit: 1, windowMs: 60_000 }),
      lookupWorkplaces: async (n: string) => {
        seen.push(n);
        return { ok: true as const, rows: [{ bizNo: n, name: "합성식당", address: "가상시", headcount: 7, since: null, industry: null, ksicCode: "56221" }] };
      }
    };
    const ok = await handleLedgerApi(service, USER_A, req("workplace", { bizNo: "101-81-00001" }), extras);
    expect(seen).toEqual(["1018100001"]);
    expect(ok.body.rows).toEqual([expect.objectContaining({ name: "합성식당", band: "5to49", restaurant: true })]);
    expect((await handleLedgerApi(service, USER_A, req("workplace", { bizNo: "101-81-00001" }), extras)).status).toBe(429);
    expect(seen).toHaveLength(1);
  });

  it("참고표 연결이 없으면 503, 있으면 회차를 만들고 응답에 공정 코드를 싣지 않는다", async () => {
    const { service } = setup();
    const body = { ...A, answers: { business: "other", jobs: ["cooking"], presence: {} } };
    expect((await handleLedgerApi(service, USER_A, req("first-time", body))).status).toBe(503);
    const reader = {
      libraryLinks: async () => [{ concept_id: "C-C", link_kind: "kras_process", ref: "T07287", ref2: null, weight: 1 }],
      library: async () => [{ concept_id: "C-C", hazard: "화상", measures: ["대책"], status: "overlap_passed", severity: 2, legal_basis: [], sources: [], restricted: null, version: 2 }],
      taxonomy: async () => []
    } as unknown as HazardSuggestionReader;
    const preview = await handleLedgerApi(service, USER_A, req("first-time-preview", body), { hazards: reader });
    expect(preview.body.rows).toEqual([expect.objectContaining({ key: "cooking:C-C" })]);
    const requestId = randomUUID();
    const res = await handleLedgerApi(service, USER_A, req("first-time", { ...body, requestId }), { hazards: reader });
    expect(res.body.cycleId).toBe(requestId);
    expect(await handleLedgerApi(service, USER_A, req("first-time", { ...body, requestId }), { hazards: reader })).toEqual(res);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ok: true, rowCount: 1, needsCheck: 1 });
    expect(JSON.stringify([preview.body, res.body])).not.toMatch(/T0\d{4}/u);

    const photoOnly = req("first-time", { ...body, hasPhotoCandidates: true,
      answers: { ...body.answers, presence: { "cooking:C-C": "no" } } });
    const denied = await handleLedgerApi(service, USER_A, photoOnly, { hazards: reader });
    expect(denied.body.code ?? denied.body.error).toBe("NO_ROWS");
    const allowed = await handleLedgerApi(service, USER_A, photoOnly, { hazards: reader, canAnalyzePhotos: true });
    expect(allowed.body).toMatchObject({ ok: true, rowCount: 0, assessmentType: "regular" });
    expect(allowed.body.cycleId).not.toBe(res.body.cycleId);
  });
});

describe("서비스업 요청의 기능 플래그와 권한", () => {
  it("직접 적은 일은 후보를 찾지 않고 권한 확인 뒤 확인 행을 저장한다", async () => {
    const { service, ledger } = setup();
    const searches: string[] = [];
    const candidate = { concept: "C-TEST", hazard: "세척 시 미끄러질 수 있어요" };
    const reader: HazardSuggestionReader = {
      libraryLinks: async () => [], library: async () => [], taxonomy: async () => [],
      firstTimeKeywordCandidates: async (name) => { searches.push(name); return [candidate]; }
    };
    const send = (user: string, action: string) => handleLedgerApi(service, user, {
      method: "POST", segments: [action], query: new URLSearchParams(),
      body: { ...A, answers: { business: "korean", jobs: ["washing"], customJob: "후드 세척", presence: {} } }
    }, { hazards: reader });
    expect((await send(USER_B, "first-time-preview")).status).toBe(403);
    expect(searches).toEqual([]);
    const preview = await send(USER_A, "first-time-preview");
    expect(preview.body).not.toHaveProperty("customJobCandidates");
    const created = await send(USER_A, "first-time");
    expect(created.status).toBe(201);
    const rows = await ledger.store.listAssessments(A, String(created.body.cycleId));
    expect(rows.at(-1)).toMatchObject({ process: "후드 세척", raw_values: { origin: { jobId: "custom", conceptId: "C-NO-QUESTION" } } });
    expect(searches).toEqual([]);
  });
  it("공정 목록은 플래그와 사업장 권한을 확인하고 짧은 이름과 원래 이름을 돌려준다", async () => {
    const { service } = setup();
    const calls: string[] = [];
    const reader: HazardSuggestionReader = {
      libraryLinks: async () => [], library: async () => [], taxonomy: async () => [],
      firstTimeIndustry: async id => {
        calls.push(id);
        return { id, jobs: [{ id: "T00001", label: "길게 적은 원래 공정 이름", displayLabel: "짧은 이름", procCodes: ["T00001"] }] };
      }
    };
    const send = (user: string, enabled: boolean) => handleLedgerApi(service, user, {
      method: "POST", segments: ["first-time-jobs"], query: new URLSearchParams(), body: { ...A, business: "00001" }
    }, { hazards: reader, allIndustries: enabled });
    expect((await send(USER_A, false)).status).toBe(404);
    expect((await send(USER_B, true)).status).toBe(403);
    expect(calls).toEqual([]);
    expect((await send(USER_A, true)).body.jobs).toEqual([{ id: "T00001", label: "길게 적은 원래 공정 이름", displayLabel: "짧은 이름" }]);
    expect(calls).toEqual(["00001"]);
  });
  it("직접 입력한 일은 현장 확인 행으로 저장하고, 옛 화면이 보낸 후보는 말없이 버리지 않고 새로고침을 안내한다", async () => {
    const { service, ledger } = setup();
    const candidate = { concept: "C-WASH", hazard: "세척할 때 미끄러짐" };
    const reader: HazardSuggestionReader = {
      libraryLinks: async () => { throw new Error("unselected work"); }, library: async () => [], taxonomy: async () => [],
      firstTimeKeywordCandidates: async () => [candidate]
    };
    const send = (customConcept?: string, enabled = true) => handleLedgerApi(service, USER_A, {
      method: "POST", segments: ["first-time"], query: new URLSearchParams(),
      body: { ...A, answers: { business: "korean", jobs: [], customOnly: true, customJob: "세척", customConcept, presence: {} } }
    }, { hazards: reader, allIndustries: enabled });
    expect((await send("C-WASH", false)).status).toBe(400);
    const old = await send("C-WASH");
    expect(old.status).toBe(400);
    expect(JSON.stringify(old.body)).toContain("새로고침");
    expect(await ledger.store.listCycles(A)).toEqual([]);
    {
      const res = await send();
      expect(res.body).toMatchObject({ rowCount: 1, needsCheck: 1 });
      const [row] = await ledger.store.listAssessments(A, String(res.body.cycleId));
      expect(row).toMatchObject({ process: "세척", raw_values: { origin: { jobId: "custom", conceptId: "C-NO-QUESTION", presence: "unknown" } } });
      expect(row.hazard_text).toBe("이 일에서 다칠 수 있는 상황을 적어 주세요");
    }
  });
  const request = (action: string, jobs: string[] = []) => ({
    method: "POST", segments: [action], query: new URLSearchParams(),
    body: { ...A, answers: { business: "90001", jobs, presence: {} } }
  });
  it("기본은 거부하고 플래그가 켜지면 소분류 공정으로 두 회차를 만든다", async () => {
    const { service, ledger } = setup();
    const calls: string[] = [];
    const reader: HazardSuggestionReader = {
      libraryLinks: async () => [], library: async () => [], taxonomy: async () => [],
      firstTimeIndustry: async (id) => { calls.push(id); return { id, jobs: [{ id: "T00001", label: "고객상담", procCodes: ["T00001"] }] }; }
    };
    const enabled = { hazards: reader, allIndustries: true };
    for (const action of ["first-time-preview", "first-time"]) {
      expect((await handleLedgerApi(service, USER_A, request(action), { hazards: reader })).status).toBe(400);
      expect((await handleLedgerApi(service, USER_B, request(action), enabled)).status).toBe(403);
    }
    expect(calls).toEqual([]);
    expect((await handleLedgerApi(service, USER_A, request("first-time-preview", ["T99999"]), enabled)).status).toBe(400);
    const create = async () => {
      const res = await handleLedgerApi(service, USER_A, request("first-time", ["T00001"]), enabled);
      expect(res.status).toBe(201);
      const [row] = await ledger.store.listAssessments(A, String(res.body.cycleId));
      return { order: row.display_order, raw: row.raw_values, hazard: row.hazard_text };
    };
    const first = await create();
    expect(first.raw).toMatchObject({ origin: { business: "90001", jobId: "T00001", conceptId: "C-NO-QUESTION" } });
    expect(await create()).toEqual(first);
  });
});

describe("일반업종 현장 확인과 답 크기", () => {
  it("맞지 않아 빼기로 한 줄은 예전 답이 남아 있어도 싣지 않고, 나머지 줄만 만든다", async () => {
    const { ledger, service } = setup();
    const job = "T05326", concept = "C-CHEMICAL-NONE-GENERAL";
    const out = await service.createFirstTimeCycle(USER_A, A, {
      answers: { business: "51002", jobs: [job], presence: { [`${job}:${concept}`]: "yes" } },
      readIndustry: async id => ({ id, jobs: [{ id: job, label: "원고편집", procCodes: [job] }] }),
      suggest: async () => [item(concept, "약품 혼합"), item("C-KEEP", "다른 현장의 문장")]
    });
    expect(out.rowCount).toBe(1);
    const [row] = await ledger.store.listAssessments(A, out.cycleId);
    expect(row.hazard_text).not.toContain("약품 혼합");
    expect(row.raw_values).toMatchObject({ origin: { conceptId: "C-KEEP" } });
  });

  it("일반업종에서 400개를 넘는 유효한 답을 받고 기존 음식점 상한은 유지한다", () => {
    const presence = Object.fromEntries(Array.from({ length: 401 }, (_, i) => [`T00001:C-${i}`, "yes"]));
    expect(parseFirstTimeAnswers({ business: "90001", jobs: [], presence }, { allIndustries: true }).presence).toEqual(presence);
    expect(() => parseFirstTimeAnswers({ business: "korean", jobs: [], presence })).toThrow("답이 너무 많다");
  });

  it("미판정 개념에 있어요를 눌러도 원장을 다시 읽으면 현장 확인 항목이다", async () => {
    const { ledger, service } = setup();
    const out = await service.createFirstTimeCycle(USER_A, A, {
      answers: { business: "90001", jobs: [], presence: { "T00001:C-X": "yes" } },
      readIndustry: async id => ({ id, jobs: [{ id: "T00001", label: "접수", procCodes: ["T00001"] }] }),
      suggest: async () => [item("C-X", "다른 현장의 문장")]
    });
    const [row] = await ledger.store.listAssessments(A, out.cycleId);
    expect(out).toMatchObject({ needsCheck: 1, unreviewedCount: 1 });
    expect(row.raw_values).toMatchObject({ origin: { fieldCheck: true, presence: "yes" } });
    const quality = await service.quality(USER_A, A, out.cycleId);
    expect(quality.findings).toContainEqual(expect.objectContaining({ ruleId: "RQ-R14", target: expect.objectContaining({ assessmentId: row.id }),
      message: expect.stringContaining("위험이 생기는 상황을 현장에서 확인해 적어 주세요") }));
  });
});

it("06 replays a lost response, resumes an empty cycle and leaves legacy submits independent", async () => {
  const { service, ledger, suggest } = setup();
  const requestId = randomUUID();
  const create = () => service.createFirstTimeCycle(USER_A, A, { answers, suggest, requestId });
  const insert = ledger.store.insertAssessments;
  ledger.store.insertAssessments = async () => { throw new Error("interrupted"); };
  await expect(create()).rejects.toThrow("interrupted");
  ledger.store.insertAssessments = insert;
  const first = await create();
  expect(first.cycleId).toBe(requestId);
  await expect(service.createFirstTimeCycle(USER_A, A, { answers, requestId, suggest: async () => { throw new Error("library offline"); } })).resolves.toEqual(first);
  expect(await create()).toEqual(first);
  expect(ledger.tables.cycles).toHaveLength(1);
  expect(ledger.tables.assessments).toHaveLength(2);
  expect((await service.createFirstTimeCycle(USER_A, A, { answers, suggest })).cycleId).not.toBe(requestId);
});

it.each([false, true])("C2 overlapping submits write one set of rows (empty cycle already exists %s)", async empty => {
  const { service, ledger, suggest } = setup();
  const requestId = randomUUID();
  if (empty) await ledger.store.insertCycle(A, { id: requestId, created_by: USER_A, cycle_label: "2026 최초 위험성평가", assessment_type: "initial", previous_cycle_id: null });
  const create = () => service.createFirstTimeCycle(USER_A, A, { answers, suggest, requestId });
  const [a, b] = await Promise.all([create(), create()]);
  expect(a).toEqual(b);
  expect(a.cycleId).toBe(requestId);
  expect(ledger.tables.cycles).toHaveLength(1);
  expect(ledger.tables.scales).toHaveLength(1);
  expect(ledger.tables.assessments).toHaveLength(2);
});

it("06 rejects invalid identifiers and foreign cycles without returning their data", async () => {
  const { service, ledger, suggest } = setup();
  const create = (requestId: unknown) => service.createFirstTimeCycle(USER_A, A, { answers, suggest, requestId });
  for (const invalid of ["", "bad", 1, null]) await expect(create(invalid)).rejects.toMatchObject({ status: 400 });
  for (const [scope, owner] of [[{ ...A, siteId: randomUUID() }, USER_A], [A, USER_B]] as const) {
    const requestId = randomUUID();
    await ledger.store.insertCycle(scope, { id: requestId, created_by: owner, cycle_label: "비공개", assessment_type: "initial", previous_cycle_id: null });
    await expect(create(requestId)).rejects.toMatchObject({ status: 409 });
    ledger.tables.cycles.at(-1)!.cycle_label = requestId;
  }
  expect(ledger.tables.assessments).toHaveLength(0);
});

it("N2 photo-only cycle uses its saved scale on the first row", async () => {
  const { service, suggest, ledger } = setup();
  const { cycleId } = await service.createFirstTimeCycle(USER_A, A, {
    answers: { business: "other", jobs: ["washing"], presence: { "washing:C-E": "no" } }, suggest, hasPhotoCandidates: true
  });
  expect(ledger.tables.assessments).toHaveLength(0);
  const { assessment } = await service.addAssessment(USER_A, A, { cycleId, fields: { hazard: "사진 후보", identificationMethod: "사진 분석 후보" } });
  expect(assessment.scaleId).toBe(ledger.tables.scales[0].id);
});

it.each([true, false])("D11-02 propagates failures with batch=%s before writing", async batch => {
  const { service, ledger } = setup();
  const fail = async (): Promise<never> => { throw new Error("unavailable"); };
  const suggest = batch ? Object.assign(fail, { batch: fail }) : fail;
  const input = { answers: { business: "91002", typeId: "korean", jobs: ["T07287"], customJob: "합성", presence: {} }, suggest };
  await expect.soft(firstTimePreview(input)).rejects.toThrow("unavailable");
  await expect.soft(firstTimeDraft({ ...input, guest: true })).rejects.toThrow("unavailable");
  await expect.soft(service.createFirstTimeCycle(USER_A, A, input)).rejects.toThrow("unavailable");
  expect(ledger.tables.cycles).toHaveLength(0);
  expect((await firstTimeDraft({ suggest, answers: { ...input.answers, jobs: [], customOnly: true } })).rows).toHaveLength(1);
});
const defaultValues = { owner: "Kim", personInCharge: "Kim", conductedFrom: "2026-11-30", due: "2026-12-14" };
it("D11-06 interleaves tab A after B reads and before B writes", async () => {
  const { service, ledger, suggest } = setup();
  const { cycleId } = await service.createFirstTimeCycle(USER_A, A, { answers, suggest, defaults: defaultValues });
  const read = async () => (await service.listAssessments(USER_A, A, cycleId)).assessments[0];
  const a = await read(), b = await read();
  const save = (row: typeof a, owner: string) => {
    const input = { assessmentId: row.id, bulkAssignment: true, expectedAssignment: { owner: row.fields.owner, due: row.fields.due }, fields: { owner } };
    return service.updateAssessment(USER_A, A, input);
  };
  const original = ledger.store.updateAssessment;
  vi.spyOn(ledger.store, "updateAssessment").mockImplementationOnce(async (...args) => {
    await save(a, "A");
    return original(...args);
  });
  await expect(save(b, "B")).rejects.toMatchObject({ status: 409 });
  expect((await read()).fields.owner).toBe("A");
});
it.each([7,19])("D11-%i carries the old guide and remembers intentional blanks", async n => {
  const { service, ledger, suggest } = setup();
  const { cycleId } = await service.createFirstTimeCycle(USER_A, A, { answers: n === 7 ? answers :
    { business: "other", jobs: [], customOnly: true, customJob: "합성", presence: {} }, suggest, defaults: defaultValues });
  if (n === 19) ledger.tables.assessments[0].hazard_text = "합성 — 준비된 질문이 없어요. 이 일의 위험을 현장에서 확인해 적어 주세요";
  await service.confirmCycle(USER_A, A, { cycleId, measuresCompletedOn: "2026-12-21", confirmedByName: "Kim", overrideReason: "합성 시험" });
  const { cycle } = await service.createCycle(USER_A, A, { cycleLabel: "Next", assessmentType: "regular", previousCycleId: cycleId });
  await service.carryOver(USER_A, A, { cycleId: cycle.id });
  const read = () => service.listAssessments(USER_A, A, cycle.id);
  const row = (await read()).assessments[0];
  if (n === 19) {
    expect(row.fields.hazard).not.toContain("준비된 질문");
    return;
  }
  const assessmentId = row.id;
  await service.updateAssessment(USER_A, A, { assessmentId, fields: { owner: "", due: "" } });
  await service.updateCycle(USER_A, A, { cycleId: cycle.id, personInCharge: "" });
  expect.soft((await read()).cycle.person_in_charge).toBe("");
  expect((await read()).assessments[0].manualAssignment).toBe(true);
  const patch = { assessmentId, fields: { owner: "B" }, expectedAssignment: { owner: "", due: "" }, bulkAssignment: true };
  await expect(service.updateAssessment(USER_A, A, patch)).rejects.toMatchObject({ status: 409 });
});

it("D11-02 cannot silently skip a required reader when it is unconfigured", async () => {
  const { service } = setup();
  const answers = { business: "91002", typeId: "korean", jobs: ["T07285"], customJob: "합성", presence: {} };
  const guest = await handleGuestFirstTime({ method: "POST", action: "draft", body: { answers }, clientKey: "missing" },
    { enabled: true, allIndustries: true });
  expect.soft(guest.status).toBe(503);
  const member = await handleLedgerApi(service, USER_A, { method: "POST", segments: ["first-time"],
    query: new URLSearchParams(), body: { ...A, answers } }, { allIndustries: true });
  expect(member.status).toBe(503);
});

it("D12-3 never publishes rows when the initial record write fails", async () => {
  const { service, ledger, suggest } = setup();
  vi.spyOn(ledger.store,"updateCycle").mockRejectedValueOnce(new Error("offline"));
  await expect(service.createFirstTimeCycle(USER_A, A, { answers, suggest, defaults: defaultValues })).rejects.toThrow();
  expect(ledger.tables.assessments).toHaveLength(0);
  const { cycleId } = await service.createFirstTimeCycle(USER_A, A, { answers, suggest, defaults: defaultValues });
  expect((await service.listAssessments(USER_A, A, cycleId)).cycle).toMatchObject({ conducted_from: defaultValues.conductedFrom, person_in_charge: "Kim" });
});

it("D12-8 carries manual and photo rows and protects cleared assignments", async () => {
  const { service, suggest } = setup();
  const { cycleId } = await service.createFirstTimeCycle(USER_A, A, { answers, suggest, defaults: defaultValues });
  for (const hazard of ["직접", "사진"]) await service.addAssessment(USER_A, A, { cycleId,
    fields: { hazard, controlMeasure: "가림막", owner: "Kim", due: defaultValues.due, identificationMethod: hazard === "사진" ? "사진 분석 후보" : "직접 입력" } });
  await service.confirmCycle(USER_A, A, { cycleId, measuresCompletedOn: "2026-12-21", confirmedByName: "Kim", overrideReason: "합성 시험" });
  const { cycle } = await service.createCycle(USER_A, A, { cycleLabel: "Next", assessmentType: "regular", previousCycleId: cycleId });
  await service.carryOver(USER_A, A, { cycleId: cycle.id });
  const rows = (await service.listAssessments(USER_A, A, cycle.id)).assessments.filter(r => ["직접","사진"].includes(r.fields.hazard ?? ""));
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    const { assessment } = await service.updateAssessment(USER_A, A, { assessmentId: row.id, fields: { owner: "", due: "" } });
    expect(row.firstTime).toBe(true);
    expect(assessment.manualAssignment).toBe(true);
    await expect(service.updateAssessment(USER_A,A,{ assessmentId: row.id, fields: {owner:"B"}, bulkAssignment:true, expectedAssignment:{owner:"",due:""} })).rejects.toMatchObject({status:409});
  }
});
