// 회의자료 PPT 내려받기 — 원장 → 스냅숏 → 작업자 pptx.meeting → 산출물·서명 URL. 합성 값만 쓴다.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import type { AssessmentRow } from "@/lib/risk-v0/ledger-store";
import { ledgerRowToV0Row } from "@/lib/risk-v0/meeting-export";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import JSZip from "jszip";
import type { MeetingSnapshot } from "@/lib/risk-v0/office-contract";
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
  const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, jobs), scopeReader: ledger.reader, newId: randomUUID });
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

async function exportSnapshot(ctx: ReturnType<typeof setup>, cycleId: string, kind: "pre" | "final" | "broadcast") {
  const res = await ctx.api(USER_A, "POST", "meeting-exports", { ...A, cycleId, kind });
  expect(res.status).toBe(201);
  const { url } = res.body.download as { url: string };
  return (JSON.parse(new TextDecoder().decode(ctx.mem.get(url))) as { snapshot: MeetingSnapshot }).snapshot;
}

async function meetingFixture(representative: boolean | null = true, date: string | null = "2026-11-19") {
  const ctx = setup();
  const previous = await cycleWithRows(ctx, "전회", ["전회 위험"]);
  const record = async (path: string, body: Record<string, unknown>) => {
    const result = await ctx.api(USER_A, "POST", path, { ...A, ...body });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
  };
  const attendance = (cycleId: string, heldAt: string, participantRoles: string, rep: boolean | null) =>
    record("participation", { cycleId, heldAt, method: "other", methodDetail: "확정 회의", stage: "risk_determination",
      participantCount: 4, participantRoles, workerRepParticipated: rep });
  await attendance(previous, "2026-11-19", "전회 참석자", true);
  await confirm(ctx, previous);
  const cycleId = await cycleWithRows(ctx, "이번 회차", []);
  await record("assessments", { cycleId, fields: { hazard: "합성 끼임", controlMeasure: "검토할 덮개", owner: "정비 담당", due: "2026-12-11" } });
  const assessmentId = ctx.ledger.tables.assessments.find(row => row.cycle_id === cycleId)!.id;
  await attendance(cycleId, "2026-11-17", "다른 날 참석자", true);
  // At midnight in Seoul the database may return a UTC timestamp on the preceding day.
  await attendance(cycleId, "2026-11-18T15:00:00Z", "운전원", representative);
  await record("participation", { cycleId, heldAt: "2026-11-19", method: "survey", stage: "risk_determination",
    participantCount: 30, participantRoles: "같은 날 설문자", workerRepParticipated: true });
  await record("decisions", { cycleId, assessmentId, meetingKind: "final", meetingOn: "2026-11-17", status: "adopted", decision: "이전 확정 회의", basis: "이전 근거", confirmedByName: "확인자" });
  await record("decisions", { cycleId, assessmentId, meetingKind: "pre", meetingOn: "2026-11-17", status: "adopted", decision: "사전 회의 문장", basis: "사전 근거", confirmedByName: "확인자" });
  await record("decisions", { cycleId, assessmentId, meetingKind: "final", meetingOn: date, status: "adopted", decision: "회의에서 정한 문장", basis: "현장 확인 근거", confirmedByName: "확인자" });
  await record("actions", { assessmentId, measure: "고정식 덮개 설치", owner: "설비 담당", dueOn: "2026-12-21" });
  await confirm(ctx, cycleId);
  return { ctx, cycleId };
}

describe("D-1 원장 사실과 발행 스냅숏", () => {
  it.each([true, false, null])("10. 같은 회의의 역할·인원·대표 참여 %s", async rep => {
    const { ctx, cycleId } = await meetingFixture(rep);
    const { attendees } = await exportSnapshot(ctx, cycleId, "final");
    expect(attendees?.actual).toHaveLength(1);
    expect(attendees?.actual?.[0].role).toBe("운전원");
    expect(attendees?.actual?.[0].name).toContain("4명");
    expect(attendees?.actual?.[0].workerRepresentative).toBe(rep ?? undefined);
    if (rep === null) expect(attendees?.actual?.[0].name).toContain("미확인");
  });

  it("10. 같은 날 구분할 수 없는 참석 기록은 합산하지 않는다", async () => {
    const { ctx, cycleId } = await meetingFixture();
    const saved = ctx.ledger.tables.participation.find(p => p.cycle_id === cycleId && p.participant_roles === "운전원")!;
    ctx.ledger.tables.participation.push({ ...saved, id: randomUUID(), participant_roles: "다른 회의 운전원" });
    expect((await exportSnapshot(ctx, cycleId, "final")).attendees?.actual).toEqual([]);
  });

  it.each(["final", "broadcast"] as const)("11. %s 회의일과 미기재는 기준일과 독립", async kind => {
    for (const date of ["2026-11-19", null]) {
      const { ctx, cycleId } = await meetingFixture(true, date);
      const snap = await exportSnapshot(ctx, cycleId, kind);
      expect(snap.basisDate).toBe("2026-11-20");
      expect(snap.actualMeetingDate).toBe(date ?? "미기재");
      if (!date) expect(snap.attendees?.actual ?? []).toEqual([]);
    }
  });

  it("12. 검토안에 미분류 행 대책·담당·기한", async () => {
    const { ctx, cycleId } = await meetingFixture();
    const snap = await exportSnapshot(ctx, cycleId, "pre");
    const question = snap.questions.find(q => q.targetIds?.includes(snap.hazards[0].id))?.question;
    for (const fact of ["검토할 덮개", "정비 담당", "2026-12-11"]) expect(question).toContain(fact);
    expect(snap.hazards[0].measures).toBeUndefined();
  });

  it.each(["final", "broadcast"] as const)("12. %s 저장 결정·근거·조치를 원래 행에 연결", async kind => {
    const { ctx, cycleId } = await meetingFixture();
    const snap = await exportSnapshot(ctx, cycleId, kind);
    const target = snap.hazards[0].id;
    expect(snap.decisions).toHaveLength(1);
    expect(snap.decisions?.[0]).toMatchObject({ targetIds: [target], decision: "회의에서 정한 문장", reason: "현장 확인 근거" });
    expect(snap.actions).toHaveLength(1);
    expect(snap.actions?.[0]).toMatchObject({ targetId: target, hazard: "합성 끼임", measure: "고정식 덮개 설치", owner: "설비 담당", due: "2026-12-21" });
    expect(snap.deferred ?? []).toEqual([]);
  });
});

const enginePptx = resolve(process.env.D1_ENGINE_ROOT ?? "../../labor-law-guide", "src/lib/office/pptx");
function hasLocalEngine(): boolean {
  if (!["meeting.ts", "broadcast.ts"].every(file => existsSync(resolve(enginePptx, file)))) return false;
  try {
    createRequire(resolve(enginePptx, "meeting.ts")).resolve("pptxgenjs");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") return false;
    throw error;
  }
}

type RenderDeck = (snapshot: MeetingSnapshot) => Promise<{ ok: boolean; bytes: Uint8Array; errors?: string[] }>;

it.skipIf(!hasLocalEngine())(
  "D-1 로컬 엔진의 검토안·확정본·전파본 PPTX 본문", async () => {
    const { makeMeetingPptx } = await import(/* @vite-ignore */ resolve(enginePptx, "meeting.ts")) as { makeMeetingPptx: RenderDeck };
    const { makeBroadcastPptx } = await import(/* @vite-ignore */ resolve(enginePptx, "broadcast.ts")) as { makeBroadcastPptx: RenderDeck };
    const { ctx, cycleId } = await meetingFixture();
    async function body(snapshot: MeetingSnapshot, render: RenderDeck) {
      const result = await render(snapshot);
      expect(result.ok, result.errors?.join(", ")).toBe(true);
      const zip = await JSZip.loadAsync(result.bytes);
      const slides = await Promise.all(zip.file(/^ppt\/slides\/slide\d+\.xml$/).map(file => file.async("string")));
      return slides.join("\n").replace(/<[^>]*>/gu, " ");
    }
    const pre = await body(await exportSnapshot(ctx, cycleId, "pre"), makeMeetingPptx);
    for (const fact of ["검토할 덮개", "정비 담당", "2026-12-11"]) expect(pre).toContain(fact);
    for (const kind of ["final", "broadcast"] as const) {
      const render = kind === "final" ? makeMeetingPptx : makeBroadcastPptx;
      const document = await body(await exportSnapshot(ctx, cycleId, kind), render);
      for (const fact of ["2026-11-19", "고정식 덮개 설치", "설비 담당", "2026-12-21"]) expect(document).toContain(fact);
      if (kind === "final") {
        for (const fact of ["회의에서 정한 문장", "현장 확인 근거", "운전원", "4명", "근로자대표 참여: 예"]) expect(document).toContain(fact);
        expect(document).not.toContain("다른 날 참석자");
      }
      const missing = await meetingFixture(null, null);
      const unknown = await body(await exportSnapshot(missing.ctx, missing.cycleId, kind), render);
      expect(unknown).toContain("미기재");
      expect(unknown).not.toMatch(/(?:실제 회의일|회의)\s+2026-11-20/u);
    }
    for (const rep of [false, null]) {
      const fixture = await meetingFixture(rep);
      const doc = await body(await exportSnapshot(fixture.ctx, fixture.cycleId, "final"), makeMeetingPptx);
      expect(doc).toContain(rep === false ? "근로자대표 참여: 아니오" : "대표 참여 미확인");
    }
  }, 30_000);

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
