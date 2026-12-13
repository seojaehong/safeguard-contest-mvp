import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import { expect } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, type RunOfficeJob } from "@/lib/risk-v0/ledger-service";
import { OfficeJobError, type OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import type { TbmSnapshot } from "@/lib/risk-v0/tbm-snapshot";
import { fakeWorker, memoryLedger } from "../../helpers/risk-ledger-fakes";
import { label, site } from "./launch-ux-d-page";

export const date = "2026-12-19";
export const hazards = ["선반 상자 낙하", "바닥 물기 미끄러짐", "수레 충돌", "발판 걸림"];
export const org = { organizationId: randomUUID(), siteId: randomUUID() };
export const mime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export type Body = Record<string, unknown>;
type Mode = "worker" | "mime";
type Files = ReturnType<typeof memoryRiskFileStore>;

export function ledgerFixture(options: { worker?: (files: Files) => RunOfficeJob; failure?: Mode } = {}) {
  const files = memoryRiskFileStore("http://127.0.0.1");
  const user = randomUUID();
  const ledger = memoryLedger([{ id: org.organizationId, name: "합성 조직", owner_id: user }],
    [{ id: org.siteId, organization_id: org.organizationId, name: site }]);
  const jobs: OfficeJobRequest[] = [];
  const run = options.worker?.(files) ?? fakeWorker(files);
  const rejectedTypes: string[] = [];
  const runJob: RunOfficeJob = async <T>(job: OfficeJobRequest) => {
    jobs.push(job);
    if (options.failure === "worker") throw new OfficeJobError("WORKER_FAILED", 502, "자료 생성 작업자가 중단됐습니다.");
    if (options.failure === "mime") {
      // Stage the worker output, then enforce a bucket that only accepts PDFs at PUT time.
      const staging = memoryRiskFileStore("http://127.0.0.1");
      const generated = await fakeWorker(staging)<T>(job);
      if (!generated.output || !job.outputUrl) throw new Error("Missing staged output");
      if (generated.output.contentType !== "application/pdf") {
        rejectedTypes.push(generated.output.contentType);
        throw new OfficeJobError("UPLOAD_FAILED", 415, "저장소에서 PPTX 파일 형식을 거절했습니다.");
      }
      files.put(job.outputUrl, [...staging.objects.values()][0]);
      return generated;
    }
    const result = await run<T>(job);
    if (job.op === "pptx.tbm" && !options.worker) {
      // Deliberately omit the first hazard. A journal listing all rows or taking the first three fails.
      const snapshot = job.args?.snapshot as TbmSnapshot;
      const picks = snapshot.tasks.map(task => ({ taskId: task.id,
        shown: task.hazards.slice(-3).map(h => h.id), omitted: task.hazards.slice(0, -3).map(h => h.id) }));
      return { ...result, data: { ...result.data, picks } };
    }
    return result;
  };
  const service = createLedgerService({ store: ledger.store, files: files.store, runJob, scopeReader: ledger.reader, newId: randomUUID });
  const api = (method: string, path: string, body: Body = {}, query = new URLSearchParams()) =>
    handleLedgerApi(service, user, { method, segments: path.split("/"), query, body });
  async function seed(confirmed = false, name = label, process = "하역", rows = hazards) {
    const created = await api("POST", "cycles", { ...org, cycleLabel: name, assessmentType: "regular" });
    expect(created.status).toBe(201);
    const scope = { ...org, cycleId: (created.body.cycle as { id: string }).id };
    for (const hazard of rows) {
      const added = await api("POST", "assessments", { ...scope, fields: { process, hazard, controlMeasure: "고정띠 확인", owner: "현장 반장" } });
      expect(added.status).toBe(201);
      const marked = await api("PATCH", "assessments/" + added.body.assessmentId,
        { ...scope, fields: { hazard, process, controlMeasure: "고정띠 확인", owner: "현장 반장" }, acceptable: "unacceptable" });
      expect(marked.status).toBe(200);
    }
    if (confirmed) expect((await api("POST", "confirm", { ...scope, measuresCompletedOn: "2026-12-11",
      confirmedByName: "합성 확인자", overrideReason: "합성 시험 회차" })).status).toBe(200);
    return scope;
  }
  const posts: { path: string; body: Body; status: number; result: Body }[] = [];
  async function connect(page: Page, staleConfirmed = false) {
    await page.route("**/api/risk-v0/ledger/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.split("/ledger/")[1];
      const body: Body = request.method() === "POST" ? request.postDataJSON() : {};
      const response = await api(request.method(), path, body, url.searchParams);
      if (request.method() === "POST") posts.push({ path, body, status: response.status, result: response.body });
      // Model a stale browser that can still submit an export for a now-draft cycle.
      if (staleConfirmed && path === "cycles" && request.method() === "GET") {
        response.body.cycles = (response.body.cycles as Body[]).map(c => ({ ...c, status: "confirmed" }));
      }
      if (staleConfirmed && path === "assessments") response.body.cycle = { ...(response.body.cycle as Body), status: "confirmed" };
      await route.fulfill({ status: response.status, json: response.body });
    });
    await page.route("**/mem/**", async route => {
      const bytes = files.get(route.request().url());
      await route.fulfill({ contentType: mime, headers: { "Content-Disposition": 'attachment; filename="fixture.pptx"' }, body: Buffer.from(bytes) });
    });
  }
  return { api, seed, connect, files, jobs, rejectedTypes, tables: ledger.tables, posts };
}
export type Fixture = ReturnType<typeof ledgerFixture>;
export type Scope = Awaited<ReturnType<Fixture["seed"]>>;
export const education = (scope: Scope, materialId: string): Body => ({
  ...scope, timing: "after", method: "safety_education", sharedAt: date, course: "hire", instructorRole: "현장 반장",
  audience: "하역 작업자", audienceCount: 4, materialId
});
export async function issue(f: Fixture, scope: Scope, kind: "pre" | "final" | "broadcast" | "education" | "tbm") {
  const path = kind === "tbm" || kind === "education" ? kind + "-exports" : "meeting-exports";
  const fields = kind === "tbm" ? { workDate: date } : kind === "education" ? { course: "hire", educationDate: date } : { kind };
  const res = await f.api("POST", path, { ...scope, siteName: site, ...fields });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body.artifact as { id: string }).id;
}
