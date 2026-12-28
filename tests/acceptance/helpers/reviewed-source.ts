import { readFileSync } from "node:fs";

type Pair = { hazard: string; measure: string };
type SourceRow = Pair & { industry: string; typeId: string; job: string; concept: string };
type Edit = SourceRow & { beforeHazard: string; beforeMeasure: string };
type Restore = SourceRow & { currentHazard: string; currentMeasure: string };
type Move = Pick<SourceRow, "industry" | "typeId" | "job" | "concept"> & { toJob: string; toLabel: string };
type Option = { industry: string; typeId: string; label: string; codes: string[]; kept: (Pair & { job: string; concept: string })[]; dropped: { hazard: string }[] };
const read = <T>(path: string): T => JSON.parse(readFileSync("evaluation/" + path, "utf8")) as T;
export const pair = (hazard: string, measure: string) => JSON.stringify([hazard, measure]);
export const businessKey = ({ industry, typeId }: { industry: string; typeId: string }) => industry + ":" + typeId;
export const rowKey = ({ job, concept }: { job: string; concept: string }) => job + ":" + concept;
export const sorted = (values: Iterable<string>) => [...values].sort();

function auditCsv(path: string) {
  // A quoted CSV record can span several physical lines in the control column.
  const fields = /"((?:[^"]|"")*)"([,\r\n]|$)/gu;
  const result: string[][] = [];
  let row: string[] = [];
  for (const field of readFileSync("evaluation/" + path, "utf8").matchAll(fields)) {
    row.push(field[1].replaceAll('""', '"'));
    if (field[2] !== ",") { result.push(row); row = []; }
  }
  return result.slice(1).map(([business, job, hazard, measure, , , , , code, concept]) =>
    ({ business, job, hazard, measure, code, concept, source: path }));
}

const edits = read<Edit[]>("text84/rewrite.json");
export const restored = read<Restore[]>("text84/restore.json");
export const revisions = read<Restore[]>("kosha261224/revisions.json");
/** delta_21 67~69항: 실사용 검수 뒤 새로 넣은 줄·일과 뺀 줄·일. 문장만 고친 줄은 revisions.json 에 있다. */
const use = read<{ addRows: (SourceRow & { label: string; initial: boolean })[]; removeRows: Pick<SourceRow, "industry" | "typeId" | "concept" | "hazard">[];
  addJobs: Omit<Option, "kept" | "dropped">[]; removeJobs: Omit<Option, "kept" | "dropped">[] }>("use261225/changes.json");
const lost = use.addRows.filter(row => !row.initial && ![...read<Option[]>("optional85/optional.json"), ...use.addJobs].some(job => businessKey(job) === businessKey(row) && job.label === row.label));
if (lost.length) throw Error("Approved optional row has no job: " + lost[0].hazard);
const moves = read<Move[]>("optional85/moves.json");
// Delta 11 moves this risk to the purchasing and storage job.
moves.push({ industry: "91002", typeId: "chicken", job: "S-c61d59fd19933472",
  concept: "C-SLIP_TRIP-NONE-COOKING", toJob: "S-eab9e9f7715d1237", toLabel: "닭·기름 발주와 냉장 보관" });
export const options = [
  ...read<Option[]>("optional85/optional.json").filter(row => !use.removeJobs.some(gone => businessKey(gone) === businessKey(row) && gone.label === row.label)),
  ...use.addJobs.map(row => ({ ...row, kept: [], dropped: [] })),
].map(row => ({ ...row, kept: [...row.kept, ...use.addRows.filter(add => !add.initial && businessKey(add) === businessKey(row) && add.label === row.label)
  .map(({ job, concept, hazard, measure }) => ({ job, concept, hazard, measure }))] }));
export const audits = [...auditCsv("audit84/review.csv"), ...auditCsv("audit84/construction.csv")];
const auditNames = new Set(audits.map(row => row.business));
export const groups = new Map<string, Edit[]>();
for (const edit of edits) {
  const key = businessKey(edit);
  const group = groups.get(key) ?? [];
  group.push(edit);
  groups.set(key, group);
}
export const restoreIndex = new Map(restored.map(row => [businessKey(row) + "/" + rowKey(row), row]));
const moveIndex = new Map(moves.map(row => [businessKey(row) + "/" + rowKey(row), row]));
const revisionIndex = new Map(revisions.map(row => [businessKey(row) + "/" + pair(row.currentHazard, row.currentMeasure), row]));
const koreanSink = edits.find(row => row.typeId === "korean" && row.hazard.startsWith("낮은 개수대"));
if (!koreanSink) throw Error("Missing reviewed Korean restaurant sink measure");
export const revisePair = (business: Pick<SourceRow, "industry" | "typeId">, row: Pair): Pair => {
  const revised = revisionIndex.get(businessKey(business) + "/" + pair(row.hazard, row.measure)) ?? row;
  // Delta 11 reuses the reviewed Korean restaurant measure for the same pub risk.
  return business.typeId === "pub" && revised.hazard === koreanSink.hazard ? koreanSink : revised;
};
const originals = (rows: Edit[]) => new Map(rows.map(row => [pair(row.beforeHazard, row.beforeMeasure), row]));
export const reviewedBusiness = [...auditNames].map(label => {
  const source = audits.filter(row => row.business === label);
  // The CSV identifies businesses by label while the text sources use industry and type IDs.
  // Join by whole original pairs. Common sentences alone cannot identify a business.
  const scores = [...groups.entries()].map(([key, rows]) => {
    const index = originals(rows);
    return { key, index, count: source.filter(row => index.has(pair(row.hazard, row.measure))).length };
  }).sort((a, b) => b.count - a.count);
  const selected = scores[0];
  if (!selected.count || selected.count === scores[1].count) throw Error("Ambiguous audit business " + label);
  const [industry, typeId] = selected.key.split(":");
  const finalText = (row: Pair & { job: string; concept: string; label: string }) => {
    const key = selected.key + "/" + rowKey(row);
    const earlier = restoreIndex.get(key) ?? row;
    const revised = revisePair({ industry, typeId }, earlier);
    const move = moveIndex.get(key);
    return { ...row, job: move?.toJob ?? row.job, label: move?.toLabel ?? row.label,
      hazard: revised.hazard, measure: revised.measure };
  };
  const initial = source.map(audit => {
    const edit = selected.index.get(pair(audit.hazard, audit.measure));
    return { ...finalText({ label: audit.job, job: edit?.job ?? audit.code, concept: edit?.concept ?? audit.concept,
      hazard: edit?.hazard ?? audit.hazard, measure: edit?.measure ?? audit.measure }), source: audit.source };
  });
  const gone = use.removeRows.filter(row => businessKey(row) === selected.key);
  const kept = initial.filter(row => !gone.some(item => item.concept === row.concept && item.hazard === row.hazard));
  if (kept.length !== initial.length - gone.length) throw Error("Approved removal not found " + label);
  kept.push(...use.addRows.filter(row => row.initial && businessKey(row) === selected.key)
    .map(({ label, job, concept, hazard, measure }) => ({ label, job, concept, hazard, measure, source: "use261225/changes.json" })));
  const additions = options.filter(row => businessKey(row) === selected.key).map(row =>
    ({ ...row, kept: row.kept.map(item => finalText({ ...item, label: row.label })) }));
  return { label, industry, typeId, initial: kept, additions };
});
export type Business = typeof reviewedBusiness[number];
export const forType = (typeId: string) => {
  const found = reviewedBusiness.find(entry => entry.typeId === typeId);
  if (!found) throw Error("Unknown audit type " + typeId);
  return found;
};
export const allowed = (site: Business) => new Set([...site.initial, ...site.additions.flatMap(row => row.kept)].map(row => pair(row.hazard, row.measure)));
