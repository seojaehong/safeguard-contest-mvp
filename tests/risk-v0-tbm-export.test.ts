// TBM 카드 PPT 내려받기 — 원장 → TBM 스냅숏 → 작업자 pptx.tbm → 산출물·서명 URL. 합성 값만 쓴다.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RiskTbmJournal, TbmCalendar } from "@/components/RiskTbmJournal";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { ledgerRowToV0Row } from "@/lib/risk-v0/meeting-export";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import type { RiskV0Row } from "@/lib/risk-v0/row";
import { buildTbmSnapshot, EDUCATION_MEASURE_FIT, fitMeasure, TBM_MEASURE_FIT } from "@/lib/risk-v0/tbm-snapshot";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

const USER_A = "00000000-0000-4000-8000-0000000000aa";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const A = { organizationId: ORG_A, siteId: SITE_A };

function row(over: Partial<RiskV0Row>): RiskV0Row {
  return {
    location: "", process: "", task: "", equipment: "", hazardCategory: "", cause: "", accidentType: "", hazard: "", identificationMethod: "",
    workerReported: null, currentControls: "", method: "frequency_severity" as RiskV0Row["method"], scaleId: "none" as RiskV0Row["scaleId"], acceptable: "unknown",
    raw: {}, controlMeasure: "", controlStage: null, legalRequirement: "", interimMeasure: "", owner: "", due: "", completedDate: "", verificationChecker: "",
    verificationDate: "", workerRepConfirmed: null,
    ...over
  } as RiskV0Row;
}

const HEAD = { site: "합성 현장", workDate: "2026-12-02", basisDate: "2026-12-01", cycle: "2026-11 정기", revision: "r1" };

describe("buildTbmSnapshot — 원장 행 → 작업별 TBM 스냅숏", () => {
  it("장소·공정·작업으로 묶고, 위험 원문·원인·사고유형·대책을 그대로 싣는다", () => {
    const s = buildTbmSnapshot({
      ...HEAD,
      rows: [
        row({ hazardId: "h1", location: "1동", process: "하역", task: "지게차 운반", hazard: "후진 중 보행자 부딪힘", cause: "후방 시야 가림", accidentType: "부딪힘", controlMeasure: "유도자 배치", acceptable: "unacceptable", raw: { likelihood: "3", severity: 4 } }),
        row({ hazardId: "h2", location: "1동", process: "하역", task: "지게차 운반", hazard: "적재물 무너짐", currentControls: "랩핑", acceptable: "conditional" }),
        row({ hazardId: "h3", location: "2동", process: "정리", hazard: "사다리 떨어짐", controlMeasure: "사다리 고정", acceptable: "acceptable" })
      ],
      prevRows: []
    });
    expect(s.tasks.map((t) => [t.process, t.place])).toEqual([["하역 · 지게차 운반", "1동"], ["정리", "2동"]]);
    const h1 = s.tasks[0].hazards[0];
    expect(h1).toMatchObject({ id: "h1", situation: "후진 중 보행자 부딪힘", cause: "후방 시야 가림", consequence: "부딪힘", measures: ["유도자 배치"], acceptability: "unacceptable", frequency: 3, severity: 4 });
    // 개선대책이 비면 현재 안전조치를 싣는다(지어 쓰지 않는다)
    expect(s.tasks[0].hazards[1].measures).toEqual(["랩핑"]);
    expect(s.tasks[0].hazards[1].acceptability).toBe("conditional");
    // 전 회차가 없으면 신규·변경 표시를 하지 않는다(전부 「신규」로 칠하지 않음)
    expect(s.tasks[0].hazards.every((h) => h.kind === undefined)).toBe(true);
    // 확인 질문은 원장에 없다 — 싣지 않는다
    expect(s.tasks.every((t) => t.questions === undefined)).toBe(true);
  });

  it("전 회차가 있으면 신규·변경을 표시하고, 허용 여부 unknown 은 비운다, 위험 원문이 빈 행은 뺀다", () => {
    const s = buildTbmSnapshot({
      ...HEAD,
      rows: [
        row({ hazardId: "h1", process: "하역", hazard: "기존 위험", controlMeasure: "대책" }),
        row({ hazardId: "h9", process: "하역", hazard: "새 위험", controlMeasure: "대책" }),
        row({ hazardId: "h8", process: "하역", hazard: "  " })
      ],
      prevRows: [row({ hazardId: "h1", process: "하역", hazard: "기존 위험", controlMeasure: "대책" })]
    });
    const kinds = Object.fromEntries(s.tasks[0].hazards.map((h) => [h.id, h.kind]));
    expect(kinds).toEqual({ h1: "unchanged", h9: "new" });
    expect(s.tasks[0].hazards[0].acceptability).toBeUndefined();
  });

  it("공정·작업·장소가 모두 비면 「작업 미기재」 한 묶음", () => {
    const s = buildTbmSnapshot({ ...HEAD, rows: [row({ hazardId: "h1", hazard: "위험" })], prevRows: [] });
    expect(s.tasks).toHaveLength(1);
    expect(s.tasks[0].process).toBe("작업 미기재");
    expect(s.tasks[0].place).toBeUndefined();
  });
});

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger([{ id: ORG_A, name: "합성 조직 A", owner_id: USER_A }], [{ id: SITE_A, organization_id: ORG_A, name: "합성 사업장 A" }]);
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID });
  const api = (userId: string, method: string, path: string, body: unknown = {}) =>
    handleLedgerApi(service, userId, { method, segments: path.split("/"), query: method === "GET" ? new URLSearchParams(body as Record<string, string>) : new URLSearchParams(), body });
  return { mem, api, jobs };
}

describe("TBM 카드 PPT 내려받기(POST tbm-exports)", () => {
  it("이번 회차 행 → 작업자 pptx.tbm(입력 파일 없음), 산출물 kind other·template tbm, 서명 URL", async () => {
    const ctx = setup();
    const res0 = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2026-11 정기", assessmentType: "regular" });
    const cycleId = (res0.body.cycle as { id: string }).id;
    for (const hazard of ["합성 추락", "합성 끼임"]) {
      const added = await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields: { hazard, process: "합성 공정", controlMeasure: `${hazard} 대책` } });
      expect(added.status).toBe(201);
    }
    const res = await ctx.api(USER_A, "POST", "tbm-exports", { ...A, cycleId, workDate: "2026-12-02", siteName: "합성 현장" });
    expect(res.status).toBe(201);
    const job = ctx.jobs.find((j) => j.op === "pptx.tbm")!;
    expect(job.inputUrl).toBeUndefined();
    const snap = job.args?.snapshot as { site: string; workDate: string; tasks: { process: string; hazards: { situation: string }[] }[] };
    expect(snap.site).toBe("합성 현장");
    expect(snap.workDate).toBe("2026-12-02");
    expect(snap.tasks[0].hazards.map((h) => h.situation)).toEqual(["합성 추락", "합성 끼임"]);
    const body = res.body as unknown as { download: { url: string }; artifact: { edition: string }; picks: unknown[] };
    expect(body.download.url).toBeTruthy();
    expect(body.artifact.edition).toContain("TBM");
    expect(body.picks).toBeTruthy();
  });

  it("작업일 형식이 틀리면 400, 평가 행이 없으면 422", async () => {
    const ctx = setup();
    const res0 = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "빈 회차", assessmentType: "regular" });
    const cycleId = (res0.body.cycle as { id: string }).id;
    expect((await ctx.api(USER_A, "POST", "tbm-exports", { ...A, cycleId, workDate: "12/02" })).status).toBe(400);
    expect((await ctx.api(USER_A, "POST", "tbm-exports", { ...A, cycleId, workDate: "2026-12-02" })).status).toBe(422);
  });
});

describe("위험성평가 교육 교안 PPT 내려받기(POST education-exports)", () => {
  it("이번 회차 위험요인을 한 줄로 펴서 작업자 pptx.education, 교육 종류·교육일을 넘기고 산출물 template education", async () => {
    const ctx = setup();
    const res0 = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "2026-11 정기", assessmentType: "regular" });
    const cycleId = (res0.body.cycle as { id: string }).id;
    for (const [hazard, process] of [["합성 추락", "공정 갑"], ["합성 끼임", "공정 을"]]) {
      await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId, fields: { hazard, process, controlMeasure: `${hazard} 대책` } });
    }
    const res = await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, educationDate: "2026-12-05", course: "hire", siteName: "합성 현장" });
    expect(res.status).toBe(201);
    const job = ctx.jobs.find((j) => j.op === "pptx.education")!;
    expect(job.inputUrl).toBeUndefined();
    const snap = job.args?.snapshot as { site: string; educationDate: string; course: string; hazards: { situation: string }[]; cases?: unknown; quiz?: unknown };
    expect(snap).toMatchObject({ site: "합성 현장", educationDate: "2026-12-05", course: "hire" });
    expect(snap.hazards.map((h) => h.situation)).toEqual(["합성 추락", "합성 끼임"]);
    // 사례·확인 문제는 원장에 없다 — 싣지 않는다(지어 쓰지 않음)
    expect(snap.cases).toBeUndefined();
    expect(snap.quiz).toBeUndefined();
    expect((res.body as unknown as { artifact: { edition: string } }).artifact.edition).toContain("채용 시 교육");
  });

  it("교육 종류·교육일이 틀리면 400, 평가 행이 없으면 422", async () => {
    const ctx = setup();
    const res0 = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: "빈 회차", assessmentType: "regular" });
    const cycleId = (res0.body.cycle as { id: string }).id;
    expect((await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, educationDate: "2026-12-05", course: "x" })).status).toBe(400);
    expect((await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, educationDate: "12/05", course: "regular" })).status).toBe(400);
    expect((await ctx.api(USER_A, "POST", "education-exports", { ...A, cycleId, educationDate: "2026-12-05", course: "regular" })).status).toBe(422);
  });
});

describe("작업 전 안전회의 일지", () => {
  it("한 위험을 알린 일지와 이번 회차 네 항목까지 공유한 일지를 구분한다", async () => {
    const { api } = setup();
    const create = async (label: string) => {
      const response = await api(USER_A, "POST", "cycles", { ...A, cycleLabel: label, assessmentType: "continuous" });
      return (response.body.cycle as { id: string }).id;
    };
    const cycleId = await create("합성 상시 회차");
    const scope = { ...A, cycleId };
    const fields = { process: "합성 운반", task: "상자 이동", hazard: "통로에서 부딪힘" };
    const added = await api(USER_A, "POST", "assessments", { ...scope, fields });
    const rowId = added.body.assessmentId as string;
    const entry = { ...scope, assessmentId: rowId, workDate: "2026-12-01", taskLabel: "합성 운반 · 상자 이동",
      hazard: fields.hazard, principalCount: 2, contractorCount: 1, facilitator: "현장 반장", confirmed: true };
    const findings = async () => ((await api(USER_A, "GET", "quality", scope)).body.findings as { ruleId: string }[]).map((f) => f.ruleId);
    expect(await findings()).toContain("RQ-S02");
    const card = await api(USER_A, "POST", "tbm-exports", { ...scope, workDate: entry.workDate });
    const artifactId = (card.body.artifact as { id: string }).id;
    const history = (await api(USER_A, "GET", "records", scope)).body.tbmCards;
    expect(history).toEqual([expect.objectContaining({ id: artifactId })]);
    expect(await findings()).toContain("RQ-S02");
    const saved = await api(USER_A, "POST", "tbm-logs", { ...entry, artifactId });
    expect(saved.status).toBe(201);
    for (const patch of [{ confirmed: false }, { workDate: "2026-02-30" }, { principalCount: -1 }, { contractorCount: "" },
      { principalCount: 0, contractorCount: 0 }, { facilitator: " " }, { artifactId: randomUUID() }, { artifactId, workDate: "2026-12-02" }, { hazard: "이미 변경된 값" }, { cycleId: await create("다른 회차") }]) {
      expect((await api(USER_A, "POST", "tbm-logs", { ...entry, ...patch })).status).toBeGreaterThanOrEqual(400);
    }
    expect((await api(USER_A, "PATCH", `assessments/${rowId}`, { ...A, fields: { hazard: "수정된 위험" } })).status).toBe(200);
    const records = (await api(USER_A, "GET", "records", scope)).body.sharing as { id: string; method: string; audience: string; method_detail: string; shared_at: string; audience_count: number; note: string }[];
    expect(records).toHaveLength(1);
    expect(new Date(records[0].shared_at).toISOString()).toBe("2026-11-30T15:00:00.000Z");
    const calendarRecord = { ...records[0], shared_at: new Date(records[0].shared_at).toISOString() };
    const render = (month: string) => renderToStaticMarkup(createElement(TbmCalendar, { month, records: [
      calendarRecord, { ...calendarRecord, id: "other", method_detail: "주간 회의", note: "다른 회의 기록" }] }));
    expect(render("2026-12")).toContain("dateTime=\"2026-12-01\">1</time>");
    expect(render("2026-12")).toContain(entry.hazard);
    expect(render("2026-12")).not.toContain("다른 회의 기록");
    expect(render("2026-11")).not.toContain(entry.hazard);
    expect(records[0]).toMatchObject({ method_detail: "작업 전 안전회의 일지", audience_count: 3 });
    expect(records[0]).toMatchObject({ evidence_refs: expect.arrayContaining([expect.stringContaining(artifactId)]) });
    expect(records[0].note).toContain(entry.hazard);
    expect(records[0].note).toContain(entry.taskLabel);
    expect(records[0].note).toContain(entry.facilitator);
    expect(records[0].note).not.toContain("수정된 위험");
    expect(await findings()).toContain("RQ-S02");
    const shared = await api(USER_A, "POST", "tbm-logs", {
      ...entry, hazard: "수정된 위험", resultConfirmed: true
    });
    expect(shared.status).toBe(201);
    expect(await findings()).not.toContain("RQ-S02");
    const both = ((await api(USER_A, "GET", "records", scope)).body.sharing as typeof records)
      .map(r => ({ ...r, shared_at: new Date(r.shared_at).toISOString() }));
    const calendar = renderToStaticMarkup(createElement(TbmCalendar, { month: "2026-12", records: both }));
    expect(calendar).toContain("개별 위험 공유");
    expect(calendar).toContain("네 항목 모두 공유");
    expect(await findings()).toContain("RQ-S01");
  });
});

it("keeps the printed hazard text and disables a changed assessment in an issued card", () => {
  const card = { id: "card", date: "2026-12-12", shownAssessmentIds: ["r1"],
    shownRisks: [{ id: "r1", task: "하역", hazard: "발행 당시 위험" }] };
  const html = renderToStaticMarkup(createElement(RiskTbmJournal, {
    today: card.date, busy: false, records: [], received: card, cards: [],
    rows: [{ id: "r1", fields: { process: "하역", hazard: "수정된 위험" } }],
    onSave: async () => true,
  }));
  expect(html).toMatch(/<option[^>]*disabled[^>]*>하역 — 발행 당시 위험/u);
  expect(html).not.toContain("수정된 위험");
  expect(html).toContain("새 카드를 받아 주세요");
});

describe("대책 칸 맞춤", () => {
  const text = "구내 제한속도를 정해 표지로 알리고 과속을 수시로 단속\n짐은 바닥 가까이 내린 상태로만 주행하도록 운전 수칙에 명시\n운전석을 떠날 때는 포크를 바닥에 내리고 시동키를 뽑음\n운전자는 좌석 안전띠를 매고 운전";
  it("칸을 넘는 대책은 빼고 뺀 수를 적는다", () => {
    expect(fitMeasure(text, TBM_MEASURE_FIT)).toBe("구내 제한속도를 정해 표지로 알리고 과속을 수시로 단속 (외 3가지)");
    const four = "대차를 쓴다.\n함께 든다.\n쉰다.\n알린다.";
    expect(fitMeasure(four, TBM_MEASURE_FIT)).toBe("대차를 쓴다.\n함께 든다. (외 2가지)");
    expect(fitMeasure(four, TBM_MEASURE_FIT, "가".repeat(47))).toBe("대차를 쓴다. (외 3가지)");
  });
  it("사람이 쓴 대책과 기존 안전조치는 TBM 카드에서도 줄이지 않는다", () => {
    const measures = (over: Partial<RiskV0Row>) => buildTbmSnapshot({ ...HEAD, rows: [row({ hazardId: "h1", hazard: "합성 위험", ...over })], prevRows: [], measureFit: TBM_MEASURE_FIT }).tasks[0].hazards[0].measures;
    expect(measures({ controlMeasure: text })).toEqual([text]);
    expect(measures({ controlMeasure: "", currentControls: text, measureLines: true })).toEqual([text]);
    expect(measures({ controlMeasure: text, measureLines: true })[0]).toContain("(외 3가지)");
  });
  it("사람이 고치지 않은 제안 행만 줄일 수 있다고 표시한다", () => {
    const of = (origin: unknown, created_at?: string) => ledgerRowToV0Row({ id: randomUUID(), created_at, method: "frequency_severity", acceptable: "unknown", raw_values: { origin } } as never, { hazard: "합성 위험", controlMeasure: text }, null).measureLines;
    const after = "2026-12-21T13:00:00+00:00";
    expect(of({ kind: "first_time" }, after)).toBe(true);
    // 배포 전에 만든 행과 시각을 모르는 행은 고쳤는지 알 수 없다
    expect(of({ kind: "first_time" }, "2026-12-21T12:59:59+00:00")).toBeUndefined();
    expect(of({ kind: "first_time" })).toBeUndefined();
    expect(of({ kind: "first_time", measureEdited: true }, after)).toBeUndefined();
    expect(of(undefined, after)).toBeUndefined();
  });
  it("줄여도 칸이 줄지 않으면 원문을 둔다", () => {
    const same = `${"가".repeat(66)}\n나`;
    expect(fitMeasure(same, TBM_MEASURE_FIT)).toBe(same);
    const short = "전원 차단\n잠금 조치\n표지 부착\n환기";
    expect(fitMeasure(short, { width: 18, lines: 3 })).toBe("전원 차단\n잠금 조치 (외 2가지)");
  });
  it("칸에 들어가면 그대로 두고, 길어도 첫 대책은 자르지 않는다", () => {
    expect(fitMeasure("대차를 쓴다.\n함께 든다.", TBM_MEASURE_FIT)).toBe("대차를 쓴다.\n함께 든다.");
    const long = "가".repeat(200);
    expect(fitMeasure(long, EDUCATION_MEASURE_FIT)).toBe(long);
    expect(fitMeasure("", TBM_MEASURE_FIT)).toBe("");
  });
});
