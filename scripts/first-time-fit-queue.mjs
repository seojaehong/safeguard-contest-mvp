import { mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { industriesInScope, loadEngine, readSnapshot } from "./first-time-repro-all.mjs";
import { compare, evidence, jsonl, key, keyDigest, readJson, save } from "./first-time-fit-io.mjs";

/** Keep the input compact. Reviewers resolve wording and evidence by concept and version in the same snapshot. */
export function pendingFitRows(industry, process, suggestions, isReviewed) {
  return suggestions.filter((item) => item.source === "library" && !isReviewed(item.id)).map((item) => ({
    industry: industry.id,
    industryName: industry.label,
    process: process.code,
    processName: process.name,
    concept: item.id,
    libraryVersion: item.libraryVersion ?? null,
  }));
}

async function main() {
  const { values: { snapshot: folder, batch: id, chunk, out } } = parseArgs({ options: {
    snapshot: { type: "string" }, batch: { type: "string" }, chunk: { type: "string", default: "1500" },
    out: { type: "string", default: evidence }
  } });
  const size = Number(chunk);
  if (!folder || !id || !Number.isInteger(size) || size < 1 || size > 1500) {
    throw Error("Usage: --snapshot <folder> --batch <id> [--chunk 1..1500] [--out <folder>]");
  }
  const { batches } = await readJson(path.join(evidence, "fit-batches.json"));
  const batch = batches.find(b => b.id === id);
  if (!batch) throw Error("Unknown batch: " + id);
  const [snapshot, { engine }, reference] = await Promise.all([readSnapshot(folder), loadEngine(),
    readJson(path.join(evidence, "repro-all.json"))]);
  if (!isDeepStrictEqual(snapshot.digests, reference.snapshotDigests)) throw Error("Snapshot differs from the measured catalog");
  const industries = industriesInScope("all", snapshot, engine).filter(industry => {
    const matches = batches.filter(b => b.classes.includes(industry.major));
    if (matches.length !== 1) throw Error("Missing or ambiguous batch: " + industry.major);
    return matches[0].id === id;
  });
  const queue = [], eligible = [], inheritedProcesses = new Set();
  let pairs = 0, processes = 0;
  for (const industry of industries) {
    // Replay the fixed review batches against their original KRAS processes.
    const def = engine.krasSourceDefinition(industry.id, snapshot.industries, snapshot.processes);
    for (const job of def.jobs) {
      for (const code of job.procCodes) {
        processes++;
        const items = (await engine.suggestHazards(snapshot.reader, { procCd: code })).items;
        const rows = pendingFitRows(industry, { code, name: job.label }, items, () => false);
        for (const row of rows) {
          pairs++;
          const reviewed = engine.lookupFitPair(def, job.id, row.concept);
          if (reviewed && reviewed.industry !== industry.id) {
            if (reviewed.fit || reviewed.sentence) inheritedProcesses.add(industry.id + "/" + code);
            continue;
          }
          eligible.push(row);
          if (!reviewed) queue.push(row);
        }
      }
    }
  }
  if (industries.length !== batch.industries || pairs !== batch.pairs || pairs - eligible.length !== batch.inherited
    || new Set(eligible.map(key)).size !== eligible.length) throw Error("Batch coverage mismatch: " + id);
  const baseline = { batch: id, industries: industries.map(i => i.id), processes, pairs, inherited: batch.inherited,
    inheritedSentenceProcesses: [...inheritedProcesses].sort(), keyDigest: keyDigest(eligible) };
  const sources = snapshot.library.filter(r => !r.restricted && engine.VISIBLE_LIBRARY_STATUSES.includes(r.status))
    .map(r => ({ concept: r.concept_id, libraryVersion: r.version, hazard: r.hazard, measures: r.measures, legal_basis: r.legal_basis }));
  await save(path.join(out, "fit-sources.jsonl"), jsonl(sources));
  await save(path.join(out, "fit-baselines", id + ".json"), JSON.stringify(baseline, null, 2) + "\n");
  queue.sort(compare);
  const directory = path.join(out, "queue");
  await mkdir(directory, { recursive: true });
  const stale = new Set((await readdir(directory)).filter(f => new RegExp("^" + id + "-\\d+\\.jsonl$").test(f)));
  const digits = Math.max(2, String(Math.ceil(queue.length / size)).length);
  let chunks = 0;
  for (let start = 0; start < queue.length; start += size) {
    const file = id + "-" + String(++chunks).padStart(digits, "0") + ".jsonl";
    await save(path.join(directory, file), jsonl(queue.slice(start, start + size)));
    stale.delete(file);
  }
  for (const file of stale) await unlink(path.join(directory, file));
  console.log(JSON.stringify({ batch: id, industries: industries.length, pairs, pending: queue.length, chunks, keyDigest: baseline.keyDigest }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
