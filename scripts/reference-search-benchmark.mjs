import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// Examples from tests/photo-vision-analysis{,-route}.test.ts and the Claude
// provider fixture. Build the query with the same function as the resolver.
const candidates = [
  ["비계 작업면 추락 위험 후보", "비계 작업면 가장자리가 보입니다.", "추락 가능성을 현장에서 확인합니다."],
  ["작업발판 외측 추락 위험", "작업면 가장자리에서 난간이 식별되지 않습니다.", "추락 위험 가능성이 있어 현장 확인이 필요합니다."],
  ["통로 정리정돈 미흡", "보행 동선 인근에 자재가 놓여 있습니다.", "이동 중 걸림 위험 가능성이 있습니다."],
  ["개구부 추락 위험 후보", "개구부 가장자리에 난간이 보이지 않습니다.", "추락 위험 가능성이 있습니다."],
  ["차량과 작업자 충돌 위험 후보", "작업자 주변에 차량이 보입니다.", "동선 중첩 가능성을 현장에서 확인해야 합니다."],
  ["비계 작업발판 추락 위험 후보", "비계 작업발판 가장자리가 보입니다.", "추락 위험 가능성을 현장에서 확인해야 합니다."],
  ["지게차 보행자 충돌 위험 후보", "지게차와 보행자가 가까이 보입니다.", "충돌 위험 가능성을 현장에서 확인해야 합니다."],
  ["외벽 용접 불티 화재 위험 후보", "외벽 철골에서 용접 불꽃이 보입니다.", "불티 화재 위험 가능성을 현장에서 확인해야 합니다."],
  ["걸림 위험 후보", "통로에 전선이 보입니다.", "걸려 넘어질 가능성이 있어 현장 확인 필요."],
  ["추락", "난간 미확인", "추락 후보"]
];

export async function loadBenchmark() {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const server = await createServer({
    root, configFile: false, envDir: false, envFile: false, appType: "custom", logLevel: "error",
    resolve: { alias: { "@": root } }, optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null, ws: false }
  });
  try {
    const catalog = await server.ssrLoadModule("/lib/safety-reference-catalog.ts");
    const photo = await server.ssrLoadModule("/lib/photo-vision-analysis-policy.ts");
    const samples = candidates.map(([label, observation, inference]) => {
      const query = photo.buildHazardCandidateReferenceQuery({
        question: "", candidate: { label, observation, inference }
      });
      return { label, query, terms: catalog.extractFallbackTerms(catalog.safeIlikeTerm(query)) };
    });
    return { catalog, samples };
  } finally {
    await server.close();
  }
}

export function sqlText(value) {
  return "E'" + value.replaceAll("\\", "\\\\").replaceAll("'", "''") + "'";
}

export function restSelect(catalog, term, limit, itemType) {
  const types = catalog.SAFETY_REFERENCE_KEYWORD_EXCLUDED_ITEM_TYPES.map(sqlText);
  const filter = itemType ? "i.item_type = " + sqlText(itemType) : "i.item_type not in (" + types.join(", ") + ")";
  const pattern = sqlText("%" + term + "%");
  return `select ${catalog.SELECT_FIELDS} from public.safety_reference_items i
    where i.review_status = 'published' and ${filter}
      and (i.title ilike ${pattern} or i.summary ilike ${pattern} or i.body ilike ${pattern})
    order by i.item_type asc, i.title asc limit ${limit}`;
}

export function restEnvelope(select) {
  return `with pgrst_source as (${select})
    select count(*) as page_total, coalesce(json_agg(pgrst_source), '[]'::json) as body from pgrst_source`;
}

// Only issue our fixed SELECT/EXPLAIN statements. Do not log response bodies,
// exception causes or headers: a proxy can echo the Authorization header.
export function managementQuery({ project, token, fetchImpl = fetch }) {
  if (!/^[a-z0-9]{20}$/.test(project ?? "") || !token) {
    throw new Error("Set SUPABASE_PROJECT_REF and SUPABASE_ACCESS_TOKEN.");
  }
  const url = `https://api.supabase.com/v1/projects/${project}/database/query`;
  return async (sql) => {
    const response = await fetchImpl(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "set transaction read only; set local statement_timeout = '10s'; set local role service_role;\n" + sql
      })
    }).catch(() => { throw new Error("Management API transport failed or timed out."); });
    if (!response.ok) {
      const body = await response.text();
      const detail = /statement timeout|57014/i.test(body) ? " (statement timeout)" : "";
      throw new Error("Management API HTTP " + response.status + detail);
    }
    const rows = await response.json().catch(() => { throw new Error("Invalid Management API JSON."); });
    if (!Array.isArray(rows)) throw new Error("Expected a Management API row array.");
    return rows;
  };
}

function fixtureFetch(_url, init) {
  const sql = JSON.parse(init.body).query;
  let rows;
  if (sql.includes("pg_attribute")) rows = [{ doc_type: "tsvector", generation_expr: "fixture" }];
  else if (sql.includes("EXPLAIN (ANALYZE")) {
    rows = [{ "QUERY PLAN": [{ Plan: { "Node Type": "Bitmap Heap Scan", "Shared Hit Blocks": 3,
      "Shared Read Blocks": 1, Plans: [{ "Node Type": "Bitmap Index Scan", "Index Name": "fixture_trgm" }] },
      "Execution Time": 1.25 }] }];
  } else rows = [{ body: [] }];
  return Promise.resolve(Response.json(rows));
}

export function cliQuery(dryRun) {
  if (dryRun) {
    console.log("DRY RUN — synthetic responses");
    return managementQuery({ project: "x".repeat(20), token: "fixture-only", fetchImpl: fixtureFetch });
  }
  return managementQuery({ project: process.env.SUPABASE_PROJECT_REF, token: process.env.SUPABASE_ACCESS_TOKEN });
}
