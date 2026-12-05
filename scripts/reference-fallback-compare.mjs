import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { cliQuery, loadBenchmark, restEnvelope, restSelect } from "./reference-search-benchmark.mjs";

async function runPath(query, catalog, phrase, { terms, minimumPasses }, channel) {
  const limit = 6;
  const evidenceRole = channel === "sif" ? undefined : channel;
  const itemType = channel === "sif" ? "sif-case" : null;
  const fetchLimit = evidenceRole ? limit * catalog.SAFETY_REFERENCE_ROLE_OVERSAMPLE : limit;
  const calls = [];
  const start = performance.now();
  async function fetchItems(term) {
    calls.push(term);
    const [row] = await query(restEnvelope(restSelect(catalog, term, fetchLimit, itemType)));
    if (!Array.isArray(row?.body)) throw new Error("Expected a JSON array of reference rows.");
    const items = await Promise.all(row.body.map(catalog.normalizeRemoteReferenceItem));
    return catalog.filterByEvidenceRole(items.filter((item) => item && catalog.isPublishedSafetyReference(item)), evidenceRole);
  }
  const searchTerm = catalog.safeIlikeTerm(phrase);
  let items = await fetchItems(searchTerm);
  if (!items.length && searchTerm.includes(" ")) {
    const byId = new Map();
    for (const [index, word] of terms.entries()) {
      for (const item of await fetchItems(word)) byId.set(item.id, item);
      if (index + 1 >= minimumPasses && byId.size >= limit) break;
    }
    items = [...byId.values()];
  }
  const ids = catalog.filterAndRankSafetyReferencesByQuery(phrase, items, limit).map((item) => item.id);
  return { ids, calls: calls.length, fallback_terms: calls.slice(1),
    minimum_fallback_calls_on_miss: searchTerm.includes(" ") ? minimumPasses : 0,
    wall_ms: Math.round(performance.now() - start) };
}

export async function compareFallback(query, { catalog, samples }, channel) {
  const rows = [];
  for (const [index, { label, query: phrase }] of samples.entries()) {
    try {
      const term = catalog.safeIlikeTerm(phrase);
      const beforeTerms = catalog.extractFallbackTerms(term);
      const plans = {
        before: { terms: beforeTerms, minimumPasses: Math.min(4, beforeTerms.length) },
        after: catalog.ilikeFallbackPlan(term)
      };
      // Alternate the first run to spread warm-cache effects across the sample.
      const order = index % 2 === 0 ? ["before", "after"] : ["after", "before"];
      const paths = {};
      for (const version of order) {
        paths[version] = await runPath(query, catalog, phrase, plans[version], channel);
      }
      const { before, after } = paths;
      const overlap = before.ids.filter((id) => after.ids.includes(id));
      rows.push({ label, query: phrase, before, after, overlap_count: overlap.length, overlap,
        before_only: before.ids.filter((id) => !after.ids.includes(id)),
        after_only: after.ids.filter((id) => !before.ids.includes(id)) });
    } catch (error) {
      rows.push({ label, query: phrase, error: error.message });
    }
  }
  return rows;
}

function comparisonReport(catalog, rows, channel, dryRun) {
  const completed = rows.filter((row) => row.before && row.after);
  let beforeMinimum = 0;
  let afterMinimum = 0;
  let beforeCalls = 0;
  let afterCalls = 0;
  for (const row of completed) {
    beforeMinimum += row.before.minimum_fallback_calls_on_miss;
    afterMinimum += row.after.minimum_fallback_calls_on_miss;
    beforeCalls += row.before.calls;
    afterCalls += row.after.calls;
  }
  return [
    "# 근거 대체 검색 비교", "",
    "## 바뀐 점", "",
    "여러 낱말로 된 문구의 조회 결과가 비면 세 글자 이상 후보와 핵심 위험어를 먼저 조회한다. 이 묶음 안에서는 생략 전의 순서를 따른다. 두 글자 후보만 있는 질의에서는 전체 순서를 유지하고 마지막 핵심어까지 조회한다.",
    "기존 최소 네 번 조회 규칙(후보가 적으면 후보 수)을 충족하고 필수 조회를 마친 뒤, 서로 다른 근거가 충분하면 남은 두 글자 후보를 생략한다. 기존 12개 후보 뒤의 핵심어도 조회한다.", "",
    "**핵심 위험어** " + [...catalog.CORE_HAZARD_TERMS].join("·"), "",
    "## 조회 횟수 영향", "",
    `채널 \`${channel}\`에서 ${rows.length}개 질의 중 ${completed.length}개를 비교했다. ${dryRun ? "로컬 모의 응답은 모든 조회에 빈 목록을 반환한다." : "운영 비교 결과다."}`,
    `비교를 마친 질의의 전체 문구 조회가 모두 비고 첫 종료 시점에 근거가 충분하다고 가정하면, 낱말 조회 합계는 생략 전 ${beforeMinimum}회, 핵심어 판 ${afterMinimum}회다.`,
    `이번 실행에서 전체 문구 조회를 포함한 실제 호출 수는 생략 전 ${beforeCalls}회, 핵심어 판 ${afterCalls}회였다.`,
    dryRun ? "운영 응답 시간과 상위 6건의 사고 사례 복원 여부는 운영 결과에서 확인해야 한다." : "표준 출력 JSON의 before_only와 after_only에서 상위 6건 중 교체된 근거 ID를 확인할 수 있다.", "",
    "## 운영 비교 명령", "", "```powershell",
    ...["direct", "sif", "supporting"].map((name) => `node scripts/reference-fallback-compare.mjs --channel ${name} --out evaluation/reference-fallback-core-terms/${name}`),
    "```", ""
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { "dry-run": { type: "boolean" },
    out: { type: "string" },
    channel: { type: "string", default: "direct" }, query: { type: "string", multiple: true } } });
  if (!["direct", "sif", "supporting"].includes(values.channel)) throw new Error("Use --channel direct|sif|supporting.");
  const bench = await loadBenchmark();
  if (values.query) {
    bench.samples = values.query.map((input) => {
      const query = input.trim();
      if (!query) throw new Error("Expected a non-empty --query.");
      return { label: query, query };
    });
  }
  const rows = await compareFallback(cliQuery(values["dry-run"]), bench, values.channel);
  if (values.out) {
    await mkdir(values.out, { recursive: true });
    await writeFile(join(values.out, "result.md"), comparisonReport(bench.catalog, rows, values.channel, values["dry-run"]), "utf8");
  }
  console.log(JSON.stringify({ channel: values.channel, limit: 6, rows }, null, 2));
  if (rows.some((row) => row.error)) process.exitCode = 1;
}
