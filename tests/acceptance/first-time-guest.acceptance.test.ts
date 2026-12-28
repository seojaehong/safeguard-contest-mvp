import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRateLimiter } from "@/lib/rate-limit";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import {
  GUEST_MAX_BODY_BYTES,
  handleGuestFirstTime,
} from "@/lib/risk-v0/first-time/guest";
import type { HazardLibraryRow, HazardSuggestionReader, LibraryLinkRow } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import reviews from "@/lib/risk-v0/first-time/type-review.json";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";

type Extras = Parameters<typeof handleGuestFirstTime>[1];
type Reply = Awaited<ReturnType<typeof handleGuestFirstTime>>;
type Presence = Record<string, "yes" | "no" | "unknown">;
type Answers = {
  business: string;
  jobs: string[];
  presence?: Presence;
  customJob?: string;
  customOnly?: boolean;
  customConcept?: string;
};

const USER = "00000000-0000-4000-8000-0000000000aa";
const scope = {
  organizationId: "00000000-0000-4000-8000-00000000a001",
  siteId: "00000000-0000-4000-8000-00000000a002",
};
const cooking = { business: "korean", jobs: ["cooking"] };
const candidate = { concept: "C-WASH", hazard: "합성 세척 위험" };
const krasJobId = "T00001";
const readerRef = "T07287";
const emptyIndustries = ["50106", "50109"];
const reviewedCooking = (JSON.parse(readFileSync("evaluation/text84/rewrite.json", "utf8")) as
  { typeId: string; job: string; concept: string; beforeHazard: string; beforeMeasure: string }[])
  .filter(row => row.typeId === "korean" && row.job === "T07287"
    && ["C-BURN-NONE-COOKING", "C-SLIP_TRIP-NONE-COOKING"].includes(row.concept));
const cookingBurn = "cooking:C-BURN-NONE-COOKING";
const cookingSlip = "cooking:C-SLIP_TRIP-NONE-COOKING";
const concepts = [
  { concept_id: "C-HEAT", hazard: "합성 열원에 의한 화상" },
  { concept_id: "C-SLIP", hazard: "합성 바닥에서 미끄러짐" },
];

function reader(useReviewedCooking = false, creditReview = false) {
  const credit = creditReview ? reviews.find(row => row.industry === "00001" && row.typeId === "credit")
    ?.wording.find(row => row.job === krasJobId && row.concept === "C-SLIP_TRIP-STAIR_FLOOR-MAINTENANCE") : undefined;
  const ref = creditReview ? krasJobId : readerRef;
  const source = useReviewedCooking ? reviewedCooking.map(row =>
    ({ concept_id: row.concept, hazard: row.beforeHazard, measures: row.beforeMeasure.split("\n") }))
    : [...concepts.map(row => ({ ...row, measures: [row.hazard + " 대책"] })),
      ...(credit ? [{ concept_id: credit.concept, hazard: credit.beforeHazard, measures: credit.beforeMeasure.split("\n") }] : [])];
  const calls: Array<{ method: string; args: unknown[] }> = [];

  function record(method: string, args: unknown[]) {
    calls.push({ method, args: structuredClone(args) });
  }

  const hazards: HazardSuggestionReader = {
    libraryLinks: async (...args) => {
      record("libraryLinks", args);
      return source.map<LibraryLinkRow>(({ concept_id }) => ({
        concept_id, link_kind: "kras_process", ref,
        ref2: "", weight: 1,
      }));
    },
    library: async (...args) => {
      record("library", args);
      return source.map<HazardLibraryRow>(({ concept_id, hazard, measures }) => ({
        origin: "synthetic", harm_code: "H01", agent_code: "A01", task_code: "W01",
        harm_label: null, agent_label: null, task_label: null,
        hazard_group: null, overlap_verdict: null,
        concept_id, hazard, measures,
        status: "overlap_passed", severity: 2, legal_basis: [],
        sources: [], restricted: null, version: 2,
      }));
    },
    taxonomy: async (...args) => {
      record("taxonomy", args);
      return [];
    },
    firstTimeIndustry: async (id) => {
      record("firstTimeIndustry", [id]);
      return {
        id,
        jobs: emptyIndustries.includes(id) ? [] : [{
          id: krasJobId, label: "합성 원료 혼합 작업", displayLabel: "혼합",
          procCodes: [ref],
        }],
      };
    },
    firstTimeKeywordCandidates: async (name) => {
      record("firstTimeKeywordCandidates", [name]);
      return [candidate];
    },
  };
  return { hazards, calls };
}

function loginApi(hazards: HazardSuggestionReader, allIndustries: boolean) {
  const files = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger(
    [{ id: scope.organizationId, name: "합성 조직", owner_id: USER }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: "합성 사업장" }],
  );
  const service = createLedgerService({
    store: ledger.store,
    files: files.store,
    runJob: fakeWorker(files, []),
    scopeReader: ledger.reader,
    newId: randomUUID,
    today: () => "2026-11-30",
  });
  const send = (action: string, body: Record<string, unknown>) =>
    handleLedgerApi(service, USER, {
      method: "POST",
      segments: [action],
      query: new URLSearchParams(),
      body: { ...scope, ...body },
    }, { hazards, allIndustries });
  return Object.assign(send, { tables: ledger.tables });
}

function guest(
  action: string,
  body: unknown,
  extras: Partial<Extras> = {},
  clientKey: string = randomUUID(),
  method = "POST",
) {
  return handleGuestFirstTime({ action, body, clientKey, method }, {
    enabled: true, allIndustries: true, ...extras,
  });
}

function failure(res: Reply, status: number, code: string) {
  expect(res.status).toBe(status);
  // The spec names the error code but does not name its envelope field.
  expect(res.body.code ?? res.body.error).toBe(code);
}

function publicBody(action: string, body: unknown) {
  const json = JSON.stringify(body);
  if (action === "preview" || action === "draft") expect(json).not.toContain(readerRef);
  expect(json).not.toMatch(/"(?:organizationId|siteId)"\s*:/u);
  expect(json).not.toContain(scope.organizationId);
  expect(json).not.toContain(scope.siteId);
}

function checkDraftShape(res: Reply) {
  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({
    ok: true,
    rowCount: expect.any(Number),
    needsCheck: expect.any(Number),
    rows: expect.any(Array),
  });
  const rows = res.body.rows as Array<Record<string, unknown>>;
  for (const row of rows) {
    expect(row).toStrictEqual({
      job: expect.any(String),
      hazard: expect.any(String),
      controlMeasure: expect.any(String),
      needsCheck: expect.any(Boolean),
    });
  }
  expect(res.body.rowCount).toBe(rows.length);
  expect(res.body.needsCheck).toBe(rows.filter(row => row.needsCheck).length);
  publicBody("draft", res.body);
  return rows;
}

async function comparePreview(
  answers: Answers,
  hazards: HazardSuggestionReader,
  allIndustries: boolean,
) {
  const login = loginApi(hazards, allIndustries);
  const reference = await login("first-time-preview", { answers });
  expect(reference.status).toBe(200);

  const res = await guest("preview", { answers }, { hazards, allIndustries });
  expect(res.status).toBe(200);
  expect(res.body).toStrictEqual({ ...reference.body, hasEarlierCycles: false });
  expect(res.body.rows).toStrictEqual(reference.body.rows);
  expect(Array.isArray(res.body.rows)).toBe(true);
  publicBody("preview", res.body);
  return res;
}

async function compareDraft(
  answers: Answers,
  hazards: HazardSuggestionReader,
  allIndustries: boolean,
) {
  // delta_21 114항: 회원 저장은 옛 화면의 customConcept 를 받지 않는다. 비회원 초안은 이 값을 무시하고 연다.
  const reference = await loginApi(hazards, allIndustries)("first-time", { answers: { ...answers, customConcept: undefined } });
  expect(reference.status).toBe(201);

  const res = await guest("draft", { answers }, { hazards, allIndustries });
  const rows = checkDraftShape(res);
  expect(res.body.rowCount).toBe(reference.body.rowCount);
  expect(res.body.needsCheck).toBe(reference.body.needsCheck);
  return rows;
}

const fetchTrap = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchTrap.mockReset();
  fetchTrap.mockRejectedValue(new Error("수락 시험에서 외부 조회가 발생했습니다"));
  vi.stubGlobal("fetch", fetchTrap);
});

afterEach(() => {
  try {
    expect(fetchTrap).toHaveBeenCalledTimes(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

describe("비회원 처음 만들어요", () => {
  it("음식점 미리보기는 로그인판의 질문 행과 같고 이전 회차가 없다", async () => {
    const { hazards } = reader(true);
    const res = await comparePreview(cooking, hazards, false);
    const rows = res.body.rows as Array<{ key: string }>;
    expect(rows.map(row => row.key).sort()).toEqual([
      cookingBurn, cookingSlip,
    ]);
  });

  const presenceCases: Array<[string, Presence]> = [
    ["일부만 예", { [cookingBurn]: "yes" }],
    ["빈 객체", {}],
    ["예와 모름", { [cookingBurn]: "yes", [cookingSlip]: "unknown" }],
  ];

  it.each(presenceCases)("음식점 초안의 행 수와 확인 수가 로그인판과 같다 — %s", async (_, presence) => {
    const { hazards } = reader(true);
    await compareDraft({ ...cooking, presence }, hazards, false);
  });

  it("전부 아니오이면 로그인판은 NO_ROWS를 반환하고 비회원은 빈 초안을 받는다", async () => {
    const { hazards } = reader(true);
    const answers: Answers = {
      ...cooking, presence: { [cookingBurn]: "no", [cookingSlip]: "no" },
    };
    const reference = await loginApi(hazards, false)("first-time", { answers });
    expect(reference.status).toBe(400);
    expect(reference.body.code ?? reference.body.error).toBe("NO_ROWS");

    const res = await guest("draft", { answers }, { hazards, allIndustries: false });
    expect(res.status).toBe(200);
    expect(res.body).toStrictEqual({ ok: true, rowCount: 0, needsCheck: 0, rows: [] });
  });

  it("현장 응답 객체를 생략한 초안은 거절한다", async () => {
    failure(await guest("draft", { answers: cooking }, reader()), 400, "BAD_INPUT");
  });

  it("전체 업종의 일 목록과 미리보기·초안이 로그인판과 같다", async () => {
    const { hazards, calls } = reader(false, true);
    const body = { business: "00001" };
    const jobs = await guest("jobs", body, { hazards });
    expect(jobs.status).toBe(200);
    expect(jobs.body).toStrictEqual({
      ok: true,
      jobs: [{ id: krasJobId, label: "합성 원료 혼합 작업", displayLabel: "혼합" }],
    });
    expect(calls).toEqual([{ method: "firstTimeIndustry", args: ["00001"] }]);
    const reference = await loginApi(hazards, true)("first-time-jobs", body);
    expect(reference.status).toBe(200);
    expect(jobs.body).toStrictEqual(reference.body);
    publicBody("jobs", jobs.body);

    const answers = { ...body, jobs: [krasJobId] };
    const preview = await comparePreview(answers, hazards, true);
    // delta_10 §1 / delta_11 §1: this untyped industry offers the reviewed pair only.
    const reviewed = reviews.find(row => row.industry === "00001" && row.typeId === "credit")
      ?.wording.find(row => row.job === krasJobId && row.concept === "C-SLIP_TRIP-STAIR_FLOOR-MAINTENANCE");
    expect(reviewed).toBeDefined();
    const pair = expect.objectContaining({
      key: `${krasJobId}:${reviewed!.concept}`, hazard: reviewed!.hazard, controlMeasure: reviewed!.measure,
    });
    expect(preview.body.rows).toEqual([pair]);
    await compareDraft({ ...answers, presence: {} }, hazards, true);
  });

  it("직접 입력만 선택해도 후보를 조회하거나 보내지 않고 옛 선택값으로 초안을 열 수 있다", async () => {
    const { hazards, calls } = reader();
    const answers = {
      business: "korean", jobs: [], customOnly: true, customJob: "합성 후드 세척",
    };
    const preview = await comparePreview(answers, hazards, true);
    expect(preview.body).not.toHaveProperty("customJobCandidates");
    expect(calls.some(call => call.method === "libraryLinks")).toBe(false);

    const rows = await compareDraft({
      ...answers, presence: {}, customConcept: candidate.concept,
    }, hazards, true);
    expect(rows).toEqual([expect.objectContaining({
      job: answers.customJob, hazard: "이 일에서 다칠 수 있는 상황을 적어 주세요", needsCheck: true,
    })]);
    expect(calls.filter(call => call.method === "firstTimeKeywordCandidates")).toEqual([]);
    expect(calls.some(call => call.method === "libraryLinks")).toBe(false);
  });

  it.each([
    { name: "직접 적은 일", answers: { business: "korean", jobs: [], customOnly: true, customJob: "합성 후드 세척", presence: {} } },
    { name: "고른 일과 직접 적은 일", answers: { ...cooking, customJob: "합성 후드 세척", presence: {} } },
  ])("delta 21 §114 · 옛 화면이 「비슷한 위험」을 보낸 회원 저장만 거절하고, 그 값만 빼면 저장한다 — $name", async ({ answers }) => {
    const { hazards } = reader(true), old = { ...answers, customConcept: candidate.concept };
    const member = loginApi(hazards, true), requestId = randomUUID();
    const refused = await member("first-time", { answers: old, requestId });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain("새로고침");
    expect(member.tables.cycles).toEqual([]);
    expect(member.tables.assessments).toEqual([]);

    const saved = await member("first-time", { answers, requestId });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(member.tables.cycles).toHaveLength(1);
    expect(member.tables.assessments).toHaveLength(Number(saved.body.rowCount));

    // 미리보기와 비회원 초안은 이 값이 있든 없든 같다.
    for (const send of [(body: Answers) => member("first-time-preview", { answers: body }),
      (body: Answers) => guest("preview", { answers: body }, { hazards }), (body: Answers) => guest("draft", { answers: body }, { hazards })]) {
      const plain = await send(answers);
      expect(plain.status).toBe(200);
      expect(await send(old)).toStrictEqual(plain);
    }
  });

  it.each(emptyIndustries)("공정이 없는 업종은 빈 일 목록을 반환한다 — %s", async business => {
    const { hazards, calls } = reader();
    const res = await guest("jobs", { business }, { hazards });
    expect(res).toMatchObject({ status: 200 });
    expect(res.body).toStrictEqual({ ok: true, jobs: [] });
    expect(calls).toEqual([{ method: "firstTimeIndustry", args: [business] }]);
  });

  const requests = [
    { action: "jobs", body: { business: "00001" } },
    { action: "preview", body: { answers: cooking } },
    { action: "draft", body: { answers: { ...cooking, presence: {} } } },
  ];

  it.each(requests)("조직·사업장 값을 섞어 반복해도 응답과 판독 기록이 같다 — $action", async ({ action, body }) => {
    const { hazards, calls } = reader();
    const key = randomUUID();
    const baseline = await guest(action, body, { hazards }, key);
    expect(baseline.status).toBe(200);
    const baselineCalls = calls.splice(0);
    expect(baselineCalls.length).toBeGreaterThan(0);

    for (const input of [{ ...body, ...scope }, body]) {
      const repeated = await guest(action, input, { hazards }, key);
      expect(repeated).toStrictEqual(baseline);
      expect(calls.splice(0)).toStrictEqual(baselineCalls);
      publicBody(action, repeated.body);
      expect(JSON.stringify(repeated.body)).not.toMatch(
        /"(?:cycleId|fileId|downloadUrl|workerJobId|usageId|bizNo)"\s*:/u,
      );
      if (action === "draft") checkDraftShape(repeated);
    }
  });

  it.each([...requests, { action: "없는동작", body: {} }])(
    "기능이 꺼지면 판독 없이 찾을 수 없음으로 응답한다 — $action",
    async ({ action, body }) => {
      const { hazards, calls } = reader();
      failure(await guest(action, body, { enabled: false, hazards }), 404, "NOT_FOUND");
      expect(calls).toEqual([]);
    },
  );

  it("전체 업종이 꺼지면 일 목록 경로가 닫힌다", async () => {
    const { hazards, calls } = reader();
    failure(await guest("jobs", { business: "00001" }, {
      hazards, allIndustries: false,
    }), 404, "NO_ROUTE");
    expect(calls).toEqual([]);
  });

  it("전체 업종이 꺼지면 KRAS 업종으로 질문과 초안을 만들 수 없다", async () => {
    const { hazards } = reader();
    const answers = { business: "00001", jobs: [krasJobId], presence: {} };
    for (const action of ["preview", "draft"]) {
      failure(await guest(action, { answers }, { hazards, allIndustries: false }), 400, "BAD_INPUT");
    }
  });

  it("한글을 포함한 JSON은 정확히 상한 바이트까지 받고 한 바이트 초과는 판독 전에 거절한다", async () => {
    expect(GUEST_MAX_BODY_BYTES).toBe(32 * 1024);
    const { hazards, calls } = reader();
    const makeBody = (padding: string) => ({ business: "00001", padding });
    const base = Buffer.byteLength(JSON.stringify(makeBody("")), "utf8");
    const remaining = GUEST_MAX_BODY_BYTES - base;
    const padding = "한".repeat(Math.floor(remaining / 3)) + "a".repeat(remaining % 3);
    const exact = makeBody(padding);
    const over = makeBody(padding + "a");
    expect(Buffer.byteLength(JSON.stringify(exact), "utf8")).toBe(GUEST_MAX_BODY_BYTES);
    expect(Buffer.byteLength(JSON.stringify(over), "utf8")).toBe(GUEST_MAX_BODY_BYTES + 1);

    const ok = await guest("jobs", exact, { hazards });
    expect(ok.status).toBe(200);
    expect(ok.body.jobs).toEqual([{ id: krasJobId, label: "합성 원료 혼합 작업", displayLabel: "혼합" }]);
    expect(calls.splice(0)).toEqual([{ method: "firstTimeIndustry", args: ["00001"] }]);
    failure(await guest("jobs", over, { hazards }), 413, "BODY_TOO_LARGE");
    expect(calls).toEqual([]);
  });

  it("알 수 없는 동작은 경로 없음으로 응답한다", async () => {
    const { hazards, calls } = reader();
    failure(await guest("없는동작", {}, { hazards }), 404, "NO_ROUTE");
    expect(calls).toEqual([]);
  });

  it.each(["GET", "PUT", "PATCH", "DELETE", "HEAD"])(
    "POST 이외의 메서드를 거절한다 — %s",
    async method => {
      const { hazards, calls } = reader();
      const res = await guest("preview", { answers: cooking }, { hazards }, randomUUID(), method);
      expect(res.status).toBe(405);
      expect(calls).toEqual([]);
    },
  );

  const invalidBodies: Array<{ name: string; body: unknown }> = [
    { name: "널", body: null }, { name: "숫자", body: 7 },
    { name: "배열", body: [] }, { name: "문자열", body: "{" },
  ];
  it.each(invalidBodies)("객체가 아닌 본문을 잘못된 입력으로 거절한다 — $name", async ({ body }) => {
    for (const action of ["jobs", "preview", "draft"]) {
      failure(await guest(action, body, reader()), 400, "BAD_INPUT");
    }
  });

  it("등록되지 않은 음식점 업종의 답을 거절한다", async () => {
    const { hazards } = reader();
    const answers = { business: "없는-합성-업종", jobs: ["cooking"], presence: {} };
    for (const action of ["preview", "draft"]) {
      failure(await guest(action, { answers }, { hazards, allIndustries: false }), 400, "BAD_INPUT");
    }
  });

  it.each(["preview", "draft"])("판독기가 없으면 미설정으로 응답한다 — %s", async action => {
    failure(await guest(action, { answers: { ...cooking, presence: {} } }), 503, "UNCONFIGURED");
  });

  it("주입한 제한기는 같은 키만 차단하고 재시도 시간을 반환한다", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    const { hazards, calls } = reader();
    const extras = { hazards, limiter: createRateLimiter({ limit: 1, windowMs: 60_000 }) };
    const send = (key: string) => guest("jobs", { business: "00001" }, extras, key);
    expect((await send("합성-A")).status).toBe(200);
    calls.splice(0);
    const blocked = await send("합성-A");
    failure(blocked, 429, "RATE_LIMITED");
    expect(blocked.body.retryAfterSeconds).toBe(60);
    expect(calls).toEqual([]);
    expect((await send("합성-B")).status).toBe(200);
    expect(calls).toEqual([{ method: "firstTimeIndustry", args: ["00001"] }]);
  });

  it("기본 제한기는 키별 예순 번을 허용하고 십 분이 지나면 다시 허용한다", async () => {
    vi.useFakeTimers();
    const start = Date.UTC(2026, 11, 1);
    vi.setSystemTime(start);
    const { hazards } = reader();
    const key = randomUUID();
    const send = (clientKey: string) => guest("jobs", { business: "00001" }, { hazards }, clientKey);
    for (let i = 0; i < 60; i++) expect((await send(key)).status).toBe(200);
    const blocked = await send(key);
    failure(blocked, 429, "RATE_LIMITED");
    expect(blocked.body.retryAfterSeconds).toBe(600);
    expect((await send(randomUUID())).status).toBe(200);
    vi.setSystemTime(start + 599_999);
    failure(await send(key), 429, "RATE_LIMITED");
    vi.setSystemTime(start + 600_001);
    expect((await send(key)).status).toBe(200);
  });
});
