import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createRateLimiter } from "@/lib/rate-limit";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import {
  initialProposalJobs,
  markCategory,
  presenceFromProposal,
  PROPOSAL_DIRECT_MAX_JOBS,
  proposalCategories,
  proposalSummary,
  type PreviewRow,
  type ProposalCategory,
  type ProposalMark,
} from "@/lib/risk-v0/first-time/proposal";
import type { HazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";

const USER_A = "00000000-0000-4000-8000-0000000000aa";
const USER_B = "00000000-0000-4000-8000-0000000000bb";
const ORG_A = "00000000-0000-4000-8000-00000000a001";
const SITE_A = "00000000-0000-4000-8000-00000000a002";
const scope = { organizationId: ORG_A, siteId: SITE_A };

function row(key: string, group: string, harmLabel?: string): PreviewRow {
  return {
    key,
    job: "합성 작업",
    group,
    question: `${key} 위험이 있나요?`,
    hazard: `${key} 위험`,
    controlMeasure: `${key} 대책`,
    ...(harmLabel === undefined ? {} : { harmLabel }),
  };
}

const hotPan = row("cooking:pan", "조리", "화상");
const wetFloor = row("washing:floor", "미끄러짐", "");
const steam = row("washing:steam", "세척", "화상");
const spill = row("cooking:spill", "미끄러짐");
const knife = row("cooking:knife", "절단");
const rows = [hotPan, wetFloor, steam, spill, knife];

const heatCategory: ProposalCategory = {
  id: "화상",
  label: "화상",
  rows: [hotPan, steam],
};

describe("제안본에 처음 담을 일", () => {
  it.each(["50106", "50109"])(
    "일이 없는 업종 %s에서는 빈 선택을 반환하고 직접 입력 단계를 남긴다",
    () => {
      expect(initialProposalJobs([])).toStrictEqual({
        jobs: [],
        skipJobStep: false,
      });
    },
  );

  it.each([
    { count: 1, skip: true },
    { count: 12, skip: true },
    { count: 13, skip: false },
  ])("일 $count개를 받은 순서로 전부 담고 경계에 맞게 단계를 정한다", ({
    count,
    skip,
  }) => {
    expect(PROPOSAL_DIRECT_MAX_JOBS).toBe(12);
    const ids = Array.from({ length: count }, (_, i) => `job-${count - i}`);
    const options = ids.map((id) => ({ id }));

    expect(initialProposalJobs(options)).toStrictEqual({
      jobs: ids,
      skipJobStep: skip,
    });
  });
});

describe("제안본 위험 묶음과 표시", () => {
  it("빈 위험명은 그룹명을 쓰고 떨어진 같은 이름은 최초 순서의 한 묶음으로 모은다", () => {
    const categories = proposalCategories(rows);

    expect(categories).toStrictEqual([
      heatCategory,
      { id: "미끄러짐", label: "미끄러짐", rows: [wetFloor, spill] },
      { id: "절단", label: "절단", rows: [knife] },
    ]);

    const keys = categories.flatMap((category) => category.rows.map((r) => r.key));
    expect(keys).toHaveLength(rows.length);
    expect([...keys].sort()).toStrictEqual(rows.map((r) => r.key).sort());
  });

  it("제안과 미표시는 현장 확인으로 남기고 현재 행의 있어요와 빼기만 엔진에 보낸다", () => {
    const marks: Record<string, ProposalMark> = {
      [hotPan.key]: "suggested",
      [wetFloor.key]: "present",
      [steam.key]: "removed",
      "obsolete:yes": "present",
      "obsolete:no": "removed",
    };

    expect(presenceFromProposal(rows, marks)).toStrictEqual({
      [wetFloor.key]: "yes",
      [steam.key]: "no",
    });
    expect(proposalSummary(rows, marks)).toStrictEqual({
      kept: 4,
      needsCheck: 3,
      removed: 1,
    });
  });

  it("묶음을 모두 빼면 그 키만 전부 no가 되고 원래 표시와 다른 묶음은 보존된다", () => {
    const original: Record<string, ProposalMark> = {
      [hotPan.key]: "present",
      [wetFloor.key]: "present",
      [spill.key]: "removed",
    };
    const before = { ...original };
    const next = markCategory(heatCategory, original, "removed");

    expect(next).not.toBe(original);
    expect(original).toStrictEqual(before);
    expect(next).toStrictEqual({
      ...before,
      [hotPan.key]: "removed",
      [steam.key]: "removed",
    });
    expect(presenceFromProposal(rows, next)).toStrictEqual({
      [hotPan.key]: "no",
      [steam.key]: "no",
      [wetFloor.key]: "yes",
      [spill.key]: "no",
    });
    expect(proposalSummary(rows, next)).toStrictEqual({
      kept: 2,
      needsCheck: 1,
      removed: 3,
    });
  });

  it("묶음을 모두 뺀 뒤 한 행만 제안으로 되돌리면 그 행만 다시 현장 확인에 든다", () => {
    const removed = markCategory(heatCategory, {}, "removed");
    const restored: Record<string, ProposalMark> = {
      ...removed,
      [steam.key]: "suggested",
    };

    expect(presenceFromProposal(heatCategory.rows, restored)).toStrictEqual({
      [hotPan.key]: "no",
    });
    expect(proposalSummary(heatCategory.rows, restored)).toStrictEqual({
      kept: 1,
      needsCheck: 1,
      removed: 1,
    });
  });

  it("묶음 전체를 있어요로 바꿨다가 제안으로 되돌리면 그 묶음의 답만 사라진다", () => {
    const present = markCategory(heatCategory, { [knife.key]: "removed" }, "present");
    expect(presenceFromProposal(rows, present)).toStrictEqual({
      [hotPan.key]: "yes",
      [steam.key]: "yes",
      [knife.key]: "no",
    });

    const suggested = markCategory(heatCategory, present, "suggested");
    expect(suggested).toStrictEqual({
      [hotPan.key]: "suggested",
      [steam.key]: "suggested",
      [knife.key]: "removed",
    });
    expect(presenceFromProposal(rows, suggested)).toStrictEqual({
      [knife.key]: "no",
    });
  });

  it("모든 행을 빼면 남는 행과 현장 확인은 0이고 제외 수는 전체 행 수다", () => {
    const marks: Record<string, ProposalMark> = {};
    for (const r of rows) marks[r.key] = "removed";

    expect(proposalSummary(rows, marks)).toStrictEqual({
      kept: 0,
      needsCheck: 0,
      removed: 5,
    });
    expect(presenceFromProposal(rows, marks)).toStrictEqual({
      [hotPan.key]: "no",
      [wetFloor.key]: "no",
      [steam.key]: "no",
      [spill.key]: "no",
      [knife.key]: "no",
    });
  });

  it("미리보기 행이 비어 있으면 이전 표시가 있어도 묶음과 답과 집계가 비어 있다", () => {
    const stale = { [hotPan.key]: "removed" } as const;
    expect(proposalCategories([])).toStrictEqual([]);
    expect(presenceFromProposal([], stale)).toStrictEqual({});
    expect(proposalSummary([], stale)).toStrictEqual({
      kept: 0,
      needsCheck: 0,
      removed: 0,
    });
  });
});

const LIB = (JSON.parse(readFileSync("evaluation/text84/rewrite.json", "utf8")) as
  { typeId: string; job: string; concept: string; beforeHazard: string; beforeMeasure: string }[])
  .filter(row => row.typeId === "korean" && ["C-BURN-NONE-COOKING", "C-SLIP_TRIP-NONE-COOKING",
    "C-CHEMICAL-CHEM_SUBST-CHEM_HANDLING-FOOD", "C-CUT-NONE-CHEM_HANDLING"].includes(row.concept)
    && ["T07287", "T07289"].includes(row.job))
  .map(row => ({ proc: row.job, concept: row.concept, hazard: row.beforeHazard, measures: row.beforeMeasure.split("\n") }));
const candidate = { concept: "C-CUSTOM", hazard: "합성 후드 세척 중 미끄러짐" };

function setup() {
  const mem = memoryRiskFileStore("http://127.0.0.1:9");
  const ledger = memoryLedger(
    [{ id: ORG_A, name: "합성 조직", owner_id: USER_A }],
    [{ id: SITE_A, organization_id: ORG_A, name: "합성 사업장" }],
  );
  const worker = fakeWorker(mem, []);
  let workerCalls = 0;
  const runJob: typeof worker = (req) => {
    workerCalls += 1;
    return worker(req);
  };
  const service = createLedgerService({
    store: ledger.store,
    files: mem.store,
    runJob,
    scopeReader: ledger.reader,
    newId: randomUUID,
    today: () => "2026-11-30",
  });

  const reader = {
    libraryLinks: vi.fn(async () =>
      LIB.map(({ proc, concept }) => ({
        concept_id: concept,
        link_kind: "kras_process",
        ref: proc,
        ref2: null,
        weight: 1,
      })),
    ),
    library: vi.fn(async () =>
      LIB.map(({ concept, hazard, measures }) => ({
        concept_id: concept,
        hazard,
        measures,
        status: "overlap_passed",
        severity: 2,
        legal_basis: [],
        sources: [],
        restricted: null,
        version: 2,
      })),
    ),
    taxonomy: vi.fn(async () => []),
    firstTimeIndustry: vi.fn(async (id: string) => ({ id, jobs: [] })),
    firstTimeKeywordCandidates: vi.fn(async (_name: string) => [candidate]),
  };
  const extras = {
    hazards: reader as unknown as HazardSuggestionReader,
    workplaceLimiter: createRateLimiter({ limit: 1, windowMs: 60_000 }),
  };

  function send(user: string, action: string, answers: Record<string, unknown>) {
    return handleLedgerApi(service, user, {
      method: "POST",
      segments: [action],
      query: new URLSearchParams(),
      body: { ...scope, answers },
    }, extras);
  }

  function callCounts() {
    return {
      libraryLinks: reader.libraryLinks.mock.calls.length,
      library: reader.library.mock.calls.length,
      taxonomy: reader.taxonomy.mock.calls.length,
      firstTimeIndustry: reader.firstTimeIndustry.mock.calls.length,
      firstTimeKeywordCandidates: reader.firstTimeKeywordCandidates.mock.calls.length,
      worker: workerCalls,
    };
  }

  return { send, reader, ledger, callCounts };
}

function isPreviewRow(value: unknown): value is PreviewRow {
  if (typeof value !== "object" || value === null) return false;
  const fields = value as Record<string, unknown>;
  return ["key", "job", "group", "question", "hazard", "controlMeasure"].every(
    (key) => typeof fields[key] === "string",
  ) && (fields.harmLabel === undefined || typeof fields.harmLabel === "string");
}

function readRows(value: unknown): PreviewRow[] {
  if (!Array.isArray(value) || !value.every(isPreviewRow)) {
    throw new Error("로그인 미리보기 응답에 명세 형식의 rows 배열이 필요합니다.");
  }
  return value;
}

describe("로그인판 최초 회차와 제안본의 일치", () => {
  it("같은 미리보기에서 제안본 계산은 추가 호출 없이 재현되고 실제 회차의 행 수와 제외 수가 일치한다", async () => {
    const { send, callCounts } = setup();
    const answers = { business: "korean", jobs: ["cooking", "washing"], presence: {} };
    const preview = await send(USER_A, "first-time-preview", answers);
    expect(preview.status).toBe(200);
    const actualRows = readRows(preview.body.rows);

    // 자리 행이 개수 비교를 우연히 통과하지 않도록 두 일의 실제 자료 행을 확인한다.
    const keys = actualRows.map((r) => r.key);
    expect(keys).toHaveLength(new Set(keys).size);
    expect(actualRows.length).toBeGreaterThanOrEqual(2);
    for (const job of answers.jobs) {
      expect(keys.some((key) => LIB.some(({ concept }) => key === `${job}:${concept}`)))
        .toBe(true);
    }
    for (const key of keys) {
      expect(answers.jobs.some((job) => LIB.some(({ concept }) => key === `${job}:${concept}`)))
        .toBe(true);
    }

    const [first, second, third] = actualRows;
    if (!first || !second) throw new Error("서로 다른 자료 행 두 개가 필요합니다.");
    const marks: Record<string, ProposalMark> = {
      [first.key]: "removed",
      [second.key]: "suggested",
    };
    if (third) marks[third.key] = "present";

    const expectedPresence: Record<string, "yes" | "no"> = { [first.key]: "no" };
    if (third) expectedPresence[third.key] = "yes";
    const expected = {
      presence: expectedPresence,
      summary: {
        kept: actualRows.length - 1,
        needsCheck: actualRows.length - 1 - (third ? 1 : 0),
        removed: 1,
      },
    };

    const before = callCounts();
    expect(before.libraryLinks).toBeGreaterThan(0);
    expect(before.library).toBeGreaterThan(0);
    const originalRows = structuredClone(actualRows);
    const originalMarks = { ...marks };
    const project = () => ({
      presence: presenceFromProposal(actualRows, marks),
      summary: proposalSummary(actualRows, marks),
    });

    const proposal = project();
    expect(proposal).toStrictEqual(expected);
    expect(project()).toStrictEqual(expected);
    expect(callCounts()).toStrictEqual(before);
    expect(actualRows).toStrictEqual(originalRows);
    expect(marks).toStrictEqual(originalMarks);

    const created = await send(USER_A, "first-time", {
      ...answers,
      presence: proposal.presence,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      ok: true,
      rowCount: proposal.summary.kept,
      excluded: proposal.summary.removed,
    });
    expect(created.body.needsCheck).toBeGreaterThanOrEqual(proposal.summary.needsCheck);
    expect(JSON.stringify([preview.body, created.body])).not.toMatch(/T0\d{4}/u);
  });

  it("직접 적은 일은 권한 거절 시 판독하지 않고 허용되어도 후보 조회 없이 확인 행을 저장한다", async () => {
    const { send, reader, ledger, callCounts } = setup();
    const answers = {
      business: "korean",
      jobs: ["washing"],
      customJob: "후드 세척",
      presence: {},
    };

    expect((await send(USER_B, "first-time-preview", answers)).status).toBe(403);
    expect(callCounts()).toStrictEqual({
      libraryLinks: 0,
      library: 0,
      taxonomy: 0,
      firstTimeIndustry: 0,
      firstTimeKeywordCandidates: 0,
      worker: 0,
    });

    const preview = await send(USER_A, "first-time-preview", answers);
    expect(preview.status).toBe(200);
    expect(preview.body).not.toHaveProperty("customJobCandidates");
    expect(reader.firstTimeKeywordCandidates).not.toHaveBeenCalled();

    const created = await send(USER_A, "first-time", answers);
    expect(created.status).toBe(201);
    expect(created.body.ok).toBe(true);
    expect(typeof created.body.cycleId).toBe("string");

    const saved = await ledger.store.listAssessments(scope, String(created.body.cycleId));
    expect(saved.at(-1)).toMatchObject({
      process: "후드 세척",
      hazard_text: "이 일에서 다칠 수 있는 상황을 적어 주세요",
      raw_values: { origin: { jobId: "custom", conceptId: "C-NO-QUESTION" } },
    });
    expect(reader.firstTimeKeywordCandidates).not.toHaveBeenCalled();
  });
});
