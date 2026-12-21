import { createHash } from "node:crypto";
import AdmZip from "adm-zip";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/risk-v0/ledger/[...action]/route";
import { POST as guestPost } from "@/app/api/risk-v0/first-time-guest/[action]/route";
import { buildMockAskResponse } from "@/lib/mock-data";
import { riskAssessmentFormProfile } from "@/lib/risk-assessment-export-body";
import { proposalLimits } from "@/lib/risk-v0/proposal-limit";
import { runOfficeJob } from "@/lib/risk-v0/office-worker-client";
import { renderXlsxDocumentExport } from "@/lib/document-export-xlsx";
import { fakeHazardReader } from "./helpers/hazard-taxonomy-fakes";

const rateMessage = "짧은 시간에 너무 많이 불러왔어요. 잠시 뒤 다시 시도해 주세요.";
const sweepMessage = "오늘은 더 많은 업종을 불러올 수 없어요. 내일 다시 이용해 주세요.";
const preview = vi.fn(async () => ({ rows: [] }));
const save = vi.fn(async () => ({ id: "saved" }));
vi.mock("@/lib/supabase-admin", () => ({
  createSupabaseAdminClient: () => ({}),
  getWorkspaceUser: async (_client: unknown, headers: Headers) => ({ id: headers.get("x-test-user") }),
}));
vi.mock("@/lib/risk-v0/ledger-service", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/risk-v0/ledger-service")>(),
  createLedgerService: () => ({ previewFirstTime: preview, createCycle: save }),
}));
vi.mock("@/lib/risk-v0/hazard-suggest", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/risk-v0/hazard-suggest")>(),
  supabaseHazardSuggestionReader: () => fakeHazardReader({}),
}));

beforeEach(() => {
  for (const key of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN",
    "SAFECLAW_PROPOSAL_USER_10MIN", "SAFECLAW_PROPOSAL_USER_DAILY", "SAFECLAW_PROPOSAL_GUEST_DAILY",
    "SAFECLAW_PROPOSAL_INDUSTRY_DAILY", "SAFECLAW_PROPOSAL_GUEST_10MIN",
    "SAFECLAW_PROPOSAL_GUEST_INDUSTRY_DAILY", "VERCEL_ENV"]) vi.stubEnv(key, undefined);
  vi.stubEnv("SAFECLAW_RISK_LEDGER_ENABLED", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_GUEST", "true");
  vi.stubEnv("SAFECLAW_FIRST_TIME_ALL_INDUSTRIES", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function member(user: string, action = "first-time-preview", value = "91002") {
  const get = action === "hazard-suggestions";
  const url = "http://localhost/api/risk-v0/ledger/" + action + (get ? "?" + value : "");
  const request = new NextRequest(url, {
    method: get ? "GET" : "POST", headers: { "x-test-user": user },
    body: get ? undefined : JSON.stringify({ answers: { business: value, jobs: [] } }),
  });
  return (get ? GET : POST)(request, { params: Promise.resolve({ action: [action] }) });
}

function guest(ip: string, action = "preview", business = "korean") {
  return guestPost(new Request("http://localhost/" + action, {
    method: "POST", headers: { "x-forwarded-for": ip },
    body: JSON.stringify({ answers: { business, jobs: ["cooking"], presence: {} } }),
  }), { params: Promise.resolve({ action }) });
}

async function limited(response: Response, message: string) {
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({ message });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
}

it("shares the user window across preview and suggestions, but permits saving", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("SAFECLAW_PROPOSAL_USER_10MIN", "2");
  expect((await member("short")).status).toBe(200);
  expect((await member("short", "hazard-suggestions", "sclsfCd=91002")).status).toBe(200);
  await limited(await member("short"), rateMessage);
  expect(preview).toHaveBeenCalledTimes(1);
  expect((await member("short", "cycles")).status).toBe(201);
  expect(save).toHaveBeenCalledOnce();
  expect((await member("other")).status).toBe(200);
  vi.advanceTimersByTime(600_000);
  expect((await member("short")).status).toBe(200);
});

it("resets the member daily allowance at midnight in Korea", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T14:59:59Z"));
  vi.stubEnv("SAFECLAW_PROPOSAL_USER_DAILY", "1");
  expect((await member("daily")).status).toBe(200);
  const blocked = await member("daily", "hazard-suggestions", "sclsfCd=91002");
  await limited(blocked, rateMessage);
  expect(blocked.headers.get("retry-after")).toBe("1");
  vi.advanceTimersByTime(1000);
  expect((await member("daily")).status).toBe(200);
});

it("counts guest previews by IP and leaves draft available", async () => {
  vi.stubEnv("SAFECLAW_PROPOSAL_GUEST_DAILY", "1");
  expect((await guest("192.0.2.11")).status).toBe(200);
  await limited(await guest("192.0.2.11"), rateMessage);
  expect((await guest("192.0.2.11", "draft")).status).toBe(200);
  expect((await guest("192.0.2.12")).status).toBe(200);
});

it("blocks the 11th distinct industry and all later queries, warning only on the transition", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T14:59:59Z"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  for (let i = 0; i < 10; i++) {
    expect((await member("sweep", "first-time-preview", String(91000 + i))).status).toBe(200);
  }
  const suggest = (query: string) => member("sweep", "hazard-suggestions", query);
  expect((await suggest("sclsfCd=00000&sclsfCd=91000")).status).toBe(200);
  await limited(await suggest("sclsfCd=91010"), sweepMessage);
  await limited(await member("sweep"), sweepMessage);
  await limited(await suggest("procCd=T00001"), sweepMessage);
  expect(warn).toHaveBeenCalledExactlyOnceWith("[anti-scrape] industry sweep", {
    who: createHash("sha256").update("sweep").digest("hex").slice(0, 16), count: 11,
  });
  vi.advanceTimersByTime(1000);
  expect((await member("sweep")).status).toBe(200);
});

it("tracks industry names and hashes guest addresses in the warning", async () => {
  vi.stubEnv("SAFECLAW_PROPOSAL_INDUSTRY_DAILY", "1");
  vi.stubEnv("SAFECLAW_PROPOSAL_GUEST_INDUSTRY_DAILY", "1");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const ip = "192.0.2.30";
  expect((await guest(ip)).status).toBe(200);
  await limited(await guest(ip, "preview", "91002"), sweepMessage);
  expect(warn).toHaveBeenCalledExactlyOnceWith("[anti-scrape] industry sweep", {
    who: createHash("sha256").update(ip).digest("hex").slice(0, 16), count: 2,
  });
  const suggest = (query: string) => member("names", "hazard-suggestions", query);
  expect((await suggest("sector=service&serviceArea=병원")).status).toBe(200);
  await limited(await suggest("constructionType=건축"), sweepMessage);
});

it("uses defaults for invalid limits", () => {
  expect(proposalLimits({
    SAFECLAW_PROPOSAL_USER_10MIN: "0", SAFECLAW_PROPOSAL_USER_DAILY: "600.5",
    SAFECLAW_PROPOSAL_GUEST_DAILY: "-1", SAFECLAW_PROPOSAL_INDUSTRY_DAILY: "30x",
    SAFECLAW_PROPOSAL_GUEST_10MIN: "", SAFECLAW_PROPOSAL_GUEST_INDUSTRY_DAILY: "3.0",
  })).toEqual({
    user10min: 30, userDaily: 100, guest10min: 20, guestDaily: 30, industryDaily: 10, guestIndustryDaily: 3,
  });
});

it("limits guest previews in a 10-minute window separately from the daily allowance", async () => {
  vi.stubEnv("SAFECLAW_PROPOSAL_GUEST_10MIN", "1");
  expect((await guest("192.0.2.40")).status).toBe(200);
  await limited(await guest("192.0.2.40"), rateMessage);
  expect((await guest("192.0.2.41")).status).toBe(200);
});

it("lets a guest open only 3 industries a day by default", async () => {
  const ip = "192.0.2.50";
  for (const business of ["korean", "chinese", "other"]) expect((await guest(ip, "preview", business)).status).toBe(200);
  await limited(await guest(ip, "preview", "91004"), sweepMessage);
});

it("fails closed for missing production counters and an unavailable distributed set", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect((await member("production")).status).toBe(503);
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://counter.invalid");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "fixture");
  const commands: string[][] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const command = JSON.parse(String(init.body)) as string[];
    commands.push(command);
    return command[1].includes("SCARD") ? new Response(null, { status: 503 }) : Response.json({ result: [1, 1000] });
  });
  expect((await member("production")).status).toBe(503);
  expect(commands).toHaveLength(3);
  expect(commands[2][1]).toContain("SADD");
  expect(JSON.stringify(commands)).not.toContain("production");
  expect(preview).not.toHaveBeenCalled();
});

it.each(["xlsx.make", "xlsx.fill"] as const)("requests document metadata from the ledger worker for %s", async op => {
  const args = op === "xlsx.make" ? { spec: { sheets: [] } } : { cells: [] };
  const send = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ ok: true, op }));
  await runOfficeJob({ url: "https://worker.invalid", token: "fixture", fetch: send }, { op, args });
  expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({
    op, args: { ...args, documentCreator: "SafeClaw (safeclaw.kr)" },
  });
});

it("embeds the source in document properties only for risk sheets and packs", async () => {
  const scenario = buildMockAskResponse("합성 물류 작업", [], "mock", "fixture").scenario;
  const document = { title: "위험성평가표", profile: riskAssessmentFormProfile(), rows: [] };
  const source = "SafeClaw (safeclaw.kr)";
  for (const input of [{ ...document, scenario }, { mode: "workpack", scenario, documents: [document] }]) {
    const result = await renderXlsxDocumentExport(input);
    if (!result.ok) throw new Error(result.error);
    const zip = new AdmZip(result.buffer);
    expect(zip.readAsText("docProps/core.xml")).toContain("<dc:creator>" + source + "</dc:creator>");
    expect(zip.readAsText("docProps/app.xml")).toContain("<Company>" + source + "</Company>");
    expect(zip.readAsText("xl/sharedStrings.xml")).not.toContain(source);
  }
});

it("lets guests revisit only admitted industries after overflow until KST midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T14:59:59Z"));
  vi.stubEnv("SAFECLAW_PROPOSAL_GUEST_INDUSTRY_DAILY", "2");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const open = (business: string) => guest("192.0.2.51", "preview", business);
  for (const code of ["korean", "chinese"]) expect((await open(code)).status).toBe(200);
  await limited(await open("other"), sweepMessage);
  for (const code of ["chinese", "korean"]) expect((await open(code)).status).toBe(200);
  for (const code of ["other", "91004", ""]) await limited(await open(code), sweepMessage);
  expect(warn).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  expect((await open("other")).status).toBe(200);
});
