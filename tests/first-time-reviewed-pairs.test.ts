import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { parseFirstTimeAnswers } from "@/lib/risk-v0/first-time/create";
import { memoryRiskFileStore } from "@/lib/risk-v0/file-store";
import { createFirstTimeSuggest, supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { createLedgerService } from "@/lib/risk-v0/ledger-service";
import { buildFirstTimeDraft, type DraftRow } from "@/lib/risk-v0/first-time/draft";
import { businessType } from "@/lib/risk-v0/first-time/business-types";
import { industryOptions } from "@/lib/risk-v0/first-time/industry-options";
import { snapshotClient } from "./acceptance/helpers/batch-snapshot";
import { recommendFromSeverity } from "@/lib/risk-v0/first-time/draft";
import { groupedLegal, reviewedLevel, useReview } from "./helpers/use-review";
import { fakeWorker, memoryLedger } from "./helpers/risk-ledger-fakes";

type Key = { industry: string; typeId: string; job: string; concept: string };
type Pair = { hazard: string; measure: string };
type Snapshot = Pick<Key, "industry" | "typeId"> & { base: DraftRow[] };
type Optional = Pick<Key, "industry" | "typeId"> & {
  label: string; codes: string[]; kept: (Pick<Key, "job" | "concept"> & Pair & { level: string | null })[];
};
const read = (file: string) => JSON.parse(readFileSync("evaluation/" + file + ".json", "utf8"));
const snapshots: Snapshot[] = read("optional85/snapshot");
const optional: Optional[] = read("optional85/optional");
const moves: (Key & { toJob: string; toLabel: string })[] = read("optional85/moves");
const restores: (Key & Pair & { currentHazard: string; currentMeasure: string })[] = read("text84/restore");
// Sentences completed from KOSHA guides on December 24. Each one replaces exactly one earlier pair.
const revisions: { typeId: string; currentHazard: string; currentMeasure: string; hazard: string; measure: string }[] =
  JSON.parse(readFileSync("evaluation/kosha261224/revisions.json", "utf8"));
function revise<T extends { hazard: string; measure: string }>(typeId: string, row: T): T {
  const next = revisions.find(r => r.typeId === typeId && r.currentHazard === row.hazard && r.currentMeasure === row.measure);
  return next ? { ...row, hazard: next.hazard, measure: next.measure } : row;
}
for (const row of restores) Object.assign(row, revise(row.typeId, row));
for (const job of optional) job.kept = job.kept.map(row => revise(job.typeId, row));
const reader = supabaseHazardSuggestionReader(snapshotClient().client);
const suggest = createFirstTimeSuggest(reader, { excludeNoncommercial: true });
const pair = (hazard?: string, measure?: string) => JSON.stringify([hazard, measure ?? ""]);

it("restricts every initial, reduced, extended and full selection to reviewed pairs in preview and storage", async () => {
  expect(snapshots).toHaveLength(85);
  expect(restores).toHaveLength(95);
  expect(moves).toHaveLength(3);
  expect(optional).toHaveLength(177);
  expect(optional.flatMap(j => j.kept)).toHaveLength(280);
  const pending = new Set([...restores, ...moves]);
  const failures: string[] = [];
  let cases = 0;
  let initialRows = 0;
  for (const { industry: business, typeId, base } of snapshots) {
    const here = (row: Pick<Key, "industry" | "typeId">) => row.industry === business && row.typeId === typeId;
    const added = useReview.addRows.filter(here);
    const gone = (job: string, concept: string | undefined) => useReview.removeRows.some(r => here(r) && r.job === job && r.concept === concept);
    const newJobs = useReview.addJobs.filter(here).map(j => ({ ...j, kept: added.filter(r => r.label === j.label) }));
    const additions = [...optional.filter(j => here(j) && !useReview.removeJobs.some(r => here(r) && r.label === j.label)), ...newJobs]
      .map(j => ({ ...j, kept: [...j.kept.map(k => ({ ...k, level: reviewedLevel({ industry: business, typeId }, k.hazard, k.level) ?? null })), ...added.filter(r => !r.initial && r.label === j.label && !j.kept.some(k => k.hazard === r.hazard))] }));
    // Delta 11 supersedes two entries of the December 24 snapshot.
    if (typeId === "chicken") moves.push({ industry: business, typeId, job: "S-c61d59fd19933472",
      concept: "C-SLIP_TRIP-NONE-COOKING", toJob: "S-eab9e9f7715d1237", toLabel: "닭·기름 발주와 냉장 보관" });
    if (typeId === "pub") {
      const sink = base.find(row => row.fields.hazard?.startsWith("낮은 개수대"))!;
      const measure = reviews.find(r => r.typeId === "korean")!.wording.find(w => w.hazard === sink.fields.hazard)!.measure;
      const restore = restores.find(r => here(r) && r.concept === sink.conceptId);
      if (restore) restore.measure = measure;
      else sink.fields.controlMeasure = measure;
    }
    const expected = [...base.filter(row => !gone(row.jobId, row.conceptId)).map(row => {
      const same = (e: Key) => here(e) && e.job === row.jobId && e.concept === row.conceptId;
      const restore = restores.find(same);
      const move = moves.find(same);
      if (restore) {
        expect([row.fields.hazard, row.fields.controlMeasure]).toEqual([restore.currentHazard, restore.currentMeasure]);
        pending.delete(restore);
      }
      if (move) pending.delete(move);
      return revise(typeId, { job: move?.toJob ?? row.jobId, alsoIn: row.alsoIn, concept: row.conceptId,
        process: move?.toLabel ?? row.fields.process, hazard: restore?.hazard ?? row.fields.hazard ?? "",
        measure: restore?.measure ?? row.fields.controlMeasure ?? "", level: row.recommended?.riskLevel ?? null });
    }), ...added.filter(r => r.initial).map(r => ({ job: r.job, alsoIn: undefined, concept: r.concept, process: r.label, hazard: r.hazard, measure: r.measure, level: r.level }))];
    // The earlier rows keep their order inside a job; rows of one job name stay together. An added row only has to appear once, with its own job.
    const isAdded = (key: string) => added.some(r => r.job + ":" + r.concept === key);
    const byText = (rows: string[][], old: boolean) => { const picked = rows.filter(r => isAdded(r[0]) !== old); return picked.sort((a, b) => old ? a[1].localeCompare(b[1]) : a[2].localeCompare(b[2])); };
    const allowed = new Set([...expected, ...additions.flatMap(j => j.kept)].map(r => pair(r.hazard, r.measure)));
    const menu = await firstTimeJobs(business, reader.firstTimeIndustry, typeId);
    const initial = menu.filter(j => j.initial);
    const more = menu.filter(j => !j.initial);
    expect(more.map(j => [j.label, j.codes ?? [j.id]])).toEqual(additions.filter(j => j.kept.length).map(j => [j.label, j.codes]));
    for (const { label, codes, kept } of additions) {
      const answers = parseFirstTimeAnswers({ business, typeId, jobs: codes, presence: {} }, { allIndustries: true });
      const { rows } = await firstTimeDraft({ answers, suggest });
      const actual = rows.map(r => [r.jobId, r.conceptId, r.fields.process, r.fields.hazard, r.fields.controlMeasure, r.recommended?.riskLevel ?? null]);
      expect(actual, typeId + "/" + label).toEqual(kept.map(k => [k.job, k.concept, label, k.hazard, k.measure, k.level]));
    }
    const selections = [initial, ...initial.map(skip => initial.filter(j => j !== skip)),
      ...more.map(job => [...initial, job]), [...initial, ...more]];
    for (const [index, selection] of selections.entries()) {
      cases++;
      const jobs = selection.flatMap(j => j.codes ?? [j.id]);
      // The only remaining job cannot be unchecked in the picker. Empty job lists request the default.
      const answers = parseFirstTimeAnswers({ business, typeId, jobs, presence: {} }, { allIndustries: true });
      const input = { answers, suggest, readIndustry: reader.firstTimeIndustry };
      const preview = await firstTimePreview(input);
      const required = [...expected.filter(r => !jobs.length || jobs.includes(r.job) || r.alsoIn?.some(id => jobs.includes(id))),
        ...additions.filter(j => j.codes.some(id => jobs.includes(id))).flatMap(j => j.kept)];
      const user = randomUUID();
      const scope = { organizationId: randomUUID(), siteId: randomUUID() };
      const mem = memoryRiskFileStore("http://127.0.0.1:9");
      const ledger = memoryLedger([{ id: scope.organizationId, name: "Org", owner_id: user }],
        [{ id: scope.siteId, organization_id: scope.organizationId, name: "Site" }]);
      const service = createLedgerService({ store: ledger.store, files: mem.store, runJob: fakeWorker(mem, []),
        scopeReader: ledger.reader, newId: randomUUID, today: () => "2026-12-24" });
      const { cycleId } = await service.createFirstTimeCycle(user, scope, input);
      const saved = (await service.listAssessments(user, scope, cycleId)).assessments.map(r => r.fields);
      expect((await firstTimePreview({ ...input, guest: true })).rows).toEqual(preview.rows);
      if (!index) {
        expect(preview.rows.length).toBeGreaterThanOrEqual(8);
        initialRows += saved.length;
        const shown = preview.rows.map(r => [r.key, r.job, r.hazard ?? "", r.controlMeasure ?? ""]);
        const wanted = expected.map(r => [r.job + ":" + r.concept, r.process ?? "", r.hazard, r.measure]);
        for (const old of [true, false]) expect(byText(shown, old), typeId).toEqual(byText(wanted, old));
        expect(saved.map(r => r.process)).toEqual(preview.rows.map(r => r.job));
        const original = structuredClone(base).filter(row => !gone(row.jobId, row.conceptId));
        for (const row of original) {
          const same = (e: Key) => here(e) && e.job === row.jobId && e.concept === row.conceptId;
          const restore = restores.find(same);
          const move = moves.find(same);
          if (restore) {
            if (row.question.text === restore.currentHazard) row.question.text = restore.hazard;
            row.fields.hazard = restore.hazard;
            row.fields.controlMeasure = restore.measure;
          }
          const next = revise(typeId, { hazard: row.fields.hazard ?? "", measure: row.fields.controlMeasure ?? "" });
          if (row.question.text === row.fields.hazard) row.question.text = next.hazard;
          row.fields.hazard = next.hazard;
          row.fields.controlMeasure = next.measure;
          const level = reviewedLevel({ industry: business, typeId }, row.fields.hazard, null);
          if (level && row.recommended) row.recommended = recommendFromSeverity(level === "상" ? 4 : level === "중" ? 3 : 2)!;
          if (row.origin.source) row.origin.source = groupedLegal(row.origin.source);
          if (row.fields.legalRequirement) row.fields.legalRequirement = groupedLegal(row.fields.legalRequirement);
          if (move) {
            row.jobId = row.origin.jobId = move.toJob;
            row.fields.process = move.toLabel;
          }
        }
        // 이름이 같은 일은 한곳에 모이므로 일 안의 순서만 견준다
        const byJob = (a: { fields: { process?: string } }, b: { fields: { process?: string } }) => (a.fields.process ?? "").localeCompare(b.fields.process ?? "");
        expect((await firstTimeDraft(input)).rows.filter(r => !added.some(a => a.job === r.jobId && a.concept === r.conceptId)).sort(byJob), typeId).toEqual([...original].sort(byJob));
      }
      const label = [business, typeId, index].join("/");
      for (const [stage, rows] of [["preview", preview.rows], ["saved", saved]] as const) {
        expect(rows.map(r => pair(r.hazard, r.controlMeasure)).sort(), label + "/" + stage)
          .toEqual(required.map(r => pair(r.hazard, r.measure)).sort());
        const seen = new Set<string>();
        for (const { hazard, controlMeasure } of rows) {
          if (!hazard?.trim() || !controlMeasure?.trim() || hazard.includes("현장에서 확인해 적어 주세요") ||
            seen.has(hazard) || !allowed.has(pair(hazard, controlMeasure))) failures.push([label, stage, hazard].join(" "));
          seen.add(hazard ?? "");
        }
      }
      if (JSON.stringify(saved.map(r => pair(r.hazard, r.controlMeasure))) !==
        JSON.stringify(preview.rows.map(r => pair(r.hazard, r.controlMeasure)))) failures.push(label + " mismatch");
    }
  }
  expect([...pending]).toEqual([]);
  expect(initialRows).toBe(1015 + useReview.addRows.filter(r => r.initial).length - useReview.removeRows.length);
  expect(cases).toBe(700);
  expect(failures.slice(0, 8)).toEqual([]);
}, 180000);
it("marks only industries with a reviewed type and still decodes old all selections", async () => {
  for (const industry of industryOptions.filter(item => item.types?.length)) {
    expect(Boolean(industry.reviewed), industry.id).toBe(snapshots.some(t => t.industry === industry.id));
  }
  const answers = parseFirstTimeAnswers({ business: "90504", typeId: "all", jobs: [], presence: {} }, { allIndustries: true });
  expect((await firstTimeDraft({ answers, suggest })).jobs.length).toBeGreaterThan(0);
});

it("rejects changes to either field even for the same job and concept", () => {
  const answers = { business: "91001", typeId: "online", jobs: ["T01160"], presence: {} };
  const def = businessType(answers.business, answers.typeId)!.definition;
  const row = def.wording!.find(r => r.job === answers.jobs[0])!;
  const readRows = (hazard: string, measure: string) => buildFirstTimeDraft(answers, new Map([[row.job, [{
    source: "supplement" as const, id: row.concept, hazard, measures: [measure],
    harm: null, task: null, agent: null, severity: null, legalBasis: []
  }]]]), def).rows;
  expect(readRows(row.beforeHazard, row.beforeMeasure)[0].fields).toMatchObject({ hazard: row.hazard, controlMeasure: row.measure });
  expect(readRows(row.beforeHazard, "미검수")).toEqual([]);
  expect(readRows("미검수", row.beforeMeasure)).toEqual([]);
});

it.each(["korean", "chinese"])("uses the reviewed set for legacy %s jobs", async business => {
  const jobs = (await firstTimeJobs(business, reader.firstTimeIndustry)).map(j => j.id);
  const { rows } = await firstTimePreview({ answers: { business, jobs }, suggest });
  const all = (await firstTimeJobs("91002", reader.firstTimeIndustry, business)).flatMap(j => j.codes ?? [j.id]);
  const typed = await firstTimePreview({ answers: { business: "91002", typeId: business, jobs: all }, suggest });
  const allowed = new Set(typed.rows.map(r => pair(r.hazard, r.controlMeasure)));
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every(r => allowed.has(pair(r.hazard, r.controlMeasure)))).toBe(true);
});

import reviews from "@/lib/risk-v0/first-time/type-review.json";
it.each([undefined, "all"])("D12-2 rejects excluded retired keys for %s", async typeId => {
  const answers = { business: "91002", typeId, jobs: ["T05538","T07284"], presence: { "T07284:C-TRAFFIC-NONE-GENERAL": "no" as const } };
  await expect(firstTimeDraft({ answers, suggest, readIndustry: reader.firstTimeIndustry })).rejects.toThrow("화면을 새로고침해 주세요");
});
it.each(["all", undefined])("D11-01 limits old %s answers to reviewed pairs", async typeId => {
  for (const business of ["91002", "90504"]) {
    const allowed = new Set(reviews.filter(r => r.industry === business).flatMap(r => r.wording.map(w => pair(w.hazard, w.measure))));
    const answers = { business, typeId, jobs: business === "91002" ? [] : ["T01085"], presence: {} };
    const { rows } = await firstTimeDraft({ answers, suggest, readIndustry: reader.firstTimeIndustry });
    if (business === "91002") expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter(r => !allowed.has(pair(r.fields.hazard, r.fields.controlMeasure))).length).toBe(0);
  }
});
it("D11-20 uses the reviewed posture measure and moves the chicken risk", async () => {
  const draft = (typeId: string) => firstTimeDraft({ answers: { business: "91002", typeId, jobs: [], presence: {} }, suggest });
  const sink = (await draft("pub")).rows.find(r => r.fields.hazard?.startsWith("낮은 개수대"));
  expect.soft(sink?.fields.controlMeasure).toBe(reviews.find(r => r.typeId === "korean")!.wording.find(w => w.hazard === sink?.fields.hazard)?.measure);
  const slip = (await draft("chicken")).rows.find(r => r.fields.hazard?.startsWith("식재료를 나르다"));
  expect(slip?.fields.process).toBe("닭·기름 발주와 냉장 보관");
});
