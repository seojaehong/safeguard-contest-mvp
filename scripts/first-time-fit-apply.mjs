import { open, readFile, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { agreed, compare, evidence, identity, judgment, key, keyDigest, loadSources, readJson, readRows, save, tableFile } from "./first-time-fit-io.mjs";

const asRow = pair => ({ ...pair, process: pair.job });

function judgedPair(row, date, sources) {
  const id = identity(row);
  const source = sources.get(id.concept + "/" + id.libraryVersion);
  const astra = judgment(row.astra, source), sol = judgment(row.sol, source);
  if (row.agreed !== agreed(astra, sol)) throw Error("Invalid agreement: " + key(row));
  const { sentence } = astra;
  return { industry: id.industry, job: id.process, concept: id.concept, libraryVersion: id.libraryVersion,
    fit: astra.fit, review: row.agreed ? "agreed" : "astra-only", judgedBy: "gpt-6.2-astra", judgedAt: date,
    ...(sentence ? { sentence: { hazard: sentence.hazard, measures: sentence.measures, legalBasis: sentence.legal_basis } } : {}) };
}

function counts(pairs, baseline) {
  const usable = new Set(baseline.inheritedSentenceProcesses);
  for (const p of pairs) if (p.fit || p.sentence) usable.add(p.industry + "/" + p.job);
  return { reviewed: pairs.length + baseline.inherited, pending: baseline.pairs - baseline.inherited - pairs.length,
    agreed: pairs.filter(p => p.review === "agreed").length, astraOnly: pairs.filter(p => p.review === "astra-only").length,
    fieldChecks: pairs.filter(p => !p.fit && !p.sentence).length, withoutReviewedSentence: baseline.processes - usable.size };
}

// The snapshot digest covers all eligible keys, including rows that have since disappeared from a refreshed queue.
async function validateBatch(baseline, previous, updates, files) {
  const known = new Map(previous.map(p => [key(asRow(p)), p.libraryVersion]));
  if (known.size !== previous.length) throw Error("Duplicate table key: " + baseline.batch);
  const queued = new Set();
  const chunks = files.filter(f => new RegExp("^" + baseline.batch + "-\\d+\\.jsonl$").test(f));
  const updated = new Set(updates.map(p => key(asRow(p))));
  for (const file of chunks) {
    const rows = await readRows(path.join(evidence, "queue", file));
    if (rows.some(r => updated.has(key(r))) && rows.some(r => !updated.has(key(r)) && !known.has(key(r)))) {
      throw Error("Incomplete merged chunk: " + file);
    }
    for (const row of rows) {
      const k = key(row);
      if (queued.has(k)) throw Error("Duplicate queue key: " + k);
      queued.add(k);
      if (known.has(k) && known.get(k) !== row.libraryVersion) throw Error("Queue version mismatch: " + k);
      known.set(k, row.libraryVersion);
    }
  }
  // Accept a complete batch replay even when both the original table and the old pending queue are gone.
  const full = updates.length === baseline.pairs - baseline.inherited && keyDigest(updates.map(asRow)) === baseline.keyDigest;
  if (full) {
    for (const row of updates.map(asRow)) {
      if (known.has(key(row)) && known.get(key(row)) !== row.libraryVersion) throw Error("Table or queue version mismatch: " + key(row));
      known.set(key(row), row.libraryVersion);
    }
  }
  const universe = Array.from(known, ([k, libraryVersion]) => {
    const [industry, process, concept] = k.split("/");
    return { industry, process, concept, libraryVersion };
  });
  if (keyDigest(universe) !== baseline.keyDigest) throw Error("Queue and table differ from snapshot baseline: " + baseline.batch);
  for (const row of updates.map(asRow)) if (known.get(key(row)) !== row.libraryVersion) throw Error("Unknown key/version: " + key(row));
}

async function apply(merged, date, table) {
  const [original, sources, config, files, ...inputs] = await Promise.all([
    readFile(table, "utf8"), loadSources(), readJson(path.join(evidence, "fit-batches.json")),
    readdir(path.join(evidence, "queue")), ...merged.map(readRows)
  ]);
  const baselines = await Promise.all(config.batches.map(b => readJson(path.join(evidence, "fit-baselines", b.id + ".json"))));
  const membership = new Map(baselines.flatMap(b => b.industries.map(id => [id, b])));
  const data = JSON.parse(original), updates = new Map(), groups = new Map();
  for (const row of inputs.flat()) {
    const k = key(row), batch = membership.get(row.industry);
    if (!batch || updates.has(k)) throw Error("Unknown industry or duplicate merged key: " + k);
    const pair = judgedPair(row, date, sources);
    updates.set(k, pair);
    if (!groups.has(batch)) groups.set(batch, []);
    groups.get(batch).push(pair);
  }
  const batches = {};
  for (const [baseline, pairs] of groups) {
    const previous = data.pairs.filter(p => membership.get(p.industry) === baseline);
    await validateBatch(baseline, previous, pairs, files);
    const next = previous.filter(p => !updates.has(key(asRow(p)))).concat(pairs);
    batches[baseline.batch] = { applied: pairs.length, before: counts(previous, baseline), after: counts(next, baseline),
      keyDigest: keyDigest(pairs.map(asRow)) };
  }

  const existing = new Set(data.pairs.map(p => key(asRow(p))));
  data.pairs = data.pairs.map(p => updates.get(key(asRow(p))) ?? p);
  const additions = [...updates].filter(([k]) => !existing.has(k)).map(([, p]) => p);
  additions.sort((a, b) => compare(asRow(a), asRow(b)));
  data.pairs.push(...additions);
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const next = (JSON.stringify(data, null, 2) + "\n").replaceAll("\n", eol);
  if (next !== original) await save(table, next);
  return { applied: updates.size, changed: next !== original, batches };
}

async function main() {
  const { values: { merged, "judged-at": date, table } } = parseArgs({ options: {
    merged: { type: "string", multiple: true }, "judged-at": { type: "string" }, table: { type: "string", default: tableFile }
  } });
  if (!merged?.length || !/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date) {
    throw Error("Usage: --merged <file> [--merged <file> ...] --judged-at YYYY-MM-DD");
  }
  const lockFile = table + ".lock";
  const lock = await open(lockFile, "wx");
  try {
    console.log(JSON.stringify(await apply(merged, date, table)));
  } finally {
    await lock.close();
    await unlink(lockFile);
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
