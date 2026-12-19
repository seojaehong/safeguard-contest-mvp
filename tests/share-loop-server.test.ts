import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, LedgerServiceError } from "@/lib/risk-v0/ledger-service";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { acknowledge, publicContent, type AckRow, type LinkRecords, type OwnerShares } from "@/lib/risk-v0/share-loop-store";
import type { ShareLoopContent } from "@/lib/risk-v0/share-loop";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

async function setup() {
  const userId = randomUUID();
  const organizationId = randomUUID();
  const siteId = randomUUID();
  const scope = { organizationId, siteId };
  const ledger = memoryLedger([{ id: organizationId, owner_id: userId, name: "회사" }], [{ id: siteId, name: "현장", organization_id: organizationId }]);
  const files = memoryRiskFileStore("http://127.0.0.1:9");
  const jobs: OfficeJobRequest[] = [];
  const link = { id: randomUUID(), token: "a".repeat(64), timing: "after" as const, status: "active", expiresAt: "2026-12-27" };
  const acks: AckRow[] = [];
  let summary: LinkRecords | undefined;
  const shares = {
    requireAgreement: vi.fn(async () => undefined),
    create: vi.fn<OwnerShares["create"]>(async () => link),
    records: async () => summary ? [summary] : [],
    links: async () => [link],
    acks: async (_scope, _cycle, opinionsOnly) => acks.filter(a => !opinionsOnly || a.hazardNote),
    markCandidate: vi.fn(async () => { acks[0].candidate = true; }),
  } satisfies OwnerShares;
  const content: ShareLoopContent = { timing: "after", siteName: "현장", cycleLabel: "정기", items: [] };
  const receive = (displayName: string, hazardNote: string | null, newOrChanged = false) => acknowledge({
    active: async () => ({ ...link, revision: acks.length, content }),
    history: async () => [...acks],
    commit: async (_token, revision, ack, records) => {
      if (revision !== acks.length) return false;
      acks.push({ ...ack, id: randomUUID(), linkId: link.id, candidate: false });
      summary = records;
      return true;
    },
  }, link.token, { displayName, hazardNote, newOrChanged });
  const service = createLedgerService({
    store: ledger.store, scopeReader: ledger.reader, shares, files: files.store, runJob: fakeWorker(files, jobs),
    newId: randomUUID, ownerEmail: "private@example.invalid",
  });
  const { cycle } = await service.createCycle(userId, scope, { cycleLabel: "정기", assessmentType: "regular" });
  const query = { ...scope, cycleId: cycle.id };
  const api = (method: string, path: string, body: object = {}, user = userId) => handleLedgerApi(service, user, {
    method, segments: [path], body: { ...query, ...body }, query: new URLSearchParams(query),
  });
  return { api, receive, shares, jobs, query, acks, link, content, service, userId, scope, ledger };
}

describe("share loop ledger", () => {
  it.each([
    ["2026.12.1", "2026-12-01"],
    ["2026/2/9", "2026-02-09"],
    ["2026-02-30", "-"],
  ])("normalizes the ledger completion date %s for sharing", async (completedDate, result) => {
    const { api, shares } = await setup();
    await api("POST", "assessments", { fields: { hazard: "낙상", completedDate } });
    await api("POST", "share-links", { timing: "after" });
    expect(shares.create.mock.calls[0][2]).toMatchObject({ items: [{ result }] });
  });

  it.each([
    ["yes", "추가 개선 필요"],
    ["no", "추가 개선 불필요"],
  ])("shares the OPS improvement decision %s without exposing who is at risk", async (needsImprovement, riskLevel) => {
    const { api, shares, service, userId, scope, query } = await setup();
    await api("POST", "assessments", { fields: { hazard: "낙상" } });
    const { assessments } = await service.listAssessments(userId, scope, query.cycleId);
    await service.updateAssessment(userId, scope, {
      assessmentId: assessments[0].id, ops: { needsImprovement, who: "내부 정보" },
    });
    await api("POST", "share-links", { timing: "after" });
    const snapshot = shares.create.mock.calls[0][2];
    expect(snapshot).toMatchObject({ items: [{ riskLevel }] });
    expect(JSON.stringify(snapshot)).not.toContain("내부 정보");
  });

  it("uses the latest verification only when every additional measure is verified", async () => {
    const { api, shares, ledger } = await setup();
    await api("POST", "assessments", { fields: { hazard: "낙상", completedDate: "2026-12-01" } });
    for (const measure of ["난간 설치", "덮개 설치"]) {
      expect((await api("POST", "actions", { assessmentId: ledger.tables.assessments[0].id, measure })).status).toBe(201);
    }
    const [first, second] = ledger.tables.actions;
    Object.assign(first, { status: "effect_verified", effect_checked_on: "2026-12-05" });
    Object.assign(second, { status: "redo", effect_checked_on: "2026-12-03" });
    expect((await api("POST", "share-links", { timing: "after" })).status).toBe(201);
    expect(shares.create.mock.calls[0][2]).toMatchObject({ items: [{ controls: "난간 설치 · 덮개 설치", result: "진행 중" }] });
    second.status = "effect_verified";
    await api("POST", "share-links", { timing: "after" });
    expect(shares.create.mock.calls[1][2]).toMatchObject({ items: [{ result: "2026-12-05" }] });
  });

  it("exports counts and rosters from the same replies when a worker joins during export", async () => {
    const { api, receive, jobs, shares, acks } = await setup();
    await api("POST", "assessments", { fields: { hazard: "낙상" } });
    await receive("갑", "난간");
    vi.spyOn(shares, "acks").mockImplementationOnce(async () => {
      await receive("을", "덮개", true);
      return [...acks];
    });
    expect((await api("POST", "standard-exports")).status).toBe(201);
    const spec = jobs.find(job => job.op === "xlsx.make")?.args?.spec as { sheets: { rows: { note: string }[] }[] };
    expect(spec.sheets[5].rows).toMatchObject([{ participants: "2명 · 근로자" }]);
    expect(spec.sheets[6].rows).toMatchObject([{ audience: "근로자 · 2명", newWorkers: "예" }]);
    for (const index of [5, 6]) {
      expect(spec.sheets[index].rows[0].note).toContain("확인 · 갑");
      expect(spec.sheets[index].rows[0].note).toContain("확인 · 을");
    }
  });

  it.each([6, 8])("stores every acknowledgement in a burst of %i workers", async count => {
    const { receive, acks, shares } = await setup();
    const names = Array.from({ length: count }, (_, i) => `worker-${i}`);
    expect(await Promise.all(names.map(name => receive(name, "통로 확인")))).toEqual(names.map(() => true));
    expect(acks.map(ack => ack.displayName).sort()).toEqual(names);
    expect(await shares.records()).toMatchObject([{
      sharing: { audience_count: count }, participation: { participant_count: count },
    }]);
  });

  it("shares only the saved schedule and carries a selected opinion into the following draft as a candidate", async () => {
    const { api, service, userId, scope, query, receive, shares, acks } = await setup();
    await service.updateCycle(userId, scope, {
      cycleId: query.cycleId, conductedFrom: "2026-12-20", conductedTo: "2026-12-21", personInCharge: "내부 담당",
    });
    expect((await api("POST", "share-links", { timing: "before" })).status).toBe(201);
    expect(shares.create.mock.calls[0][2]).toEqual({
      siteName: "현장", cycleLabel: "정기", timing: "before", scheduleText: "2026-12-20 ~ 2026-12-21",
    });
    await receive("갑", "바닥 물기");
    await receive("을", "통로 장애물");
    await api("POST", "share-candidates", { ackId: acks[0].id });
    const { cycle } = await service.createCycle(userId, scope, { cycleLabel: "다음", assessmentType: "regular", previousCycleId: query.cycleId });
    const result = await service.shareLoop(userId, scope, cycle.id, "GET share-candidates", {});
    expect(result).toEqual({ candidates: [{ id: acks[0].id, hazard: "바닥 물기" }] });
    expect((await service.listAssessments(userId, scope, cycle.id)).assessments).toHaveLength(0);
  });

  it("checks owner, cycle and agreement before creating an immutable snapshot", async () => {
    const { api, shares, query } = await setup();
    for (const path of ["share-links", "share-acks", "share-opinions", "share-candidates"]) {
      expect((await api("GET", path, {}, randomUUID())).status).toBe(403);
    }
    expect((await api("POST", "share-links", { timing: "before", cycleId: randomUUID() })).status).toBe(404);
    shares.requireAgreement.mockRejectedValueOnce(new LedgerServiceError(409, "processing_agreement_required", "동의 필요"));
    expect(await api("POST", "share-links", { timing: "before" })).toMatchObject({ status: 409, body: { code: "processing_agreement_required" } });
    expect(shares.requireAgreement).toHaveBeenCalledWith(query.organizationId);
    expect((await api("POST", "share-links", { timing: "before", scheduleText: "fake" })).body.code).toBe("SCHEDULE_REQUIRED");
    expect(shares.create).not.toHaveBeenCalled();
    await api("POST", "assessments", { fields: { hazard: "미끄러짐", controlMeasure: "매트 설치", owner: "private@example.invalid", completedDate: "2026-12-12" }, scale: { riskLevel: "높음" } });
    expect((await api("POST", "share-links", { timing: "after", siteName: "fake" })).status).toBe(201);
    expect(shares.create.mock.calls[0][2]).toEqual({
      timing: "after", siteName: "현장", cycleLabel: "정기",
      items: [{ hazard: "미끄러짐", riskLevel: "높음", controls: "매트 설치", result: "2026-12-12" }],
    });
  });

  it("retries competing replies, keeps one record of each kind, and preserves walkthrough warnings", async () => {
    const { api, receive, acks, jobs, shares, link } = await setup();
    await api("POST", "assessments", { fields: { hazard: "미끄러짐" } });
    await receive("가상근로자", "어두워요");
    await Promise.all([receive("가상근로자", null, true), receive("다른근로자", null)]);
    expect((await api("GET", "share-acks")).body.acks).toHaveLength(3);
    expect((await api("GET", "share-opinions")).body.opinions).toHaveLength(1);
    const records = (await api("GET", "records")).body;
    expect(records.sharing).toMatchObject([{ id: link.id, audience_count: 2, for_new_or_changed_workers: true }]);
    expect(records.participation).toMatchObject([{ id: link.id, method: "survey", participant_count: 1 }]);
    expect(JSON.stringify(records)).not.toContain("가상근로자");
    const findings = (await api("GET", "quality")).body.findings as { ruleId: string }[];
    expect(findings.map(f => f.ruleId)).toContain("RQ-P03");
    expect(findings.map(f => f.ruleId)).not.toContain("RQ-S03");
    expect((await api("POST", "share-candidates", { ackId: acks[0].id })).status).toBe(200);
    expect(shares.markCandidate).toHaveBeenCalledOnce();
    expect((await api("GET", "assessments")).body.assessments).toHaveLength(1);
    expect((await api("POST", "standard-exports")).status).toBe(201);
    const spec = jobs.find(job => job.op === "xlsx.make")?.args?.spec as { sheets: { rows: unknown[] }[] };
    for (const i of [5, 6]) {
      const sheet = JSON.stringify(spec.sheets[i].rows);
      expect(sheet).toContain("가상근로자");
      expect(sheet).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
      expect(sheet.includes("다른근로자")).toBe(i === 6);
    }
  });

  it("stops retrying a rejected write if the revision never advances", async () => {
    const { link, content } = await setup();
    const commit = vi.fn(async () => false);
    await expect(acknowledge({
      active: async () => ({ ...link, revision: 0, content }), history: async () => [], commit,
    }, link.token, { displayName: "갑", hazardNote: null, newOrChanged: false })).rejects.toThrow("revision did not advance");
    expect(commit).toHaveBeenCalledOnce();
  });

  it("never serializes hidden fields from stored content and stops on expired links", async () => {
    const { content } = await setup();
    const tainted = { ...content, ownerEmail: "private", internalNote: "hidden" };
    expect(publicContent(tainted)).toEqual(content);
    const commit = vi.fn();
    expect(await acknowledge({ active: async () => null, history: vi.fn(), commit }, "expired",
      { displayName: "가", hazardNote: null, newOrChanged: false })).toBe(false);
    expect(commit).not.toHaveBeenCalled();
  });

  it("limits acknowledgement writes and checks expiry atomically in migration 027", () => {
    const sql = readFileSync("supabase/migrations/027_share_loop.sql", "utf8");
    expect(sql.match(/enable row level security/g)).toHaveLength(2);
    expect(sql).toContain("grant select on public.ra_share_acks to authenticated");
    expect(sql).toContain("references public.processing_agreements(organization_id, version)");
    expect(sql).toContain("revision = p_revision and status = 'active' and expires_at > clock_timestamp()");
    expect(sql).toMatch(/grant execute on function public.ra_ack_share_link.*to service_role/);
  });
});
