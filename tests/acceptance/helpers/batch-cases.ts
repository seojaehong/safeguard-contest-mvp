import { vi, expect } from "vitest";
import { POST } from "@/app/api/risk-v0/first-time-guest/[action]/route";
import * as admin from "@/lib/supabase-admin";
import * as admission from "@/lib/public-distributed-rate-limit";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { memoryLedger, fakeWorker } from "../../helpers/risk-ledger-fakes";
import type { OfficeJobRequest } from "@/lib/risk-v0/office-worker-client";
import { snapshotClient } from "./batch-snapshot";

const codes = (start: number, count: number) => Array.from({ length: count }, (_, i) => "T" + String(start + i).padStart(5, "0"));
const building = [...codes(1061, 5), ...codes(7240, 10), ...codes(7264, 8)];
const hospitality = [...codes(5534, 6), ...codes(7278, 14), ...codes(7307, 20)];
const korean = ["storage", "prep", "cooking", "serving", "washing", "waste", "delivery"];
export const samples = [
  { id: "building-one", business: "90101", jobs: building.slice(0, 1) },
  { id: "korean-seven", business: "korean", jobs: korean },
  { id: "building-all", business: "90101", jobs: building },
  { id: "hospitality-forty", business: "91002", jobs: hospitality },
  { id: "building-some", business: "90101", jobs: [building[2], building[7], building[0]] },
  { id: "korean-custom", business: "korean", jobs: ["cooking"], customJob: "세척" },
];
export function answers(s: typeof samples[number]) {
  const presence: Record<string, string> = s.business === "korean" ? {
    "cooking:C-BURN-NONE-COOKING": "yes",
    "cooking:C-MSD-NONE-COOKING": "no",
    "cooking:C-SLIP_TRIP-NONE-COOKING": "unknown",
  } : {};
  return { business: s.business, jobs: s.jobs, presence, ...(s.customJob ? {
    customJob: s.customJob, customConcept: "C-BURN-HOT_SURFACE-CHEM_HANDLING-FOOD",
  } : {}) };
}

export function enableGuest() {
  for (const flag of ["SAFECLAW_RISK_LEDGER_ENABLED", "SAFECLAW_FIRST_TIME_GUEST", "SAFECLAW_FIRST_TIME_ALL_INDUSTRIES"]) vi.stubEnv(flag, "true");
  vi.spyOn(admission, "checkPublicRateLimit").mockResolvedValue({ allowed: true, mode: "instance", reason: "instance_fallback" });
  vi.spyOn(admission, "acquirePublicConcurrencyLease").mockResolvedValue(undefined);
}

let nextIp = 0;
export function post(action: string, body: string) {
  return POST(new Request("http://localhost/api/risk-v0/first-time-guest/" + action, {
    method: "POST", body, headers: { "content-type": "application/json", "x-real-ip": "192.0.2." + (++nextIp % 254 + 1) },
  }), { params: Promise.resolve({ action }) });
}
export async function guest(action: string, sample: typeof samples[number], failAt?: number) {
  const db = snapshotClient(failAt);
  vi.spyOn(admin, "createSupabaseAdminClient").mockReturnValue(db.client);
  return { response: await post(action, JSON.stringify({ answers: answers(sample) })), db };
}

// Deterministic database-generated identifiers, assigned at the in-memory storage boundary.
const uuid = (n: number) => n.toString(16).padStart(8, "0") + "-0000-4000-8000-000000000000";
export async function memberAttempt(sample: typeof samples[number], failAt?: number) {
  const scope = { organizationId: uuid(1), siteId: uuid(2) }, user = uuid(3);
  const files = memoryRiskFileStore("http://localhost");
  const { store, reader, tables } = memoryLedger([{ id: scope.organizationId, name: "QA", owner_id: user }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: "QA" }]);
  const ledgerInputs: unknown[] = [];
  const jobs: OfficeJobRequest[] = [];
  const service = createLedgerService({
    store: { ...store,
      async insertCycle(...args) {
        const row = await store.insertCycle(...args);
        row.id = uuid(4);
        return row;
      },
      async insertScaleRow(...args) {
        const result = await store.insertScaleRow(...args);
        tables.scales.find(row => row.id === result.id)!.id = uuid(5);
        return { id: uuid(5) };
      },
      async insertAssessments(...args) {
        ledgerInputs.push(structuredClone(args));
        const rows = await store.insertAssessments(...args);
        rows.forEach((row, i) => { row.id = uuid(10 + i); });
        return rows;
      },
    },
    files: files.store, runJob: fakeWorker(files, jobs), scopeReader: reader, today: () => "2026-12-11", newId: () => uuid(6),
  });
  const db = snapshotClient(failAt);
  const hazards = supabaseHazardSuggestionReader(db.client);
  // delta_21 114항: 회원 저장은 옛 화면의 customConcept 를 받지 않는다. 비회원 요청에는 그대로 싣는다.
  const write = () => handleLedgerApi(service, user, { method: "POST", segments: ["first-time"], query: new URLSearchParams(),
    body: { ...scope, answers: { ...answers(sample), customConcept: undefined } } }, { allIndustries: true, hazards });
  const result = await write();
  const exportBook = async (cycleId: string) => {
    await service.exportStandardWorkbook(user, scope, { cycleId });
    expect(jobs.map(j => j.op)).toEqual(["xlsx.make"]);
    return jobs[0].args;
  };
  return { result, db, tables, ledger: ledgerInputs, jobs, write, exportBook };
}

export async function member(sample: typeof samples[number]) {
  const attempt = await memberAttempt(sample);
  expect(attempt.result.status, JSON.stringify(attempt.result.body)).toBe(201);
  expect(attempt.ledger.length).toBeGreaterThan(0);
  return {
    ledger: attempt.ledger,
    workbook: await attempt.exportBook(String(attempt.result.body.cycleId)),
  };
}
