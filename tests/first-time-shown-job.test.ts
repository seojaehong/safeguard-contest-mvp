import { expect, it } from "vitest";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { createFirstTimeSuggest, supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import plans from "@/lib/risk-v0/first-time/type-processes.json";
import { snapshotClient } from "./acceptance/helpers/batch-snapshot";

const reader = supabaseHazardSuggestionReader(snapshotClient().client);
const suggest = createFirstTimeSuggest(reader, { excludeNoncommercial: true });

// 화면에 보이는 일과 같은 이름을 껐는데 위험이 남으면 안 된다. 「봉제 공장 · 봉제」처럼 고르기에만 앞말이 붙는 것은 괜찮다
it("위험은 그 위험을 끌 수 있는 일의 이름 아래에 보인다", async () => {
  const wrong: string[] = [];
  let checked = 0;
  const list: { industry: string; types: { id: string }[] }[] = plans;
  for (const { industry: business, types } of list) {
    for (const typeId of [...types.map(type => type.id), "all"]) {
      const options = await firstTimeJobs(business, reader.firstTimeIndustry, typeId).catch(() => null);
      if (!options) continue; // 유형을 꼭 골라야 하는 업종에는 all 이 없다
      const name = (job: (typeof options)[number]) => job.displayLabel ?? job.label;
      const { rows } = await firstTimePreview({ suggest, readIndustry: reader.firstTimeIndustry,
        answers: { business, typeId, jobs: options.flatMap(job => job.codes ?? [job.id]) } });
      for (const row of rows) {
        const owner = options.find(job => (job.codes ?? [job.id]).includes(row.key.split(":")[0]));
        const same = options.find(job => name(job) === row.job);
        checked++;
        if (!owner || (same && name(owner) !== row.job)) wrong.push([business, typeId, row.key, row.job, owner && name(owner)].join(" / "));
      }
    }
  }
  expect(checked).toBeGreaterThan(5000);
  expect(wrong).toEqual([]);
}, 90000);

// 유형이 없는 업종(운동용구제조업 등)도 본다
const everyType = plans.flatMap(({ industry: business, types }: { industry: string; types: { id: string }[] }) =>
  (types.length ? [...types.map(type => type.id), "all"] : [undefined]).map(typeId => ({ business, typeId })));

it("고르기에 이름이 같은 일이 두 칸으로 나오지 않고, 제안과 평가표의 일 이름이 같다", async () => {
  const wrong: string[] = [];
  let checked = 0;
  for (const { business, typeId } of everyType) {
    const options = await firstTimeJobs(business, reader.firstTimeIndustry, typeId).catch(() => null);
    if (!options) continue;
    const names = options.map(job => job.displayLabel ?? job.label);
    if (new Set(names).size !== names.length) wrong.push([business, typeId, "같은 이름"].join(" / "));
    // 기본 일만, 그리고 이름이 같은 다른 일까지 모두 가진 옛 답
    for (const jobs of [options.filter(job => job.initial || !typeId).flatMap(job => job.codes ?? [job.id]),
      options.flatMap(job => [...(job.codes ?? [job.id]), ...(job.twins ?? [])])]) {
      if (!jobs.length) continue;
      const input = { suggest, readIndustry: reader.firstTimeIndustry, answers: { business, ...(typeId && { typeId }), jobs, presence: {} } };
      const { rows } = await firstTimePreview(input);
      const draft = new Map((await firstTimeDraft(input)).rows.map(row => [row.jobId + ":" + row.conceptId, row.fields.process]));
      const owner = new Map<string, string>();
      for (const row of rows) {
        checked++;
        const own = options.find(job => [...(job.codes ?? [job.id]), ...(job.twins ?? [])].includes(row.key.split(":")[0]));
        const name = own ? own.displayLabel ?? own.label : "";
        if ((owner.get(row.job) ?? name) !== name) wrong.push([business, typeId, row.job, name, "한 묶음에 두 일"].join(" / "));
        owner.set(row.job, name);
        // 고르기에만 앞말이 붙는 것은 괜찮고, 글자가 달라지면 안 된다
        if (own && name !== row.job && !name.endsWith(" · " + row.job)) wrong.push([business, typeId, row.job, name, "다른 이름"].join(" / "));
        if (draft.get(row.key) !== row.job) wrong.push([business, typeId, row.key, row.job, draft.get(row.key)].join(" / "));
      }
    }
  }
  expect(checked).toBeGreaterThan(5000);
  expect(wrong).toEqual([]);
}, 120000);
