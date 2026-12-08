// Runs against local JSON only. Every measured cycle gets its own in-memory workplace.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { rolldown } from "rolldown";
import { firstTimeResult } from "./first-time-result.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const scopes = ["restaurant", "service", "all"];
const serviceClasses = ["금융및보험업", "운수·창고 및 통신업", "기타의사업"];
const patterns = ["unknown", "yes", "mixed"];
const seed = "first-time-261206";
const sha = value => createHash("sha256").update(value).digest("hex");
const byCode = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Bundle the same TypeScript modules called by the route, in memory. No dev server or env file loader.
export async function loadEngine() {
  const exports = {
    "lib/risk-v0/first-time/choices": ["FIRST_TIME_BUSINESSES"],
    "lib/risk-v0/first-time/create": ["parseFirstTimeAnswers"],
    "lib/risk-v0/first-time/draft": ["buildFirstTimeDraft", "NO_QUESTION_CONCEPT"],
    "lib/risk-v0/first-time/fit": ["lookupFitPair"],
    "lib/risk-v0/first-time/industries": ["restaurantDefinition", "krasIndustryDefinition", "krasSourceDefinition"],
    "lib/risk-v0/first-time/questions": ["groupQuestions", "planQuestions", "presenceFromGroupAnswers"],
    "lib/risk-v0/ledger-service": ["createLedgerService"],
    "lib/risk-v0/hazard-suggest": ["suggestHazards", "createFirstTimeSuggest", "VISIBLE_LIBRARY_STATUSES"],
    "tests/helpers/risk-ledger-fakes": ["memoryLedger"]
  };
  const entry = Object.entries(exports).map(([file, names]) => `export { ${names.join(", ")} } from "@/${file}";`).join("\n");
  const build = await rolldown({ cwd: root, input: "repro-entry", platform: "node", resolve: { alias: { "@": root } },
    plugins: [{ name: "in-memory-entry", resolveId(id) { if (id === "repro-entry") return "\0repro-entry"; },
      load(id) { if (id === "\0repro-entry") return entry; } }] });
  try {
    const { output: [chunk] } = await build.generate({ format: "esm" });
    const engine = await import(`data:text/javascript;base64,${Buffer.from(chunk.code).toString("base64")}`);
    return { engine, digest: sha(chunk.code) };
  } finally {
    await build.close();
  }
}

function indexBy(rows, column) {
  const index = new Map();
  for (const row of rows) {
    const key = row[column];
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(row);
  }
  return index;
}

export async function readSnapshot(folder) {
  const names = ["kras_industries", "kras_processes", "safeclaw_hazard_library", "safeclaw_hazard_library_links", "safeclaw_hazard_taxonomy"];
  const summary = JSON.parse(await readFile(path.join(folder, "_summary.json"), "utf8"));
  const tables = {}, digests = {};
  for (const name of names) {
    const bytes = await readFile(path.join(folder, name + ".json"));
    tables[name] = JSON.parse(bytes);
    if (!Array.isArray(tables[name]) || tables[name].length !== summary[name]?.rows) throw Error(`${name} 사본 건수가 일치하지 않습니다.`);
    digests[name] = sha(bytes);
  }
  const { kras_industries: industries, kras_processes: processes, safeclaw_hazard_library: library,
    safeclaw_hazard_library_links: links, safeclaw_hazard_taxonomy: taxonomyRows } = tables;
  const libraryById = indexBy(library, "concept_id"), linksByRef = indexBy(links, "ref"), linksByRef2 = indexBy(links, "ref2");
  // Implements the HazardSuggestionReader filters. Visibility, ranking and deduplication stay in suggestHazards.
  const reader = {
    async library(concepts) { return concepts.flatMap(id => libraryById.get(id) ?? []); },
    async libraryLinks({ kinds, refs, ref2 }) {
      const rows = refs ? refs.flatMap(ref => linksByRef.get(ref) ?? []) : ref2 === undefined ? links : linksByRef2.get(ref2) ?? [];
      return rows.filter(row => kinds.includes(row.link_kind) && (ref2 === undefined || row.ref2 === ref2));
    },
    async taxonomy({ procCd, sclsfCd, batch }) {
      return taxonomyRows.filter(row => (procCd === undefined || row.kras_proc_cd === procCd)
        && (sclsfCd === undefined || row.kras_sclsf_cd === sclsfCd) && (batch === undefined || row.batch === batch));
    }
  };
  return { reader, industries, processes, library, digests };
}

export function industriesInScope(scope, snapshot, engine) {
  if (scope === "restaurant") return engine.FIRST_TIME_BUSINESSES.map(({ id, label }) => ({ id, label }));
  const byIndustry = indexBy(snapshot.industries, "sclsf_cd");
  if (byIndustry.size !== 282) throw Error(`소분류 282개 중 ${byIndustry.size}개를 읽었습니다.`);
  return [...byIndustry].sort(([a], [b]) => byCode(a, b)).flatMap(([id, rows]) => {
    const names = new Set(rows.map(row => row.sclsf_nm)), classes = new Set(rows.map(row => row.lclsf_nm));
    if (names.size !== 1 || classes.size !== 1) throw Error(`${id} 소분류 이름 또는 대분류가 두 가지입니다.`);
    const { sclsf_nm: label, lclsf_nm: major } = rows[0];
    return scope === "all" || serviceClasses.includes(major) ? [{ id, label, major }] : [];
  });
}

function mixedAnswers(questions, business) {
  const answers = {};
  for (const [i, question] of questions.entries()) {
    const n = parseInt(sha([seed, business, question.group].join("/")).slice(0, 8), 16);
    // Keep at least one row, including the single-question case.
    const presence = i === 0 ? "yes" : ["yes", "no", "unknown"][n % 3];
    const keys = presence === "yes" ? [question.items[n % question.items.length].key] : undefined;
    answers[question.group] = { presence, keys };
  }
  return answers;
}

function newWorkplace(engine) {
  const user = randomUUID(), organizationId = randomUUID(), siteId = randomUUID();
  const scope = { organizationId, siteId };
  const ledger = engine.memoryLedger([{ id: organizationId, name: "시험 조직", owner_id: user }],
    [{ id: siteId, organization_id: organizationId, name: "시험 현장" }]);
  // Neither file transfers nor office jobs are part of first-time generation.
  const service = engine.createLedgerService({ store: ledger.store, scopeReader: ledger.reader,
    newId: randomUUID, today: () => "2026-12-06" });
  return { user, scope, service, store: ledger.store };
}

function stableRow({ id, cycle_id, scale_id, organization_id, site_id, created_at, updated_at, ...content }) {
  return content;
}

async function measure(industry, snapshot, engine, runs, pendingFitRows) {
  const business = industry.id;
  const readIndustry = async code => engine.krasIndustryDefinition(code, snapshot.industries, snapshot.processes);
  const definition = engine.restaurantDefinition(business) ?? await readIndustry(business);
  if (!definition) throw Error(`업종 정의 없음 ${business}`);
  const suggest = engine.createFirstTimeSuggest(snapshot.reader);
  const { service, scope, user } = newWorkplace(engine);
  const base = engine.parseFirstTimeAnswers({ business, jobs: [] }, { allIndustries: true });
  const preview = await service.previewFirstTime(user, scope, { answers: base, suggest, readIndustry });
  const questions = engine.groupQuestions(preview.rows);
  const processes = [], queue = [];
  for (const job of definition.jobs) {
    for (const code of job.procCodes) {
      const items = await suggest(code);
      const candidates = items.filter(item => item.source === "library");
      // For a combined restaurant job, measure this one KRAS process in isolation.
      const { rows } = engine.buildFirstTimeDraft({ ...base, jobs: [job.id] }, new Map([[code, items]]), definition);
      processes.push({ code, name: job.label, conceptCount: candidates.length,
        withoutSentence: !candidates.some(item => item.hazard.trim()),
        withoutReviewedSentence: !rows.some(row => row.fields.controlMeasure !== undefined),
        placeholderOnly: rows.length > 0 && rows.every(row => row.placeholder) });
      if (pendingFitRows) queue.push(...pendingFitRows(industry, { code, name: job.label }, candidates,
        concept => Boolean(engine.lookupFitPair(definition, job.id, concept))));
    }
  }
  const results = [];
  for (const pattern of patterns) {
    const groups = pattern === "mixed" ? mixedAnswers(questions, business)
      : Object.fromEntries(questions.map(q => [q.group, { presence: pattern }]));
    const body = { business, jobs: [], presence: engine.presenceFromGroupAnswers(questions, groups) };
    const hashes = [];
    let rowCount = 0;
    for (let i = 0; i < runs; i++) {
      const workplace = newWorkplace(engine);
      const answers = engine.parseFirstTimeAnswers(body, { allIndustries: true, presenceRequired: true });
      const { cycleId, rowCount: written, ...summary } = await workplace.service.createFirstTimeCycle(workplace.user, workplace.scope,
        { answers, suggest: engine.createFirstTimeSuggest(snapshot.reader), readIndustry });
      const stored = await workplace.store.listAssessments(workplace.scope, cycleId);
      if (!stored.length || stored.length !== written || stored.some((row, j) => row.display_order !== j + 1 || !row.raw_values.origin)) {
        throw Error(`${business}/${pattern} 저장 행 수·순서·origin 불일치`);
      }
      rowCount = stored.length;
      hashes.push(sha(JSON.stringify({ summary, rows: stored.map(stableRow) })));
    }
    results.push({ pattern, rows: rowCount, hashes, passed: new Set(hashes).size === 1 });
  }
  return { result: { business, ...(definition.processSource ? { borrowedFrom: definition.processSource } : {}), label: industry.label, major: industry.major, processCount: processes.length, questionCount: questions.length,
    processes, patterns: results, passed: results.every(row => row.passed) }, queue };
}

async function save(out, file, data) {
  const name = path.join(out, file);
  const temporary = name + "." + randomUUID() + ".tmp";
  await writeFile(temporary, data, "utf8");
  await rename(temporary, name);
}

async function requirePredecessors(scope, out, fingerprint, snapshot, engine, runs) {
  let previousDigest = null;
  for (const required of scopes.slice(0, scopes.indexOf(scope))) {
    const file = path.join(out, `repro-${required}.json`);
    const bytes = await readFile(file).catch(error => { throw Error(`선행 ${required} 보고서를 읽을 수 없습니다 (${error.code}).`); });
    const prior = JSON.parse(bytes);
    const expected = industriesInScope(required, snapshot, engine).map(row => row.id);
    const valid = prior.passed && prior.scope === required && prior.fingerprint === fingerprint && prior.runs === runs
      && prior.previousDigest === previousDigest && prior.reports.length === expected.length
      && prior.reports.every((row, i) => row.business === expected[i] && row.passed && row.patterns.length === patterns.length
        && row.patterns.every((p, j) => p.pattern === patterns[j] && p.passed && p.rows > 0 && p.hashes.length === runs && new Set(p.hashes).size === 1));
    if (!valid) throw Error(`현재 사본·코드로 ${required}부터 다시 통과해야 합니다.`);
    previousDigest = sha(bytes);
  }
  return previousDigest;
}

async function main() {
  const { values } = parseArgs({ options: { snapshot: { type: "string" }, scope: { type: "string", default: "all" },
    runs: { type: "string", default: "2" }, out: { type: "string", default: path.join(root, "evaluation/first-time-all-industries") } } });
  const { snapshot: folder, scope, out } = values;
  const runs = Number(values.runs);
  if (!folder || !scopes.includes(scope) || !Number.isSafeInteger(runs) || runs < 2) throw Error("사용법: --snapshot <폴더> [--scope restaurant|service|all] [--runs 2] [--out <폴더>]");
  const [snapshot, { engine, digest }, script, queueScript] = await Promise.all([readSnapshot(folder), loadEngine(),
    readFile(fileURLToPath(import.meta.url)), readFile(new URL("./first-time-fit-queue.mjs", import.meta.url))]);
  const fingerprint = sha(JSON.stringify([snapshot.digests, digest, sha(script), sha(queueScript), seed, runs]));
  const previousDigest = await requirePredecessors(scope, out, fingerprint, snapshot, engine, runs);
  const industries = industriesInScope(scope, snapshot, engine);
  if (!industries.length) throw Error("재현할 업종이 없습니다.");
  const queueFn = scope === "service" ? (await import("./first-time-fit-queue.mjs")).pendingFitRows : undefined;
  const queue = [], reports = [];
  for (const industry of industries) {
    try {
      const measured = await measure(industry, snapshot, engine, runs, queueFn);
      reports.push(measured.result);
      queue.push(...measured.queue);
    } catch (error) {
      reports.push({ business: industry.id, label: industry.label, passed: false, error: error.message });
      console.error(`${industry.id} 실패: ${error.message}`);
    }
  }
  const passedCount = reports.filter(row => row.passed).length;
  const passed = passedCount === industries.length;
  const totals = { industries: industries.length, passedCount, failedCount: industries.length - passedCount,
    cyclesCompared: reports.reduce((sum, row) => sum + (row.patterns?.length ?? 0) * runs, 0) };
  await mkdir(out, { recursive: true });
  if (passed && scope === "service") {
    const key = r => [r.industry, r.process, r.concept].join("/");
    queue.sort((a, b) => byCode(key(a), key(b)));
    if (new Set(queue.map(key)).size !== queue.length) throw Error("적합 판정 대기 쌍 중복");
    await save(out, "fit-queue-service.jsonl", queue.map(row => JSON.stringify(row) + "\n").join(""));
    totals.pendingPairs = queue.length;
  }
  const metadata = { scope, runs, seed, serviceClasses, fingerprint, previousDigest, snapshotDigests: snapshot.digests, passed, totals };
  // One industry per line retains per-process detail without serializing the source tables.
  await save(out, `repro-${scope}.json`, JSON.stringify(metadata).slice(0, -1) + ',\n"reports":[\n'
    + reports.map(row => JSON.stringify(row)).join(",\n") + "\n]}\n");
  const lines = [`# ${scope} 초안 재현\n`, `업종 ${industries.length}개 중 ${passedCount}개 통과, ${totals.failedCount}개 실패. 업종마다 고정 답안 3종으로 ${runs}회씩 생성해 ${totals.cyclesCompared}회차를 비교했습니다.\n`,
    "| 업종 | 이름 | 공정 | 질문 | 모르겠어요 행 | 있어요 행 | 섞음 행 | 판정 |", "|---|---|---:|---:|---:|---:|---:|---|",
    ...reports.map(row => `| ${row.business} | ${row.label} | ${row.processCount ?? "—"} | ${row.questionCount ?? "—"} | ${(row.patterns ?? [{}, {}, {}]).map(p => p.rows ?? "—").join(" | ")} | ${row.passed ? "통과" : "실패"} |`)];
  await save(out, `repro-${scope}.md`, lines.join("\n") + "\n");
  if (scope === "all" && passed) await save(out, "result.md", await firstTimeResult(out));
  console.log(JSON.stringify({ scope, passed, ...totals }));
  if (!passed) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
