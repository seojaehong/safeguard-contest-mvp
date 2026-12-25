import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { createFirstTimeSuggest, supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import reviews from "@/lib/risk-v0/first-time/type-review.json";
import { BUILDING } from "@/lib/risk-v0/first-time/choices";
import { snapshotClient } from "./acceptance/helpers/batch-snapshot";
import { groupedLegal, reviewedLevel, useReview } from "./helpers/use-review";

type Sentence = { hazard: string; measure: string; level: string; basis: string };
type Job = { name: string; initial: boolean; hazards: (Sentence & { job?: string; concept?: string })[] };
type Review = {
  industry: string; typeId: string; label: string; initialJobs: string[]; moreJobs: string[];
  remove: { job: string; concept: string; hazard: string }[];
  replace: (Sentence & { job: string; concept: string; before: string })[];
  add: (Sentence & { job: string })[]; addJobs: Job[];
  mergeJobs: { to: string; jobs: string[]; keepInitialRowsFrom: string[] }[];
  renameJobs: { job: string; to: string }[];
  omitFromMore: { job: string }[]; dropEmptyJobs?: { job: string }[];
};
const read = (name: string) => readFileSync("evaluation/audit84/" + name, "utf8").replace(/^\uFEFF/, "");
const { types, construction }: { types: Review[]; construction: { addJobs: Job[] } } = JSON.parse(read("fix.json"));
// All fields are quoted. A measure may span several physical lines.
const fields = [...read("review.csv").matchAll(/"((?:[^"]|"")*)"/gu)].map(m => m[1].replaceAll('""', '"').replaceAll("\r\n", "\n"));
const expected: string[][] = [];
for (let i = 7; i < fields.length; i += 7) expected.push(fields.slice(i, i + 6));
type Rewrite = { industry: string; typeId: string; job: string; concept: string; beforeHazard: string; beforeMeasure: string; hazard: string; measure: string };
const restores: Rewrite[] = JSON.parse(readFileSync("evaluation/text84/restore.json", "utf8"));
const moves: (Rewrite & { toJob: string; toLabel: string; fromLabel: string })[] =
  JSON.parse(readFileSync("evaluation/optional85/moves.json", "utf8"));
const optionalJobs: { industry: string; typeId: string; label: string; codes: string[]; kept: { hazard: string }[]; dropped: { hazard: string }[] }[] =
  JSON.parse(readFileSync("evaluation/optional85/optional.json", "utf8"));
const matches = (a: Rewrite, b: Rewrite) => a.industry === b.industry && a.typeId === b.typeId && a.job === b.job && a.concept === b.concept;
const original: Rewrite[] = JSON.parse(readFileSync("evaluation/text84/rewrite.json", "utf8"));
// Delta 11 preserves the earlier inputs but relocates this one sentence.
const slip = original.find(row => row.typeId === "chicken" && row.job === "S-c61d59fd19933472" && row.concept === "C-SLIP_TRIP-NONE-COOKING")!;
moves.push({ ...slip, fromLabel: "기름 교체·튀김기 청소", toJob: "S-eab9e9f7715d1237", toLabel: "닭·기름 발주와 냉장 보관" });
const posture = reviews.find(r => r.typeId === "korean")!.wording.find(w => w.hazard.startsWith("낮은 개수대"))!;
const retired = original.filter(row => optionalJobs.some(job => job.industry === row.industry && job.typeId === row.typeId &&
  job.codes.includes(row.job) && job.dropped.some(d => d.hazard === row.hazard)));
const edits = original.map(row => {
  const restore = restores.find(e => matches(row, e));
  const move = moves.find(e => matches(row, e));
  return { ...row, job: move?.toJob ?? row.job, hazard: restore?.hazard ?? row.hazard, measure: row.typeId === "pub" && row.hazard === posture.hazard ? posture.measure : restore?.measure ?? row.measure };
});
const edited = new Map(edits.map(row => [JSON.stringify([row.beforeHazard, row.beforeMeasure]), row]));
// Sentences completed from KOSHA guides on December 24. Each one replaces exactly one earlier pair.
const revisions: { typeId: string; currentHazard: string; currentMeasure: string; hazard: string; measure: string }[] =
  JSON.parse(readFileSync("evaluation/kosha261224/revisions.json", "utf8"));
function revise<T extends { hazard: string; measure: string }>(typeId: string, row: T): T {
  const next = revisions.find(r => r.typeId === typeId && r.currentHazard === row.hazard && r.currentMeasure === row.measure);
  return next ? { ...row, hazard: next.hazard, measure: next.measure } : row;
}
const finalEdits = edits.map(row => revise(row.typeId, row));
function rewritten(hazard: string, measure: string) {
  return edited.get(JSON.stringify([hazard, measure])) ?? { hazard, measure };
}
const reader = supabaseHazardSuggestionReader(snapshotClient().client);
const suggest = createFirstTimeSuggest(reader, { excludeNoncommercial: true });
const candidates: { id: string; hazard: string; measures: string[] }[] = [];
const record = (id: string, hazard: string, measure: string) => candidates.push({ id, hazard, measures: measure.split("\n") });

describe("reviewed initial and optional work", () => {
  it("accounts for the complete review", () => {
    expect(types).toHaveLength(84);
    expect(expected).toHaveLength(983);
    expect(new Set(expected.map(r => r[0]))).toEqual(new Set(types.map(t => t.label)));
  });
  it("applies every rewrite at its exact screen key in both the proposal and draft", async () => {
    expect(retired).toHaveLength(1);
    const removed = useReview.removeRows;
    const pending = new Set(finalEdits.filter(row => !retired.some(e => matches(row, e)) && !removed.some(e => matches(row, { ...row, ...e }) && e.hazard === row.hazard)));
    const missing: string[] = [];
    expect(edits).toHaveLength(1096);
    for (const { industry: business, typeId } of reviews) {
      const jobs = await firstTimeJobs(business, reader.firstTimeIndustry, typeId);
      const targets = finalEdits.filter(e => e.industry === business && e.typeId === typeId);
      const seen = new Set<string>();
      const selections = [jobs.filter(j => j.initial).flatMap(j => j.codes ?? [j.id]),
        ...jobs.filter(j => !j.initial && targets.some(e => (j.codes ?? [j.id]).includes(e.job))).map(j => j.codes ?? [j.id])];
      for (const ids of selections) {
        const input = { answers: { business, typeId, jobs: ids, presence: {} }, suggest };
        const preview = await firstTimePreview(input);
        const draft = await firstTimeDraft(input);
        for (const id of new Set(preview.rows.flatMap(row => row.alsoIn ?? []))) {
          const remaining = await firstTimePreview({ answers: { business, typeId, jobs: [id] }, suggest });
          for (const row of preview.rows.filter(r => r.alsoIn?.includes(id))) {
            expect(remaining.rows).toContainEqual(expect.objectContaining({ hazard: row.hazard, controlMeasure: row.controlMeasure }));
          }
        }
        for (const row of preview.rows) {
          expect(seen.has(row.hazard), business + "/" + typeId + "/" + row.hazard).toBe(false);
          seen.add(row.hazard);
          const edit = targets.find(e => e.job + ":" + e.concept === row.key);
          if (!edit) continue;
          const saved = draft.rows.find(r => r.jobId === edit.job && r.conceptId === edit.concept);
          if (row.hazard !== edit.hazard || row.controlMeasure !== edit.measure ||
            saved?.fields.hazard !== edit.hazard || saved.fields.controlMeasure !== edit.measure) {
            missing.push([business, typeId, row.key].join("/"));
          }
          pending.delete(edit);
        }
      }
    }
    expect([...pending].map(e => [e.industry, e.typeId, e.job, e.concept])).toEqual([]);
    expect(missing, "Unapplied rows: " + missing.length).toHaveLength(0);
  }, 45000);

  // The large pre-review dump is kept outside the repository.
  it.skipIf(!existsSync("evaluation/audit84/dump.json"))("matches each removal and replacement to the original job, concept and text", () => {
    const dump: { label: string; rows: { jobId: string; conceptId: string; fields: { hazard: string } }[] }[] = JSON.parse(read("dump.json"));
    for (const t of types) {
      const before = dump.find(d => d.label === t.label)!.rows;
      const changes = reviews.find(r => r.industry === t.industry && r.typeId === t.typeId)!.changes;
      expect(changes).toHaveLength(t.remove.length + t.replace.length);
      const actions = [
        ...t.remove.map(item => ({ item, hazard: item.hazard, replacement: null })),
        ...t.replace.map(item => ({ item, hazard: item.before, replacement: { hazard: item.hazard, measure: item.measure } }))
      ];
      for (const { item, hazard, replacement } of actions) {
        expect(before.find(r => r.jobId === item.job && r.conceptId === item.concept)?.fields.hazard, t.label).toBe(hazard);
        const change = changes.find(c => c.job === item.job && c.concept === item.concept && c.before === hazard);
        expect(change, t.label).toBeDefined();
        if (replacement) expect(change).toMatchObject({ replacement });
        else expect(change).not.toHaveProperty("replacement");
      }
    }
  });
  async function compareType(t: Review) {
    const business = t.industry, typeId = t.typeId;
    const updated = (hazard: string, measure: string) => revise(typeId, rewritten(hazard, measure));
    const choices = await firstTimeJobs(business, reader.firstTimeIndustry, typeId);
    const initial = choices.filter(j => j.initial);
    const codes = (label: string) => choices.filter(j => j.label === label).flatMap(j => j.codes ?? [j.id]);
    const moved = moves.filter(e => e.industry === business && e.typeId === typeId)
      .map(m => ({ ...m, hazard: restores.find(e => matches(e, m))?.hazard ?? m.hazard }));
    const here = (e: { industry: string; typeId: string }) => e.industry === business && e.typeId === typeId;
    const dropped = useReview.removeJobs.filter(here).map(e => e.label);
    const extras = optionalJobs.filter(e => here(e) && !dropped.includes(e.label));
    const added = useReview.addRows.filter(here);
    const gone = useReview.removeRows.filter(here);
    const merged = moved.filter(e => e.fromLabel === "부품 교환과 정비");
    expect(initial.map(j => j.label)).toEqual(t.initialJobs.filter(label => !merged.some(m => m.fromLabel === label)));
    expect(choices.filter(j => !j.initial).map(j => j.label)).toEqual([...extras.filter(e => e.kept.length).map(e => e.label), ...useReview.addJobs.filter(here).map(e => e.label)]);
    for (const rename of t.renameJobs) expect(codes(rename.to)).toContain(rename.job);
    for (const merge of t.mergeJobs) {
      const prior = merge.keepInitialRowsFrom.length ? merge.keepInitialRowsFrom : merge.jobs;
      for (const id of prior) {
        // A sentence can move while other sentences stay in the original group.
        const stays = edits.some(e => e.industry === business && e.typeId === typeId && e.job === id);
        const relocation = !stays ? moved.find(m => m.job === id && m.fromLabel === merge.to) : undefined;
        expect(codes(relocation?.toLabel ?? merge.to)).toContain(id);
      }
    }
    const jobs = initial.flatMap(j => j.codes ?? [j.id]);
    for (const skip of [...t.omitFromMore, ...t.dropEmptyJobs ?? []]) expect(choices.map(j => j.id)).not.toContain(skip.job);
    const answers = { business, typeId, jobs, presence: {} };
    const { rows } = await firstTimeDraft({ answers, suggest });
    const actual = rows.map(r => [t.label, r.fields.process, r.fields.hazard, r.fields.controlMeasure, r.recommended?.riskLevel,
      [...t.replace, ...t.add].some(h => updated(h.hazard, h.measure).hazard === r.fields.hazard) ? r.origin.source ?? "" : r.fields.legalRequirement || r.origin.source || ""]);
    expect(actual.map(r => JSON.stringify(r)).sort()).toEqual([...added.filter(r => r.initial).map(r => JSON.stringify([t.label, r.label, r.hazard, r.measure, r.level, ""])), ...expected.filter(r => r[0] === t.label && !gone.some(g => g.hazard === updated(r[2], r[3]).hazard)).map(r => {
      const copy = updated(r[2], r[3]);
      return JSON.stringify([r[0], moved.find(m => m.hazard === copy.hazard)?.toLabel ?? r[1], copy.hazard, typeId === "pub" && copy.hazard === posture.hazard ? posture.measure : copy.measure, reviewedLevel(t, copy.hazard, r[4]), groupedLegal(r[5])]);
    })].sort());
    for (const r of rows) if (!added.some(a => a.hazard === r.fields.hazard)) record(t.label + "/" + r.jobId + "/" + r.conceptId, r.fields.hazard!, r.fields.controlMeasure!);
    for (const r of t.remove) expect(rows.some(row => row.jobId === r.job && row.conceptId === r.concept)).toBe(false);
    for (const r of [...t.replace, ...t.add]) if (!gone.some(g => g.hazard === updated(r.hazard, r.measure).hazard)) expect(rows.some(row => (row.jobId === r.job || moved.some(m => m.job === r.job && m.toJob === row.jobId)) && row.fields.hazard === updated(r.hazard, r.measure).hazard &&
      (!("concept" in r) || r.concept === row.conceptId))).toBe(true);
    for (const job of t.addJobs.filter(j => !dropped.includes(j.name))) {
      const optional = await firstTimeDraft({ answers: { ...answers, jobs: codes(job.name) }, suggest });
      expect(optional.rows.map(r => [r.fields.process, r.fields.hazard, r.fields.controlMeasure, r.recommended?.riskLevel, r.origin.source ?? ""]))
        .toEqual(job.hazards.filter(h => !retired.some(e => e.industry === business && e.typeId === typeId && e.beforeHazard === h.hazard)).map(h => {
          const copy = updated(h.hazard, h.measure);
          return [job.name, copy.hazard, copy.measure, reviewedLevel(t, copy.hazard, h.level), groupedLegal(h.basis)];
        }));
      for (const r of optional.rows) record(t.label + "/optional/" + r.jobId + "/" + r.conceptId, r.fields.hazard!, r.fields.controlMeasure!);
    }
  }
  it("checks every delivered sentence, including optional jobs and construction, against reviewed inputs", async () => {
    for (const t of types) await compareType(t);
    const jobs = await firstTimeJobs(BUILDING.id, reader.firstTimeIndustry);
    expect(jobs.map(j => j.label)).toEqual(construction.addJobs.map(j => j.name));
    for (const [index, job] of construction.addJobs.entries()) {
      const choice = jobs[index];
      expect(choice.initial).toBe(job.initial);
      const answers = { business: BUILDING.id, jobs: choice.codes ?? [choice.id] };
      const { rows } = await firstTimePreview({ answers, suggest });
      expect(rows).toHaveLength(job.hazards.length);
      for (const h of job.hazards) {
        const copy = revise("building", rewritten(h.hazard, h.measure));
        const row = rows.find(r => r.hazard === copy.hazard)!;
        expect(row).toMatchObject({ job: job.name, controlMeasure: copy.measure });
        if (h.job) expect(row.key).toBe(h.job + ":" + h.concept);
        record("building/" + row.key, row.hazard, row.controlMeasure);
      }
    }

    if (!existsSync("evaluation/audit84/candidates.json")) return expect(candidates).toHaveLength(1097 - useReview.removeRows.length);
    const reference: typeof candidates = JSON.parse(read("candidates.json"));
    const pairs = (rows: typeof candidates) => rows.map(({ hazard, measures }) => JSON.stringify([hazard, measures])).sort();
    expect(reference).toHaveLength(1098);
    expect(candidates).toHaveLength(1097);
    // The older reference predates the KOSHA revisions, so compare each revised pair by its earlier text.
    const applied = new Set<string>();
    const earlier = candidates.map(row => {
      const revision = revisions.find(r => r.hazard === row.hazard && r.measure === row.measures.join("\n"));
      if (!revision) return row;
      applied.add(revision.hazard + revision.measure);
      return { ...row, hazard: revision.currentHazard, measures: revision.currentMeasure.split("\n") };
    });
    // first-time-reviewed-pairs covers work that is only offered in the add list.
    expect(revisions.filter(r => !optionalJobs.some(j => j.typeId === r.typeId && j.kept.some(k => k.hazard === r.currentHazard)) && !applied.has(r.hazard + r.measure)).map(r => [r.typeId, r.hazard])).toEqual([]);
    expect(pairs(earlier)).toEqual(pairs(reference.filter(r => r.id !== "40/optional/폐오일·폐부품 처리/0").map(r => {
      const copy = rewritten(r.hazard, r.measures.join("\n"));
      return { id: r.id, hazard: copy.hazard, measures: copy.measure.split("\n") };
    })));
    if (process.env.DELTA8_CANDIDATES) writeFileSync(process.env.DELTA8_CANDIDATES, JSON.stringify(candidates));
  }, 45000);
});
