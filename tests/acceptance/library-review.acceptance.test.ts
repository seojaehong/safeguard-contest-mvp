import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { FirstTimeAnswers } from "@/lib/risk-v0/first-time/draft";
import { handleGuestFirstTime } from "@/lib/risk-v0/first-time/guest";
import type { JobOption } from "@/lib/risk-v0/first-time/industry-search";
import libraryReview from "@/lib/risk-v0/first-time/library-review.json";
import { pairId } from "@/lib/risk-v0/first-time/library-review";
import typeReview from "@/lib/risk-v0/first-time/type-review.json";
import { supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { handleLedgerApi } from "@/lib/risk-v0/ledger-api";
import { createLedgerService, fieldsOf } from "@/lib/risk-v0/ledger-service";
import { fakeWorker, memoryLedger } from "../helpers/risk-ledger-fakes";
import { snapshotClient } from "./helpers/batch-snapshot";

vi.mock(import("@/lib/risk-v0/first-time/library-review.json"), async importOriginal => ({
  default: structuredClone((await importOriginal()).default),
}));

const review: {
  copies: Record<string, string[]>;
  drops: Record<string, Record<string, string[]>>;
  hidden: Record<string, string[]>;
  initial: Record<string, string[]>;
  levels: Record<string, string>;
  fills: Record<string, string[] | null>;
  adds: Record<string, Record<string, { hazard: string; measure: string; level: string }[]>>;
} = libraryReview;
const water = { business: "20009", typeId: "water", presence: {} } as const;
const waterKey = "20009/water";
type Sentence = { hazard: string; controlMeasure: string };
type PreviewRow = Sentence & { key: string; job: string };
const pair = (row: Sentence) => [row.hazard, row.controlMeasure];
const id = (row: Sentence) => pairId(row.hazard, row.controlMeasure);
const codes = (job: JobOption) => job.codes ?? [job.id];

async function withoutReview<T>(sections: (keyof typeof review)[], read: () => Promise<T>) {
  const original = { ...review };
  for (const section of sections) review[section] = {};
  try {
    return await read();
  } finally {
    Object.assign(review, original);
  }
}

function fixture() {
  const user = randomUUID();
  const scope = { organizationId: randomUUID(), siteId: randomUUID() };
  const { store, reader } = memoryLedger(
    [{ id: scope.organizationId, name: "QA 회사", owner_id: user }],
    [{ id: scope.siteId, organization_id: scope.organizationId, name: "QA 사업장" }],
  );
  const files = memoryRiskFileStore("http://localhost");
  const service = createLedgerService({
    store, scopeReader: reader, files: files.store, runJob: fakeWorker(files), today: () => "2026-12-24",
    newId: randomUUID,
  });
  const extras = { enabled: true, allIndustries: true, hazards: supabaseHazardSuggestionReader(snapshotClient().client) };
  const guest = (action: string, body: object) =>
    handleGuestFirstTime({ method: "POST", action, body, clientKey: randomUUID() }, extras);
  const member = (action: string, body: object) => handleLedgerApi(service, user, {
    method: "POST", segments: [action], body: { ...scope, ...body }, query: new URLSearchParams(),
  }, extras);
  async function preview(answers: FirstTimeAnswers, signedIn = false) {
    const response = await (signedIn ? member("first-time-preview", { answers }) : guest("preview", { answers }));
    expect(response.status, JSON.stringify(response.body).slice(0, 240)).toBe(200);
    return response.body.rows as PreviewRow[];
  }
  async function jobs(input: Pick<FirstTimeAnswers, "business" | "typeId">, signedIn = false) {
    const response = await (signedIn ? member("first-time-jobs", input) : guest("jobs", input));
    expect(response.status, JSON.stringify(response.body).slice(0, 240)).toBe(200);
    return response.body.jobs as JobOption[];
  }
  async function ledger(answers: FirstTimeAnswers) {
    const response = await member("first-time", { answers });
    expect(response.status, JSON.stringify(response.body).slice(0, 240)).toBe(201);
    return (await store.listAssessments(scope, String(response.body.cycleId))).map(row => {
      const fields = fieldsOf(row);
      return { job: fields.process ?? "", hazard: row.hazard_text, controlMeasure: fields.controlMeasure ?? "", level: (row.raw_values as { scale?: { riskLevel?: unknown } } | null)?.scale?.riskLevel };
    });
  }
  return { guest, preview, jobs, ledger };
}

it("공용 검수에서 고친 위험과 대책은 비회원·회원 미리보기와 원장에 그대로 나온다", async () => {
  const f = fixture();
  const answers = { ...water, jobs: [...review.initial[waterKey], "T01462"] };
  const original = await withoutReview(["copies"], () => f.preview(answers));
  const replacements = original.filter(row => review.copies[id(row)]);
  expect(replacements.length).toBeGreaterThan(0);
  const preview = await f.preview(answers);
  expect(await f.preview(answers, true)).toEqual(preview);
  const saved = (await f.ledger(answers)).map(pair);
  for (const row of replacements) {
    const expected = review.copies[id(row)];
    expect(expected, row.key).not.toEqual(pair(row));
    expect(preview.filter(item => item.key === row.key).map(pair), row.key).toContainEqual(expected);
    expect(saved, row.key).toContainEqual(expected);
  }
});

// 옛 표본이던 사입(T00129)은 맥주 양조 일이라 106항에서 먹는샘물 목록에서 빠졌다. 포장과 출하·세척은 남아 있는 일이다.
it.each(["T01460", "T01471"])("먹는샘물의 해당 일(%s)에서 뺀 원문은 비회원과 회원이 평가표를 만들어도 빠진다", async job => {
  const f = fixture();
  expect(review.hidden[waterKey]).not.toContain(job);
  const answers = { ...water, jobs: [job] };
  const original = await withoutReview(["copies", "drops"], () => f.preview(answers));
  const dropped = original.filter(row => row.key.startsWith(job + ":") && review.drops[waterKey][job].includes(id(row)));
  expect(dropped.length).toBeGreaterThan(0);
  const preview = await f.preview(answers);
  expect(preview.length).toBeGreaterThan(0);
  expect(await f.preview(answers, true)).toEqual(preview);
  const draft = await f.guest("draft", { answers });
  expect(draft.status).toBe(200);
  const drafted = (draft.body.rows as Sentence[]).map(pair);
  const saved = (await f.ledger(answers)).map(pair);
  expect(saved).toEqual(drafted);
  for (const row of dropped) {
    for (const forbidden of [pair(row), review.copies[id(row)]].filter(Boolean)) {
      expect(preview.map(pair), row.key).not.toContainEqual(forbidden);
      expect(saved, row.key).not.toContainEqual(forbidden);
    }
  }
});

it("감춘 일은 양쪽 고르기 목록과 옛 답으로 만든 평가표에서 빠지고 초기 선택은 표시된다", async () => {
  const f = fixture();
  const hidden = review.hidden[waterKey];
  const initial = review.initial[waterKey];
  expect(hidden.length).toBeGreaterThan(0);
  expect(initial.length).toBeGreaterThan(0);
  const original = await withoutReview(["hidden"], () => f.jobs(water));
  const removed = original.filter(job => codes(job).every(code => hidden.includes(code)));
  expect(removed.length).toBeGreaterThan(0);
  const jobs = await f.jobs(water);
  expect(await f.jobs(water, true)).toEqual(jobs);
  // delta_21 88항: 이름이 같아 묶인 일은 감춘 코드만 빠지고 나머지로 남는다.
  const listed = (options: JobOption[]) => options.map(job => [job.label, Boolean(job.initial), codes(job).filter(code => !hidden.includes(code)).sort()] as const)
    .filter(([, , left]) => left.length).sort(([a], [b]) => a.localeCompare(b, "ko"));
  expect(jobs.flatMap(codes).filter(code => hidden.includes(code))).toEqual([]);
  expect(listed(jobs)).toEqual(listed(original));
  expect(jobs.filter(job => job.initial).flatMap(codes)).toEqual(expect.arrayContaining(initial));

  const answers = { ...water, jobs: initial };
  const oldAnswers = { ...answers, jobs: [...initial, ...hidden] };
  const before = await withoutReview(["hidden"], () => f.preview(oldAnswers));
  expect(before.some(row => hidden.includes(row.key.split(":")[0]))).toBe(true);
  const preview = await f.preview(answers);
  expect(preview.length).toBeGreaterThan(0);
  expect(await f.preview(oldAnswers)).toEqual(preview);
  expect(await f.preview(oldAnswers, true)).toEqual(preview);
  expect(await f.ledger(oldAnswers)).toEqual(await f.ledger(answers));
});

it("업종별 검수 자료의 모든 사업 유형과 옛 음식점 답은 공용 검수 자료가 있어도 원래 미리보기를 유지한다", async () => {
  const f = fixture();
  // delta_21 86항: 공용 수준·채운 줄·더한 사고도 검수한 유형과 옛 음식점에는 적용하지 않는다.
  const cases: FirstTimeAnswers[] = [...typeReview.map(({ industry, typeId, menu }) => ({
    business: industry, typeId, jobs: [...new Set(menu.flatMap(job => job.codes))], presence: {},
  })), ...await Promise.all(["korean", "chinese", "other"].map(async business => ({ business, jobs: (await f.jobs({ business })).flatMap(codes), presence: {} })))];
  expect(cases.length).toBeGreaterThan(0);
  const originals = await withoutReview(["copies", "drops", "hidden", "initial", "levels", "fills", "adds"], async () => {
    const results = [], ledgers = [];
    for (const answers of cases) {
      results.push(await f.preview(answers));
      ledgers.push(await f.ledger(answers));
    }
    return { results, ledgers };
  });
  for (const [i, answers] of cases.entries()) {
    const label = answers.business + "/" + answers.typeId;
    expect.soft(originals.results[i].length, label).toBeGreaterThan(0);
    const preview = await f.preview(answers);
    expect.soft(preview, label).toEqual(originals.results[i]);
    expect.soft(await f.ledger(answers), label + " 평가표").toEqual(originals.ledgers[i]);
    expect.soft(await f.preview(answers, true), label).toEqual(preview);
  }
});
