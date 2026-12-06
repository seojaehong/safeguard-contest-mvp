import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const table = fileURLToPath(new URL("../lib/risk-v0/first-time/industry-fit.json", import.meta.url));
const baseline = new URL("../evaluation/first-time-all-industries/service-fit-before.json", import.meta.url);
const pairKey = p => [p.industry, p.job, p.concept].join("/");
const nonempty = s => typeof s === "string" && s.trim().length > 0;

function judgedPair(row) {
  const { industry, process: job, concept, libraryVersion, agreed, astra, sol } = row;
  const key = [industry, job, concept].join("/");
  if (!/^\d{5}$/.test(industry) || !/^T\d+$/.test(job) || !nonempty(concept)
    || ![astra, sol].every(j => typeof j?.fit === "boolean" && ["low", "high"].includes(j.confidence))
    || agreed !== (astra.fit === sol.fit && astra.confidence === "high" && sol.confidence === "high")) {
    throw Error(`Invalid merged judgment: ${key}`);
  }
  const { fit, sentence } = astra;
  if (sentence !== null && (fit || !nonempty(sentence?.hazard)
    || !Array.isArray(sentence.measures) || !sentence.measures.length || !sentence.measures.every(nonempty)
    || !Array.isArray(sentence.legal_basis))) throw Error(`Invalid Astra sentence: ${key}`);
  return { industry, job, concept, libraryVersion, fit, review: agreed ? "agreed" : "astra-only",
    judgedBy: "gpt-6.2-astra", judgedAt: "2026-12-06",
    ...(sentence ? { sentence: { hazard: sentence.hazard, measures: sentence.measures, legalBasis: sentence.legal_basis } } : {}) };
}

async function main() {
  const { values: { merged } } = parseArgs({ options: { merged: { type: "string" } } });
  if (!merged) throw Error("Usage: node scripts/first-time-fit-apply.mjs --merged <file>");
  const [input, original, before] = await Promise.all([readFile(merged, "utf8"), readFile(table, "utf8"), readFile(baseline, "utf8").then(JSON.parse)]);
  const updates = input.trim().split(/\r?\n/).map(line => judgedPair(JSON.parse(line)));
  updates.sort((a, b) => pairKey(a) < pairKey(b) ? -1 : pairKey(a) > pairKey(b) ? 1 : 0);
  const keys = new Set(updates.map(pairKey));
  const digest = createHash("sha256").update(updates.map(p => `${pairKey(p)}/${p.libraryVersion}`).sort().join("\n")).digest("hex");
  if (keys.size !== updates.length || keys.size !== before.pendingPairs || digest !== before.keyDigest) {
    throw Error("Input differs from the original service queue (industry/process/concept/version)");
  }
  const data = JSON.parse(original);
  data.pairs = data.pairs.filter(p => !keys.has(pairKey(p))).concat(updates);
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  const next = (JSON.stringify(data, null, 2) + "\n").replaceAll("\n", eol);
  if (next !== original) {
    const temp = table + "." + randomUUID() + ".tmp";
    await writeFile(temp, next);
    await rename(temp, table);
  }
  const agreed = updates.filter(p => p.review === "agreed").length;
  console.log(JSON.stringify({ applied: updates.length, agreed, astraOnly: updates.length - agreed,
    fieldChecks: updates.filter(p => !p.fit && !p.sentence).length, changed: next !== original }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
