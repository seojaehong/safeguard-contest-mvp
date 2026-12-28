import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  firstTimeJobs,
  firstTimePreview,
  type FirstTimeSuggest,
} from "@/lib/risk-v0/first-time/assessment";
import {
  krasIndustryDefinition,
  type IndustryDefinition,
  type ReadFirstTimeIndustry,
} from "@/lib/risk-v0/first-time/industries";
import {
  FIRST_TIME_JOBS,
  GUEST_MAX_JOBS,
} from "@/lib/risk-v0/first-time/choices";
import catalog from "@/lib/risk-v0/first-time/kosha-industries.json";
import sharedReview from "@/lib/risk-v0/first-time/library-review.json";
import names from "@/lib/risk-v0/first-time/process-names.json";
import reviews from "@/lib/risk-v0/first-time/type-review.json";

type Industry = (typeof catalog.industries)[number];
type Job = Industry["jobs"][number];
type Suggestion = Awaited<ReturnType<FirstTimeSuggest>>[number];
type Preview = Awaited<ReturnType<typeof firstTimePreview>>;
type JobLabel = { id: string; label: string };
const sharedCopies: Readonly<Record<string, readonly string[]>> = sharedReview.copies;
const sharedDrops: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = sharedReview.drops;
// delta_21 88항: 그 업종에 빠져 있던 큰 사고를 더한 줄. 자료에 적힌 문장으로 가려낸다.
const sharedAdds: Readonly<Record<string, Readonly<Record<string, readonly { hazard: string; measure: string }[]>>>> = sharedReview.adds;
const isAdded = (code: string, jobId: string) => ({ hazard }: { hazard: string }) => Boolean(sharedAdds[code + "/all"]?.[jobId]?.some(row => row.hazard === hazard));
const hiddenJobs: Readonly<Record<string, readonly string[]>> = sharedReview.hidden;

const missing: ReadFirstTimeIndustry = async () => undefined;
const cases = catalog.industries.flatMap((industry) =>
  industry.jobs.map((job) => ({ code: industry.id, id: job.id, job })),
);
const catalogSentences = new Set(
  cases.flatMap(({ job }) => job.hazards.map((hazard) => hazard.hazard)),
);

function required<T>(value: T | undefined, description: string): T {
  if (value === undefined) throw new Error(description);
  return value;
}

function labels(jobs: readonly JobLabel[]) {
  return jobs.map(({ id, label }) => ({ id, label }));
}

const publishedNames: Readonly<Record<string, string>> = names;
function displayLabels(jobs: readonly JobLabel[]) {
  return labels(jobs).map(({ id, label }) => ({ id, label: publishedNames[label.trim()] ?? label }));
}

function reader(definition: IndustryDefinition): ReadFirstTimeIndustry {
  return async (code) => code === definition.id ? definition : undefined;
}

function kras(code: string, jobs: readonly JobLabel[], source = code) {
  return required(
    krasIndustryDefinition(
      code,
      [{ sclsf_cd: source, sclsf_nm: "시험 업종", unit_cd: null }],
      jobs.map((job, seq) => ({
        parent_kind: "sclsf",
        parent_cd: source,
        proc_cd: job.id,
        name: job.label,
        seq,
      })),
    ),
    `시험용 KRAS 정의를 만들 수 없습니다 (${code}, ${source})`,
  );
}

function library(id: string): Suggestion {
  return {
    source: "library",
    id,
    hazard: `시험 라이브러리 위험 ${id}`,
    measures: [`시험 라이브러리 대책 ${id}`],
    harm: { code: "QA_HARM", label: "시험 재해" },
    agent: null,
    task: null,
    hazardGroup: null,
    severity: null,
    legalBasis: [],
    sources: [],
    status: "overlap_passed",
    statusLabel: null,
    restricted: null,
    weight: null,
  };
}

function fakeSuggest(
  forCode: (proc: string) => Suggestion[] = () => [],
) {
  return vi.fn(async (proc: string) => forCode(proc));
}

function preview(
  business: string,
  jobs: string[],
  readIndustry: ReadFirstTimeIndustry = missing,
  suggest: FirstTimeSuggest = fakeSuggest(),
  guest?: true,
  typeId?: string,
) {
  return firstTimePreview({
    answers: { business, jobs, ...(typeId ? { typeId } : {}) },
    suggest,
    readIndustry,
    ...(guest ? { guest } : {}),
  });
}

function expectCatalogRows(
  result: Preview,
  code: string,
  job: Job,
  otherIds: readonly string[] = [],
) {
  const scope = code + "/all";
  const dropped = new Set(sharedDrops[scope]?.[job.id]);
  const pairs = hiddenJobs[scope]?.includes(job.id) ? [] : job.hazards.flatMap(h => {
    const measure = h.measures.join("\n");
    const pairId = createHash("sha256").update(JSON.stringify([h.hazard, measure])).digest("hex").slice(0, 12);
    if (dropped.has(pairId)) return [];
    const revised = sharedCopies[pairId];
    return [{ concept: h.concept, hazard: revised?.[0] ?? h.hazard, controlMeasure: revised?.[1] ?? measure }];
  });
  const concepts = [...pairs.map(({ concept }) => concept), ...otherIds];
  const added = hiddenJobs[scope]?.includes(job.id) ? [] : sharedAdds[scope]?.[job.id] ?? [];
  expect(result.rows.filter(isAdded(code, job.id)).map(row => [row.hazard, row.controlMeasure]).sort()).toEqual(
    added.map(row => [row.hazard, row.measure]).sort(),
  );
  expect(result.rows.filter(row => !isAdded(code, job.id)(row)).map((r) => r.key).sort()).toEqual(
    concepts.map((id) => `${job.id}:${id}`).sort(),
  );
  for (const h of pairs) {
    const actual = result.rows.find((r) => r.key === `${job.id}:${h.concept}`);
    expect(actual).toMatchObject({
      hazard: h.hazard,
      controlMeasure: h.controlMeasure,
    });
  }
}

function expectNoCatalogSentences(result: Preview) {
  for (const row of result.rows) {
    expect(catalogSentences.has(row.hazard)).toBe(false);
  }
}

const mixed = required(
  catalog.industries.find((industry) => industry.id === "21902"),
  "명세의 혼합 업종 21902가 필요합니다",
);
const shared = required(
  cases.find(({ id }) => id === "T04736"),
  "명세의 업종 간 공정 격리 사례 T04736이 필요합니다",
);
const extraId = "C-QA-LIBRARY-ONLY";

it.each(catalog.industries)(
  "기준1: KRAS 정의가 없는 $id 업종은 카탈로그 일의 이름과 순서를 반환한다",
  async (industry) => {
    expect(labels(await firstTimeJobs(industry.id, missing))).toEqual(
      displayLabels(industry.jobs.filter(job => !hiddenJobs[industry.id + "/all"]?.includes(job.id))),
    );
  },
);

it("기준1: 혼합 업종은 KRAS 순서와 이름을 보존하고 남은 카탈로그 일만 뒤에 붙인다", async () => {
  const existing = mixed.jobs.filter((job) => /^[TP]/u.test(job.id));
  const first = required(existing.at(0), "첫 번째 KRAS 공정이 필요합니다");
  const second = required(existing.at(1), "두 번째 KRAS 공정이 필요합니다");
  const original = [
    { id: second.id, label: "KRAS에서 먼저 나오는 공정" },
    { id: "T99001", label: "KRAS에만 있는 공정" },
    { id: first.id, label: "KRAS에서 이름을 바꾼 공정" },
  ];
  const originalIds = new Set(original.map((job) => job.id));
  const expected = [
    ...original,
    ...mixed.jobs.filter((job) => !originalIds.has(job.id)),
  ];

  const actual = await firstTimeJobs(mixed.id, reader(kras(mixed.id, original)));
  expect(labels(actual)).toEqual(displayLabels(expected));
});

it("기준1: 유일한 KRAS 일이 현장 확인 자리표시면 카탈로그 일로 대체한다", async () => {
  const read = reader(kras(mixed.id, []));
  expect(labels(await firstTimeJobs(mixed.id, read))).toEqual(displayLabels(mixed.jobs));
});

it.each(cases)(
  "기준2: $code 업종의 $id 일은 라이브러리가 비어도 적용되는 위험·대책 짝을 정확히 표시한다",
  async ({ code, job }) => {
    const result = await preview(code, [job.id], missing, fakeSuggest());
    const industryReviews = reviews.filter(review => review.industry === code);
    if (!industryReviews.length) {
      expectCatalogRows(result, code, job);
      return;
    }
    // delta_10 §1 / delta_11 §1: an old selection may show only exact pairs
    // approved for its processes, across every reviewed type of this industry.
    const wording = industryReviews.flatMap(review => review.wording);
    const expected = job.hazards.flatMap(hazard => {
      const pair = wording.find(line => (!("toJob" in line) || line.toJob === job.id)
        && (job.procCodes.includes(line.job) || ("alsoIn" in line && Array.isArray(line.alsoIn) && line.alsoIn.includes(job.id)))
        && line.concept === hazard.concept && line.beforeHazard === hazard.hazard
        && line.beforeMeasure === hazard.measures.join("\n"));
      return pair ? [{ key: `${job.id}:${pair.concept}`, hazard: pair.hazard, controlMeasure: pair.measure }] : [];
    });
    const pairs = (response: Preview) => response.rows.map(({ key, hazard, controlMeasure }) =>
      ({ key, hazard, controlMeasure })).sort((a, b) => a.key.localeCompare(b.key));
    expect(pairs(result)).toEqual(expected.sort((a, b) => a.key.localeCompare(b.key)));
    expect(pairs(await preview(code, [job.id], missing, fakeSuggest(), true, "all"))).toEqual(expected);
  },
);

it("기준2: KRAS 공정에서 겹치는 개념은 카탈로그 문장 한 번만, 다른 라이브러리 개념은 별도 행으로 나온다", async () => {
  const { code, job } = required(
    cases.find(({ job }) =>
      /^[TP]/u.test(job.id) && job.hazards.some((h) => h.concept.startsWith("C-")),
    ),
    "라이브러리와 기존 개념을 공유하는 KRAS 공정이 필요합니다",
  );
  const overlap = required(
    job.hazards.find((h) => h.concept.startsWith("C-")),
    "중복시킬 기존 개념이 필요합니다",
  );
  const suggest = fakeSuggest((proc) =>
    job.procCodes.includes(proc) ? [library(overlap.concept), library(extraId)] : [],
  );

  const result = await preview(code, [job.id], missing, suggest);
  expectCatalogRows(result, code, job, [extraId]);
});

it("기준2: 위험이 없는 카탈로그 일은 목록에 남고 기존 라이브러리·현장 확인 규칙을 따른다", async () => {
  const { code, job } = shared;
  const emptyJobCatalog = {
    ...catalog,
    industries: catalog.industries.map((industry) =>
      industry.id !== code ? industry : {
        ...industry,
        jobs: industry.jobs.map((item) =>
          item.id === job.id ? { ...item, hazards: [] } : item,
        ),
      },
    ),
  };
  const outside = "99888";
  const controlReader = reader(kras(outside, [job]));

  vi.resetModules();
  vi.doMock("@/lib/risk-v0/first-time/kosha-industries.json", () => ({
    ...emptyJobCatalog,
    default: emptyJobCatalog,
  }));
  try {
    const api = await import("@/lib/risk-v0/first-time/assessment");
    expect(labels(await api.firstTimeJobs(code, missing))).toEqual(
      expect.arrayContaining(displayLabels([job])),
    );

    for (const hasLibrary of [false, true]) {
      const suggest = fakeSuggest((proc) =>
        hasLibrary && job.procCodes.includes(proc) ? [library(extraId)] : [],
      );
      const run = (business: string, readIndustry: ReadFirstTimeIndustry) =>
        api.firstTimePreview({
          answers: { business, jobs: [job.id] },
          readIndustry,
          suggest,
        });
      const control = await run(outside, controlReader);
      if (hasLibrary) {
        expect(control.rows.map((r) => r.key)).toContain(`${job.id}:${extraId}`);
      }
      expect((await run(code, missing)).rows.filter(row => !isAdded(code, job.id)(row))).toEqual(control.rows);
    }
  } finally {
    vi.doUnmock("@/lib/risk-v0/first-time/kosha-industries.json");
    vi.resetModules();
  }
});

it("기준3: 같은 KRAS 공정을 다른 카탈로그 업종에서 고르면 원래 업종의 위험이 섞이지 않는다", async () => {
  const { code, job } = shared;
  const other = required(
    catalog.industries.find((industry) =>
      industry.id !== code && !industry.jobs.some((item) => item.id === job.id),
    ),
    "해당 공정이 카탈로그에 없는 다른 업종이 필요합니다",
  );
  const suggest = fakeSuggest((proc) =>
    job.procCodes.includes(proc) ? [library(extraId)] : [],
  );

  expectCatalogRows(await preview(code, [job.id], missing, suggest), code, job, [extraId]);
  const result = await preview(
    other.id, [job.id], reader(kras(other.id, [job])), suggest,
  );
  expect(result.rows.map((r) => r.key)).toEqual([`${job.id}:${extraId}`]);
  expectNoCatalogSentences(result);
});

it.each([
  { code: "99888", source: "99888" },
  { code: "50106", source: "50108" },
  { code: "50109", source: "50108" },
  { code: "10301", source: "10309" },
])(
  "기준4: 카탈로그 밖 $code 업종은 원래 KRAS 일 목록을 유지하고 업종별 검수를 적용한다",
  async ({ code, source }) => {
    const original = [
      { id: shared.job.id, label: "다른 업종에서도 쓰는 공정" },
      { id: "T99002", label: "시험 전용 공정" },
    ];
    const read = reader(kras(code, original, source));
    expect(labels(await firstTimeJobs(code, read))).toEqual(original);

    const ids = original.map((job) => job.id);
    const suggest = fakeSuggest((proc) => [library(`C-QA-${proc}`)]);
    const result = await preview(code, ids, read, suggest);
    expect(result.rows.map((r) => r.key).sort()).toEqual(
      // delta_10 §1 / delta_11 §1: 50109 has a van review; neither synthetic pair is in it.
      code === "50109" ? [] : ids.map((id) => `${id}:C-QA-${id}`).sort(),
    );
    expectNoCatalogSentences(result);
  },
);

it("기준4: 한식당은 옛 식당 일 목록을 유지하고 검수하지 않은 위험을 표시하지 않는다", async () => {
  const actual = await firstTimeJobs("korean", missing);
  expect(labels(actual)).toEqual(labels(FIRST_TIME_JOBS));

  const suggest = fakeSuggest((proc) =>
    proc === "T07287" ? [library(extraId)] : [],
  );
  const result = await preview("korean", actual.map((job) => job.id), missing, suggest);
  expect(result.rows.map((r) => r.key)).toEqual([]);
  expectNoCatalogSentences(result);
});

it("기준5: 비회원도 새 공정에서 회원과 같은 일과 카탈로그 위험 행을 본다", async () => {
  const job = required(
    mixed.jobs.find((item) =>
      item.id.startsWith("K") &&
      item.hazards.some((h) => h.concept.startsWith("K-") && h.severity === null),
    ),
    "중대성이 비어 있는 새 개념을 가진 새 공정이 필요합니다",
  );
  const member = await preview(mixed.id, [job.id]);
  const guest = await preview(mixed.id, [job.id], missing, fakeSuggest(), true);

  expectCatalogRows(member, mixed.id, job);
  expect(guest.rows).toEqual(member.rows);
  expect(guest.rows.map((r) => r.job)).toEqual(job.hazards.map(() => job.label));
});

it("기준5: 비회원은 제한 개수까지 선택할 수 있고 한 일을 더 선택하면 거절된다", async () => {
  const job = required(mixed.jobs.find((item) => item.id.startsWith("K")), "새 공정 필요");
  const additional = Array.from({ length: GUEST_MAX_JOBS }, (_, index) => ({
    id: `T${String(99000 + index).padStart(5, "0")}`,
    label: `한도 시험 공정 ${index}`,
  }));
  const read = reader(kras(mixed.id, additional));
  const over = [job.id, ...additional.map((item) => item.id)];
  const allowed = over.slice(0, GUEST_MAX_JOBS);

  const guest = await preview(mixed.id, allowed, read, fakeSuggest(), true);
  const member = await preview(mixed.id, allowed, read);
  expect(guest.rows).toEqual(member.rows);
  for (const h of job.hazards) {
    expect(guest.rows).toContainEqual(expect.objectContaining({
      key: `${job.id}:${h.concept}`,
      hazard: h.hazard,
    }));
  }
  await expect(preview(mixed.id, over, read, fakeSuggest(), true))
    .rejects.toMatchObject({ code: "TOO_MANY_JOBS" });
  await expect(preview(mixed.id, over, read)).resolves.toHaveProperty("rows");
});
