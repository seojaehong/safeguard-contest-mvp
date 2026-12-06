import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const evidence = fileURLToPath(new URL("../evaluation/first-time-all-industries/", import.meta.url));
export const tableFile = fileURLToPath(new URL("../lib/risk-v0/first-time/industry-fit.json", import.meta.url));
export const readJson = async file => JSON.parse(await readFile(file, "utf8"));
export const key = r => [r.industry, r.process, r.concept].join("/");
export const compare = (a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
export const keyDigest = rows => createHash("sha256").update(rows.map(r => key(r) + "/" + r.libraryVersion).sort().join("\n")).digest("hex");
export const jsonl = rows => rows.map(r => JSON.stringify(r) + "\n").join("");

export async function readRows(file) {
  const lines = (await readFile(file, "utf8")).split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (!lines.length) throw Error(file + ": empty input");
  return lines.map((line, i) => {
    try { return JSON.parse(line); }
    catch (error) { throw Error(file + ":" + (i + 1) + ": " + error.message); }
  });
}

export async function save(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, content);
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function loadSources() {
  const rows = await readRows(path.join(evidence, "fit-sources.jsonl"));
  return new Map(rows.map(r => [r.concept + "/" + r.libraryVersion, r]));
}

const text = value => typeof value === "string" && value.trim().length > 0;

export function judgment(row, source) {
  const { fit, confidence, reason, sentence = null } = row;
  if (!source || typeof fit !== "boolean" || !["high", "low"].includes(confidence)
    || !text(reason) || /[\r\n]/.test(reason)) throw Error("Invalid judgment or source version");
  if (sentence !== null && (fit || !text(sentence.hazard) || !Array.isArray(sentence.measures)
    || sentence.measures.length < 1 || sentence.measures.length > 3 || !sentence.measures.every(text)
    || !Array.isArray(sentence.legal_basis) || !sentence.legal_basis.every(law => source.legal_basis.some(ref => isDeepStrictEqual(law, ref))))) {
    throw Error("Invalid replacement sentence or legal basis");
  }
  return { fit, confidence, reason, sentence };
}

export const agreed = (astra, sol) => astra.fit === sol.fit && astra.confidence === "high" && sol.confidence === "high";
export function identity(row) {
  const { industry, industryName, process, processName, concept, libraryVersion } = row;
  if (typeof industry !== "string" || !/^C?\d{5}$/.test(industry) || !/^T\d+$/.test(process)
    || !text(industryName) || !text(processName) || !text(concept) || concept.includes("/")
    || !Number.isInteger(libraryVersion) || libraryVersion < 1) throw Error("Invalid queue identity: " + key(row));
  return { industry, industryName, process, processName, concept, libraryVersion };
}
