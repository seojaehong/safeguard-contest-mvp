// 회의자료 PPT 내려받기 — 원장 → 스냅숏 → 작업자 pptx.meeting → 산출물·서명 URL. 합성 값만 쓴다.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, fieldsOf } from "@/lib/risk-v0/ledger-service";
import type { AssessmentRow } from "@/lib/risk-v0/ledger-store";
import { compareRevisions } from "@/lib/risk-v0/compare";
import { buildMeetingSnapshot } from "@/lib/risk-v0/meeting-snapshot";
import { meetingHead, implementationResults, sharedMeasures, withActionResults, ledgerRowToV0Row } from "@/lib/risk-v0/meeting-export";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

const USER_A = "00000000-0000-4000-8000-0000000000aa";
const USER_B = "00000000-0000-4000-8000-0000000000bb";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const ORG_B = "00000000-0000-4000-8000-00000000b001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const SITE_B = "00000000-0000-4000-8000-00000000b002";
const A = { organizationId: ORG_A, siteId: SITE_A };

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
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID, today: () => "2027-04-10" });
  const api = (userId: string, method: string, path: string, body: unknown = {}, query = "") =>
    handleLedgerApi(service, userId, { method, segments: path.split("/"), query: new URLSearchParams(query), body });
  return { mem, ledger, api, jobs };
}

async function cycleWithRows(ctx: ReturnType<typeof setup>, label: string, hazards: string[], previousCycleId?: string) {
  const res = await ctx.api(USER_A, "POST", "cycles", { ...A, cycleLabel: label, assessmentType: "regular", ...(previousCycleId ? { previousCycleId } : {}) });
  const id = (res.body.cycle as { id: string }).id;
  for (const hazard of hazards) {
    const added = await ctx.api(USER_A, "POST", "assessments", { ...A, cycleId: id, fields: { hazard, controlMeasure: `${hazard} 대책`, owner: "합성 담당" } });
    expect(added.status).toBe(201);
  }
  return id;
}

async function confirm(ctx: ReturnType<typeof setup>, cycleId: string) {
  const res = await ctx.api(USER_A, "POST", "confirm", { ...A, cycleId, measuresCompletedOn: "2026-11-20", confirmedByName: "합성 확정자", overrideReason: "합성: 참여·공유 기록 생략" });
  expect(res.status).toBe(200);
}

type Uploaded = { kind: string; snapshot: { kind: string; site: string; cycle: string; status: { label: string; version?: number }; prior: { id: string; hazard: string }[]; hazards: { id: string; situation: string }[] } };

describe("회의자료 PPT 내려받기(POST meeting-exports)", () => {
  it.each(["final", "broadcast"] as const)("안내서 60쪽 %s 전체 바이트 비교 · 전파본만 미정 행 대책 추가", async kind => {
    const ctx = setup();
    const cycleId = await cycleWithRows(ctx, "이번 회차", ["끼임", "추락"]);
    const [first, second] = ctx.ledger.tables.assessments;
    first.acceptable = "unacceptable";
    first.anchor_sha256 = "b".repeat(64);
    first.anchor_sheet = "평가표";
    first.anchor_row = 2;
    const post = (path: string, body: Record<string, unknown>) =>
      ctx.api(USER_A, "POST", path, { ...A, cycleId, ...body });
    expect((await post("decisions", { meetingKind: "final", meetingOn: "2026-12-09", assessmentId: first.id,
      status: "adopted", decision: "덮개 점검", basis: "현장 확인", confirmedByName: "합성 담당" })).status).toBe(201);
    for (const [heldAt, participantCount] of [["2026-12-08", 4], ["2026-12-12", 0]] as const) {
      expect((await post("participation", { method: "site_walkthrough", stage: "control_planning", heldAt,
        participantRoles: "운전원", participantCount, workerRepParticipated: participantCount === 0 })).status).toBe(201);
    }
    await confirm(ctx, cycleId);
    first.hazard_id = "11111111-0000-4000-8000-000000000001";
    second.hazard_id = "22222222-0000-4000-8000-000000000002";
    expect((await post("meeting-exports", { kind })).status).toBe(201);
    const job = ctx.jobs.at(-1)!;
    expect(job.op).toBe(kind === "broadcast" ? "pptx.broadcast" : "pptx.meeting");
    if (kind === "broadcast") {
      const cycle = ctx.ledger.tables.cycles.find(row => row.id === cycleId)!;
      const legacy = buildMeetingSnapshot({ ...meetingHead(cycle, "final", "사업장"), prevRows: [],
        rows: [first, second].map(row => ledgerRowToV0Row(row, fieldsOf(row), null)) });
      expect(Buffer.from(JSON.stringify(legacy))).toEqual(readFileSync(new URL("./fixtures/meeting-ee5c56f0/broadcast.json", import.meta.url)));
    }
    // MOEL guide p. 60: version the expanded broadcast, retain both original fixtures.
    const master = readFileSync(new URL(kind === "final" ? "./fixtures/meeting-ee5c56f0/final.json"
      : "./fixtures/meeting-guide-261214/broadcast.json", import.meta.url));
    expect(Buffer.from(JSON.stringify(job.args?.snapshot), "utf8")).toEqual(master);
  });

  it("회의 전 검토안 — 이번 회차 행 + 전 회차 행, 입력 파일 없이 작업자 pptx.meeting, 산출물 meeting_pptx", async () => {
    const ctx = setup();
    const c1 = await cycleWithRows(ctx, "2026-10 정기", ["합성 추락", "합성 끼임"]);
    await confirm(ctx, c1);
    const c2 = await cycleWithRows(ctx, "2026-11 정기", ["합성 추락", "합성 부딪힘", "합성 넘어짐"], c1);

    const res = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId: c2, kind: "pre", siteName: "합성 현장" });
    expect(res.status).toBe(201);
    const job = ctx.jobs.find((j) => j.op === "pptx.meeting")!;
    expect(job.inputUrl).toBeUndefined();
    expect(job.outputUrl).toBeTruthy();
    expect(job.args?.kind).toBe("pre");

    const body = res.body as unknown as { download: { url: string }; artifact: { id: string; edition: string }; slides: unknown[] };
    const uploaded = JSON.parse(new TextDecoder().decode(ctx.mem.get(body.download.url))) as Uploaded;
    expect(uploaded.snapshot.kind).toBe("pre");
    expect(uploaded.snapshot.site).toBe("합성 현장");
    expect(uploaded.snapshot.cycle).toBe("2026-11 정기");
    expect(uploaded.snapshot.status).toEqual({ label: "초안" });
    expect(uploaded.snapshot.hazards.map((h) => h.situation).sort()).toEqual(["합성 넘어짐", "합성 부딪힘", "합성 추락"]);
    expect(uploaded.snapshot.prior.map((p) => p.hazard).sort()).toEqual(["합성 끼임", "합성 추락"]);
    expect(body.slides).toHaveLength(1);

    const artifacts = ctx.ledger.tables.artifacts.filter((a) => a.kind === "meeting_pptx");
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].cycle_id).toBe(c2);
    expect(body.artifact.edition).toContain("회의 전");
  });

  it("회의 후 확정본은 확정 회차에서만 — 초안이면 409, 확정이면 「확정 vN」", async () => {
    const ctx = setup();
    const draft = await cycleWithRows(ctx, "초안 회차", ["합성 감전"]);
    const refused = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId: draft, kind: "final" });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("NOT_CONFIRMED");
    expect(ctx.jobs.some((j) => j.op === "pptx.meeting")).toBe(false);

    await confirm(ctx, draft);
    const ok = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId: draft, kind: "final" });
    expect(ok.status).toBe(201);
    const uploaded = JSON.parse(new TextDecoder().decode(ctx.mem.get((ok.body as unknown as { download: { url: string } }).download.url))) as Uploaded;
    expect(uploaded.snapshot.status.label).toBe("확정");
    expect(uploaded.snapshot.prior).toEqual([]);
  });

  it("회의 결과 전파본(broadcast)도 확정 회차에서만 — 확정본 스냅숏을 작업자 pptx.broadcast 로, 산출물 kind other·template broadcast", async () => {
    const ctx = setup();
    const draft = await cycleWithRows(ctx, "전파 회차", ["합성 감전"]);
    const refused = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId: draft, kind: "broadcast" });
    expect(refused.status).toBe(409);
    expect(ctx.jobs.some((j) => j.op === "pptx.broadcast")).toBe(false);

    await confirm(ctx, draft);
    const ok = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId: draft, kind: "broadcast", siteName: "합성 현장" });
    expect(ok.status).toBe(201);
    const job = ctx.jobs.find((j) => j.op === "pptx.broadcast")!;
    expect(job.inputUrl).toBeUndefined();
    const snap = job.args?.snapshot as { kind: string; status: { label: string } };
    expect(snap.kind).toBe("final");
    expect(snap.status.label).toBe("확정");
    expect((ok.body as unknown as { artifact: { edition: string } }).artifact.edition).toContain("결과 전파본");
  });

  it("kind 는 pre·final·broadcast 만 — 그 밖은 400", async () => {
    const ctx = setup();
    const c = await cycleWithRows(ctx, "x", ["합성"]);
    const res = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId: c, kind: "tbm" });
    expect(res.status).toBe(400);
  });

  it("평가 행이 없으면 422(빈 덱을 만들지 않는다)", async () => {
    const ctx = setup();
    const c = await cycleWithRows(ctx, "빈 회차", []);
    const res = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId: c, kind: "pre" });
    expect(res.status).toBe(422);
    expect(ctx.jobs.some((j) => j.op === "pptx.meeting")).toBe(false);
  });

  it("남의 조직 → 403", async () => {
    const ctx = setup();
    const c = await cycleWithRows(ctx, "x", ["합성"]);
    const res = await ctx.api(USER_B, "POST", "meeting-exports", { ...A, cycleId: c, kind: "pre" });
    expect(res.status).toBe(403);
  });

  it("표시 번호(PR C2) — 두 회차가 다 기본 서식이면 엑셀 번호, 전 회차가 올린 서식이면(혼합) 어느 쪽에도 붙이지 않는다", async () => {
    type Numbered = { snapshot: { prior: { displayId?: string }[]; hazards: { displayId?: string }[] } };
    const shown = async (ctx: ReturnType<typeof setup>, cycleId: string) => {
      const res = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId, kind: "pre" });
      expect(res.status).toBe(201);
      const url = (res.body as unknown as { download: { url: string } }).download.url;
      const snap = (JSON.parse(new TextDecoder().decode(ctx.mem.get(url))) as Numbered).snapshot;
      return { prior: snap.prior.map((p) => p.displayId), hazards: snap.hazards.map((h) => h.displayId) };
    };

    const std = setup();
    const s1 = await cycleWithRows(std, "2026-10 정기", ["합성 추락", "합성 끼임"]);
    await confirm(std, s1);
    const s2 = await cycleWithRows(std, "2026-11 정기", ["합성 추락", "합성 부딪힘", "합성 넘어짐"], s1);
    expect(await shown(std, s2)).toEqual({ prior: ["1", "2"], hazards: ["1", "2", "3"] });

    const mixed = setup();
    const m1 = await cycleWithRows(mixed, "2026-10 정기", ["합성 추락"]);
    (mixed.ledger.tables.bindings as unknown[]).push({ id: "b-1", organization_id: ORG_A, site_id: SITE_A, cycle_id: m1 });
    await confirm(mixed, m1);
    const m2 = await cycleWithRows(mixed, "2026-11 정기", ["합성 추락", "합성 부딪힘"], m1);
    expect(await shown(mixed, m2)).toEqual({ prior: [undefined], hazards: [undefined, undefined] });
  });
});

describe("ledgerRowToV0Row — 원장 행 → 스냅숏 입력 행", () => {
  const base: AssessmentRow = {
    id: "00000000-0000-4000-8000-0000000000r1",
    organization_id: ORG_A,
    site_id: SITE_A,
    cycle_id: "c",
    hazard_id: null,
    scale_id: null,
    source_file_id: null,
    anchor_sha256: null,
    anchor_sheet: null,
    anchor_row: null,
    anchor_cell: null,
    raw_values: {},
    display_order: null,
    location: "",
    process: "",
    task: "",
    equipment: "",
    hazard_category: "",
    cause: "",
    accident_type: "",
    hazard_text: "",
    current_controls: "",
    method: "",
    acceptable: "unknown",
    residual_raw: null
  };

  it("서식 원문 「높음 (6)」 은 숫자로 바꾸지 않고, 숫자는 숫자 그대로", () => {
    const text = ledgerRowToV0Row({ ...base, raw_values: { scale: { likelihood: "높음 (6)", severity: "중" } } }, { hazard: "합성" }, "kras_5x4");
    expect(text.raw).toEqual({ likelihood: "높음 (6)", severity: "중", riskLevel: undefined });
    const num = ledgerRowToV0Row({ ...base, raw_values: { scale: { likelihood: 3, severity: 4, residualLikelihood: 1 } } }, { hazard: "합성" }, "safeclaw_5x5");
    expect(num.raw).toMatchObject({ likelihood: 3, severity: 4 });
    expect(num.residualRaw).toMatchObject({ likelihood: 1 });
    expect(num.scaleId).toBe("safeclaw_5x5");
  });

  it("초안 행 — 원본 앵커가 있으면 앵커로, 없으면(사람이 더한 행) 원장 행 id 로 가린다", () => {
    const anchored = ledgerRowToV0Row({ ...base, anchor_sha256: "a".repeat(64), anchor_sheet: "합성", anchor_row: 7, anchor_cell: "B7" }, {}, null);
    expect(anchored.hazardId).toBeUndefined();
    expect(anchored.sourceAnchor).toEqual({ fileSha256: "a".repeat(64), sheet: "합성", row: 7, cell: "B7" });
    const manual = ledgerRowToV0Row(base, {}, null);
    expect(manual.hazardId).toBe("추가-00000000");
    expect(manual.scaleId).toBe("none");
    // 확정 위험요인 id(uuid)는 덱에 앞 8자리로 — 전 회차·이번 회차가 같은 규칙이라 짝이 유지된다
    const uuid = "1a2b3c4d-0000-4000-8000-000000000001";
    const issued = ledgerRowToV0Row({ ...base, hazard_id: uuid, anchor_sha256: "a".repeat(64), anchor_sheet: "합성", anchor_row: 7 }, {}, null);
    expect(issued.hazardId).toBe("1a2b3c4d");
    expect(ledgerRowToV0Row({ ...base, id: "other", hazard_id: uuid }, {}, null).hazardId).toBe(issued.hazardId);
  });
});

it.each(["broadcast", "tbm", "education"])("안내서 58~61쪽 %s는 허용·미정도 이번 대책과 이행 결과, 문자 수준을 전달한다", async kind => {
  const ctx = setup();
  const cycleId = await cycleWithRows(ctx, "합성 전파", ["접촉", "낙상"]);
  const [first] = ctx.ledger.tables.assessments;
  first.acceptable = "acceptable";
  first.raw_values = { scale: { riskLevel: "상" }, extra: { controlMeasure: "통로 분리", completedDate: "2027-01-03", interimMeasure: "통행 제한" } };
  expect((await ctx.api(USER_A, "POST", "actions", { ...A, assessmentId: first.id, measure: "울타리 보강" })).status).toBe(201);
  await confirm(ctx, cycleId);
  const path = kind === "broadcast" ? "meeting-exports" : kind + "-exports";
  const response = await ctx.api(USER_A, "POST", path, { ...A, cycleId, kind, workDate: "2027-01-05", educationDate: "2027-01-05", course: "regular" });
  expect(response.status).toBe(201);
  const snapshot = ctx.jobs.at(-1)?.args?.snapshot as {
    actions?: { measure: string }[]; hazards?: { measures: string[] }[]; tasks?: { hazards: { measures: string[] }[] }[];
  };
  const text = kind === "broadcast" ? snapshot.actions?.map(a => a.measure).join(" ")
    : (snapshot.tasks?.flatMap(t => t.hazards) ?? snapshot.hazards)?.flatMap(h => h.measures).join(" ");
  for (const part of ["통로 분리", "통행 제한", "울타리 보강", "예정", "2027-01-03", "위험성 상", "낙상 대책"]) expect(text).toContain(part);
  expect(text).not.toContain("효과 확인");
});

it("안내서 55·60쪽 조치만 등록한 예정·실행·효과 확인과 비교 분리", async () => {
  const ctx = setup();
  await cycleWithRows(ctx, "봄", ["접촉"]);
  const [source] = ctx.ledger.tables.assessments;
  source.raw_values = { scale: { likelihood: 3, severity: 2, residualRiskLevel: "하" } };
  source.acceptable = "unacceptable";
  const row = ledgerRowToV0Row(source, { hazard: "접촉" }, "kosha_3x3_v1");
  await ctx.api(USER_A, "POST", "actions", { ...A, assessmentId: source.id, measure: "시설 보수", owner: "시설팀", dueOn: "2027-04-12" });
  const [action] = ctx.ledger.tables.actions;
  const input = { kind: "final", broadcast: true, site: "현장", cycle: "봄", basisDate: "2027-04-10", status: { label: "확정", version: 1 }, prevRows: [row] } as const;
  const snap = (rows: typeof row[]) => buildMeetingSnapshot({ ...input, prevRows: [row], rows });
  expect(snap([row]).actions).toEqual([]);
  expect(snap([row]).deferred).toHaveLength(1);
  const current = () => withActionResults([row], [source], [action]);
  expect(compareRevisions([row],current())[0].kind).toBe("unchanged");
  expect(implementationResults(current()[0])).toEqual([]);
  expect(sharedMeasures(current()[0]).join(" ")).toContain("위험성 6");
  expect(snap(current()).actions?.[0]).toMatchObject({ owner: "시설팀", due: "2027-04-12", measure: expect.stringContaining("시설 보수") });
  expect(snap(current()).deferred).toEqual([]);
  action.status = "evidence_submitted";
  expect(implementationResults(current()[0]).join(" ")).toContain("증빙");
  action.status = "effect_verified";
  action.effect_checked_by = "반장";
  expect(snap(current()).actions?.[0]).toMatchObject({ verifier: "반장" });
  expect(implementationResults(current()[0]).join(" ")).toContain("효과 확인");
});

it("안내서 37·60쪽 OPS 판단은 현재 척도에만 표시하고 빈 라벨은 생략", async () => {
  const ctx = setup();
  await cycleWithRows(ctx, "봄", ["접촉"]);
  const [source] = ctx.ledger.tables.assessments;
  source.raw_values = { ops: { needsImprovement: "yes" }, scale: { residualRiskLevel: " " } };
  const render = (key: string) => sharedMeasures(ledgerRowToV0Row(source, { hazard: "접촉" }, key)).join(" ");
  expect(render("direct_v1")).toContain("추가 개선 필요");
  expect(render("three_level_v1")).not.toMatch(/추가 개선|이행 결과|개선 후/);
  source.acceptable = "acceptable";
  source.raw_values = {};
  expect(render("direct_v1")).toContain("허용 가능");
});
