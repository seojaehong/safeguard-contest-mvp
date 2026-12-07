import { open, readFile, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { evidence, jsonl, key, readRows, save, tableFile } from "./first-time-fit-io.mjs";

const pairKey = ({ industry, job, concept }) => key({ industry, process: job, concept });

function index(rows, identify) {
  const map = new Map();
  for (const row of rows) {
    const id = identify(row);
    if (map.has(id)) throw Error("Duplicate key: " + id);
    map.set(id, row);
  }
  return map;
}

function versioned(map, id, version) {
  const row = map.get(id);
  if (!row) throw Error("Unknown key: " + id);
  if ((row.libraryVersion ?? null) !== version) throw Error("Version mismatch: " + id);
  return row;
}

async function apply(dir, table) {
  const judged = path.join(dir, "judged");
  const files = (await readdir(judged)).filter(f => f.endsWith("-merged.jsonl")).sort().map(f => path.join(judged, f));
  files.push(path.join(dir, "fit-judged-service-merged.jsonl"));
  const [original, parts, merged, proposals] = await Promise.all([
    readFile(table, "utf8"),
    Promise.all([1, 2, 3, 4].map(n => readRows(path.join(dir, "tiebreak", `part-${n}.jsonl`)))),
    Promise.all(files.map(readRows)), readRows(path.join(dir, "legal-fill/proposals.jsonl"))
  ]);
  const data = JSON.parse(original);
  const pairs = index(data.pairs, pairKey), tickets = index(parts.flat(), pairKey), judgments = index(merged.flat(), key);
  const pending = [];
  const decisions = { keep_astra: 0, take_sol: 0, original_fit: 0, drop: 0, human: 0 };
  for (const [id, ticket] of tickets) {
    const pair = versioned(pairs, id, ticket.libraryVersion);
    const { decision } = ticket;
    if (!Object.hasOwn(decisions, decision)) throw Error("Unknown decision: " + id);
    const replay = pair.review === "tiebreak" && pair.tiebreak?.decision === decision;
    if (pair.review !== "astra-only" && !replay) throw Error("Unexpected review: " + id);
    decisions[decision]++;
    if (decision === "human") {
      pending.push(ticket);
      continue;
    }
    if (decision === "take_sol") {
      const { sol } = versioned(judgments, id, ticket.libraryVersion);
      if (typeof sol?.fit !== "boolean") throw Error("Missing Sol judgment: " + id);
      pair.fit = sol.fit;
      if (sol.sentence) {
        const { hazard, measures, legal_basis } = sol.sentence;
        pair.sentence = { hazard, measures, legalBasis: legal_basis };
      } else delete pair.sentence;
    } else if (decision === "original_fit" || decision === "drop") {
      pair.fit = decision === "original_fit";
      delete pair.sentence;
    }
    pair.review = "tiebreak";
    pair.tiebreak = { decision, judgedBy: "gpt-6.2-astra", judgedAt: "2026-12-07" };
  }
  for (const [id, pair] of pairs) {
    if ((pair.review === "astra-only" || pair.review === "tiebreak") && !tickets.has(id)) {
      throw Error("Missing tiebreak decision: " + id);
    }
  }
  const legal = { applied: 0, skippedRemoved: 0 };
  for (const [id, proposal] of index(proposals, p => pairKey(p.key))) {
    if (proposal.confidence !== "직접 대응") continue;
    const pair = versioned(pairs, id, proposal.libraryVersion);
    if (!pair.sentence) {
      if (!["original_fit", "drop", "take_sol"].includes(tickets.get(id)?.decision)) throw Error("Missing sentence: " + id);
      legal.skippedRemoved++;
      continue;
    }
    if (!Array.isArray(proposal.candidates) || !proposal.candidates.length) throw Error("Missing candidates: " + id);
    pair.sentence.legalBasis = proposal.candidates;
    legal.applied++;
  }
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const next = (JSON.stringify(data, null, 2) + "\n").replaceAll("\n", eol);
  await save(path.join(dir, "tiebreak/human-pending.jsonl"), jsonl(pending));
  if (next !== original) await save(table, next);
  return { decisions, legal, changed: next !== original };
}

async function main() {
  const { values } = parseArgs({ options: {
    evidence: { type: "string", default: evidence }, table: { type: "string", default: tableFile }
  } });
  const lockPath = values.table + ".lock";
  const lock = await open(lockPath, "wx");
  try {
    console.log(JSON.stringify(await apply(values.evidence, values.table)));
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
