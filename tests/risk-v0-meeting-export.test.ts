// 회의자료 PPT 내려받기 — 원장 → 스냅숏 → 작업자 pptx.meeting → 산출물·서명 URL. 합성 값만 쓴다.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import JSZip from "jszip";
import type { MeetingSnapshot } from "@/lib/risk-v0/office-contract";
import { describe, expect, it } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { createClient } from "@supabase/supabase-js";
import { supabaseLedgerStore, type AssessmentRow } from "@/lib/risk-v0/ledger-store";
import { ledgerRowToV0Row } from "@/lib/risk-v0/meeting-export";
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
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const { url } = res.body.download as { url: string };
  return (JSON.parse(new TextDecoder().decode(ctx.mem.get(url))) as { snapshot: MeetingSnapshot }).snapshot;
}

async function factsFixture() {
  const ctx = setup();
  const cycleId = await cycleWithRows(ctx, "이번 회차", []);
  const post = (path: string, body: Record<string, unknown>) =>
    ctx.api(USER_A, "POST", path, { ...A, cycleId, ...body });
  await post("assessments", { fields: { hazard: "끼임", controlMeasure: "덮개 설치", owner: "설비팀", due: "2026-12-31" } });
  const row = ctx.ledger.tables.assessments[0];
  row.acceptable = "unacceptable";
  row.anchor_sha256 = "b".repeat(64);
  row.anchor_sheet = "평가표";
  row.anchor_row = 2;
  const attend = (extra: Record<string, unknown>) => post("participation", {
    method: "site_walkthrough", stage: "control_planning", heldAt: "2026-12-08T15:00:00Z",
    participantRoles: "근로자대표, 운전원", participantCount: 4, ...extra
  });
  const decide = (extra: Record<string, unknown>) => post("decisions", {
    meetingKind: "final", assessmentId: row.id, status: "adopted", decision: "덮개 점검", basis: "현장 확인",
    confirmedByName: "합성 담당", ...extra
  });
  return { ctx, cycleId, row, post, attend, decide };
}

describe("D-1 발행 스냅숏", () => {
  it("Supabase reads every scoped page and restarts if an append shifts the offset", async () => {
    const cycleId = randomUUID();
    const reads: URL[] = [];
    let total = 1001;
    let serverLimit = 500;
    let appendDuringRead = false;
    const client = createClient("https://fixture.invalid", "synthetic", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        reads.push(url);
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Number(url.searchParams.get("limit"));
        if (appendDuringRead && offset > 0) {
          total++;
          appendDuringRead = false;
        }
        expect(offset).toBeLessThan(total);
        const size = Math.min(serverLimit, limit, total - offset);
        const exact = new Headers(init?.headers).get("prefer")?.includes("count=exact");
        return Response.json(Array.from({ length: size }, (_, i) => ({ id: String(offset + i), meeting_kind: "final" })), {
          headers: { "Content-Range": `${offset}-${offset + size - 1}/${exact ? total : "*"}` }
        });
      } }
    });
    const store = supabaseLedgerStore(client);
    const result = await store.listParticipation(A, cycleId);
    expect(result).toHaveLength(1001);
    expect(result.at(-1)).toEqual({ id: "1000", meeting_kind: "final" });
    expect(reads.map(url => url.searchParams.get("offset"))).toEqual(["0", "500", "1000"]);
    for (const url of reads) {
      expect(url.searchParams.get("cycle_id")).toBe(`eq.${cycleId}`);
      expect(url.searchParams.get("site_id")).toBe(`eq.${SITE_A}`);
      expect(url.searchParams.get("organization_id")).toBe(`eq.${ORG_A}`);
      expect(url.searchParams.get("order")).toBe("held_at.asc,id.asc");
    }
    total = 1000;
    reads.length = 0;
    expect(await store.listParticipation(A, cycleId)).toHaveLength(total);
    expect(reads).toHaveLength(2);
    serverLimit = 250;
    reads.length = 0;
    expect(await store.listParticipation(A, cycleId)).toHaveLength(total);
    expect(reads).toHaveLength(4);
    reads.length = 0;
    appendDuringRead = true;
    expect(await store.listParticipation(A, cycleId)).toHaveLength(1001);
    expect(reads.map(url => url.searchParams.get("offset"))).toEqual(["0", "250", "0", "250", "500", "750", "1000"]);
  });

  it("omits the column on legacy POSTs and writes it only for an explicit kind", async () => {
    const { ctx, attend } = await factsFixture();
    const writes: Record<string, unknown>[] = [];
    let legacy = true;
    const client = createClient("https://fixture.invalid", "synthetic", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (_url, init) => {
        const row: Record<string, unknown> = JSON.parse(String(init?.body));
        writes.push(row);
        if (legacy && "meeting_kind" in row) {
          return Response.json({ code: "PGRST204", message: "unknown column meeting_kind" }, { status: 400 });
        }
        return Response.json(row, { status: 201 });
      } }
    });
    ctx.ledger.store.insertParticipation = supabaseLedgerStore(client).insertParticipation;
    for (const body of [{}, { meetingKind: null }]) expect((await attend(body)).status).toBe(201);
    expect(writes).toHaveLength(2);
    for (const row of writes) expect(row).not.toHaveProperty("meeting_kind");
    legacy = false;
    for (const kind of ["pre", "final"]) {
      expect((await attend({ meetingKind: kind })).status).toBe(201);
      expect(writes.at(-1)).toMatchObject({ meeting_kind: kind, site_id: SITE_A, organization_id: ORG_A });
    }
  });

  it("참석 종류는 선택 입력이며 pre·final·null만 저장한다", async () => {
    const { ctx, attend } = await factsFixture();
    for (const kind of [undefined, null, "pre", "final"]) {
      const result = await attend(kind === undefined ? {} : { meetingKind: kind });
      expect(result.status).toBe(201);
      expect(result.body.participation).toMatchObject({ meeting_kind: kind ?? null });
    }
    for (const kind of ["", "FINAL", "other", 1, {}]) expect((await attend({ meetingKind: kind })).status).toBe(400);
    expect(ctx.ledger.tables.participation).toHaveLength(4);
  });

  it.each([
    [false, false, false], [false, null, null], [null, null, null], [null, true, true], [true, false, true]
  ])("같은 날 참석 합산, 대표 참여 %s + %s → %s", async (first, second, expected) => {
    const { ctx, cycleId, attend } = await factsFixture();
    await confirm(ctx, cycleId);
    for (const meetingKind of [null, "pre"]) {
      await attend({ meetingKind, method: "other", methodDetail: "확정 회의", participantRoles: "제외", heldAt: "2026-12-31" });
    }
    await attend({ meetingKind: "final", workerRepParticipated: first });
    await attend({ meetingKind: "final", method: "interview", participantRoles: "운전원, 설비팀", participantCount: 2, workerRepParticipated: second });
    const other = await cycleWithRows(ctx, "다른 회차", []);
    await attend({ cycleId: other, meetingKind: "final", participantRoles: "다른 현장", workerRepParticipated: true });
    for (const held_at of ["not-a-date", "0", "2026-02-30T12:00:00Z"]) {
      ctx.ledger.tables.participation.push({ ...ctx.ledger.tables.participation[2], id: randomUUID(), held_at, worker_rep_participated: true });
    }
    const snap = await exportSnapshot(ctx, cycleId, "final");
    expect(snap.actualMeetingDate).toBe("2026-12-09");
    expect(snap.attendees).toEqual({
      actual: [{ role: "근로자대표, 설비팀, 운전원", participantCount: 6 }], workerRepresentativeParticipated: expected
    });
    if (expected === null) expect(JSON.stringify(snap)).not.toMatch(/예|아니오/u);
  });

  it.each(["final", "broadcast"] as const)("%s uses the latest Korean day in either order and only attendance on that day", async kind => {
    const { ctx, cycleId, attend, decide } = await factsFixture();
    await attend({ meetingKind: "final", heldAt: "2026-12-11T15:00:00Z", participantCount: 0, participantRoles: "정비원", workerRepParticipated: false });
    await attend({ meetingKind: "final", heldAt: "2026-12-11T14:59:59.999Z", participantRoles: "이전 참석", workerRepParticipated: true });
    ctx.ledger.tables.participation[0].held_at = "2026-12-11 15:00:00+00";
    await decide({ meetingOn: "2026-12-01" });
    await decide({ meetingOn: "2026-12-12" });
    await decide({ meetingKind: "pre", meetingOn: "2026-12-31" });
    await confirm(ctx, cycleId);
    for (let i = 0; i < 2; i++) {
      const snap = await exportSnapshot(ctx, cycleId, kind);
      expect(snap.actualMeetingDate).toBe("2026-12-12");
      expect(snap.attendees).toEqual({ actual: [{ participantCount: 0, role: "정비원" }], workerRepresentativeParticipated: false });
      ctx.ledger.tables.participation.reverse();
      ctx.ledger.tables.decisions.reverse();
    }
  });

  it.each(["final", "broadcast"] as const)("%s 별도 기록 없는 일반 회차는 master의 행 대책·판정·담당·기한·앵커", async kind => {
    const { ctx, cycleId } = await factsFixture();
    await confirm(ctx, cycleId);
    const snap = await exportSnapshot(ctx, cycleId, kind);
    const id = snap.hazards[0].id;
    const anchors = ["bbbbbbbbbbbb:평가표!R2"];
    expect(snap.decisions).toEqual([{ id, targetIds: [id], decision: "허용 불가", anchors }]);
    expect(snap.actions).toEqual([{ id, targetId: id, hazard: "끼임", measure: "덮개 설치", owner: "설비팀", due: "2026-12-31", anchors }]);
    expect(snap.deferred).toEqual([]);
    expect(snap.actualMeetingDate).toBe("미기재");
    expect(snap.attendees).toEqual({ actual: [], workerRepresentativeParticipated: null });
    expect(JSON.stringify(snap)).not.toMatch(/예|아니오/u);
  });

  it.each(["final", "broadcast"] as const)("%s keeps master list bytes with saved decisions, orphan targets and separate actions", async kind => {
    const { ctx, cycleId, row, post, decide, attend } = await factsFixture();
    await decide({ status: "rejected", meetingOn: "2026-12-12" });
    await decide({ status: "deferred", assessmentId: null });
    await decide({ decision: "누락 행 결정" });
    ctx.ledger.tables.decisions.at(-1)!.assessment_id = randomUUID();
    await attend({ meetingKind: "final" });
    expect((await post("actions", { assessmentId: row.id, measure: "별도 조치", owner: "정비팀" })).status).toBe(201);
    ctx.ledger.tables.actions[0].assessment_id = randomUUID();
    ctx.ledger.tables.actions[0].status = "effect_verified";
    await confirm(ctx, cycleId);
    ctx.ledger.store.listActions = async () => { throw new Error("unexpected action lookup"); };
    const snap = await exportSnapshot(ctx, cycleId, kind);
    const id = snap.hazards[0].id;
    const anchors = ["bbbbbbbbbbbb:평가표!R2"];
    expect(JSON.stringify([snap.decisions, snap.actions, snap.deferred])).toBe(JSON.stringify([
      [{ id, targetIds: [id], decision: "허용 불가", anchors }],
      [{ id, targetId: id, hazard: "끼임", measure: "덮개 설치", owner: "설비팀", due: "2026-12-31", anchors }],
      []
    ]));
    expect(snap.actualMeetingDate).toBe("2026-12-12");
    expect(snap.attendees).toEqual({ actual: [], workerRepresentativeParticipated: null });
  });
});

type RenderDeck = (snapshot: MeetingSnapshot, options: { design: "editorial" }) => Promise<{
  ok: boolean; bytes: Uint8Array; errors?: string[]; slides: { code: string; no: number }[]
}>;
const engine = process.env.D1_ENGINE_ROOT ?? resolve("../llg-d1");
const engineFolder = resolve(engine, "src/lib/office/pptx");
const localDeck = describe.skipIf(!process.env.D1_ENGINE_ROOT && !existsSync(resolve(engineFolder, "meeting.ts")));

async function slides(snapshot: MeetingSnapshot, broadcast = false) {
  const render: RenderDeck = broadcast
    ? (await import(/* @vite-ignore */ resolve(engineFolder, "broadcast.ts"))).makeBroadcastPptx
    : (await import(/* @vite-ignore */ resolve(engineFolder, "meeting.ts"))).makeMeetingPptx;
  const result = await render(snapshot, { design: "editorial" });
  expect(result.ok, result.errors?.join(", ")).toBe(true);
  const zip = await JSZip.loadAsync(result.bytes);
  return Promise.all(result.slides.map(async ({ code, no }) => {
    const xml = await zip.file(`ppt/slides/slide${no}.xml`)!.async("string");
    const text = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/gu)].map(match => match[1]).join(" ");
    return { code, text };
  }));
}

localDeck("D-1 local engine slide bodies", () => {
  it.each([
    [true, "운전원", "예"], [false, "근로자대표", "아니오"], [null, "근로자대표", "미확인"]
  ] as const)("F2 prints the saved representative flag %s and sums four on the actual meeting day", async (flag, role, label) => {
    const { ctx, cycleId, attend, decide } = await factsFixture();
    await decide({ meetingOn: "2026-12-09" });
    await attend({ meetingKind: "final", heldAt: "2026-12-08", participantRoles: "이전 참석", workerRepParticipated: true });
    for (const participantCount of [1, 3]) {
      await attend({ meetingKind: "final", participantRoles: role, participantCount, workerRepParticipated: flag });
    }
    await confirm(ctx, cycleId);
    const pages = await slides(await exportSnapshot(ctx, cycleId, "final"));
    expect(pages.find(p => p.code === "F1")?.text).toContain("2026-12-09");
    const f2 = pages.find(p => p.code === "F2")!.text;
    expect(f2).toContain("실제 참석 4명");
    expect(f2).toContain(role);
    expect(f2).not.toContain("이전 참석");
    expect(f2.match(/근로자대표 참여: (예|아니오|미확인)/gu)).toEqual([`근로자대표 참여: ${label}`]);
  }, 30_000);

  it("P9 prints the unclassified measure on its hazard row and keeps the decision count", async () => {
    const { ctx, cycleId } = await factsFixture();
    const snapshot = await exportSnapshot(ctx, cycleId, "pre");
    expect(snapshot.questions).toEqual([]);
    const pages = await slides(snapshot);
    const p9 = pages.filter(p => p.code === "P9");
    expect(p9.find(p => p.text.includes("이번 회차 위험과 대책"))?.text).toMatch(/끼임.*덮개 설치.*설비팀.*2026-12-31/u);
    expect(p9.find(p => !p.text.includes("이번 회차 위험과 대책"))?.text).toContain("결정 필요 사항 없음");
  }, 30_000);

  it("B1 shows the actual date and B3 preserves the row measure", async () => {
    const { ctx, cycleId, decide } = await factsFixture();
    await decide({ meetingOn: "2026-12-09" });
    await confirm(ctx, cycleId);
    const pages = await slides(await exportSnapshot(ctx, cycleId, "broadcast"), true);
    expect(pages.find(p => p.code === "B1")?.text).toContain("2026-12-09");
    expect(pages.find(p => p.code === "B3")?.text).toContain("덮개 설치");
  }, 30_000);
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
