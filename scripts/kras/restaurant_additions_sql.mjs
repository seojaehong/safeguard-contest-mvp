#!/usr/bin/env node
// 음식점 추가 문장(data/safety-knowledge/restaurant-additions-*.json) → 운영 적재 SQL.
// 행은 on conflict (concept_id) do nothing, 연결은 unique 로 중복 무시. 한식·중식 공정 코드 둘 다에 kras_process 로 잇는다.
// 사용: node scripts/kras/restaurant_additions_sql.mjs <additions.json> <overlap_report.json> > out.sql
import { readFileSync } from "node:fs";

const [file, overlapFile] = process.argv.slice(2);
if (!file || !overlapFile) {
  console.error("사용: restaurant_additions_sql.mjs <additions.json> <overlap_report.json>");
  process.exit(2);
}
const data = JSON.parse(readFileSync(file, "utf8"));
const overlap = new Map(JSON.parse(readFileSync(overlapFile, "utf8")).rows.map((r) => [r.id, r]));
// draft.ts RESTAURANT_QSET 과 같은 표(한식, 중식)
const PROC = {
  storage: ["T07285", "T07278"],
  prep: ["T07286", "T07279"],
  cooking: ["T07287", "T07280"],
  serving: ["T07288", "T07281"],
  washing: ["T07289", "T07282"],
  waste: ["T07290", "T07283"],
  delivery: ["T07291", "T07284"]
};
const q = (s) => (s === null ? "null" : `'${String(s).replace(/'/g, "''")}'`);
const j = (v) => `${q(JSON.stringify(v))}::jsonb`;
const today = data.version.replace(/^.*-(\d{4}-\d{2}-\d{2})$/, "$1");

const out = ["begin;"];
for (const r of data.rows) {
  const o = overlap.get(r.id);
  if (!o || o.verdict !== "PASS") throw new Error(`겹침 검사 PASS 아님: ${r.id}`);
  const source = { id: r.id, url: null, kind: "own_research", note: "KRAS 문장 미사용, 겹침 검사 대상", title: "음식점 일 × 재해유형 칸에서 새로 작성(클린룸)", license: "자체 저작", publisher: "SafeClaw", jurisdiction: "KR", retrieved_at: today };
  out.push(
    `insert into safeclaw_hazard_library (concept_id, origin, harm_code, agent_code, task_code, harm_label, agent_label, task_label, hazard, measures, hazard_group, severity, legal_basis, sources, status, overlap_verdict, overlap_max_cont, overlap_max_lcs, overlap_meta, review, restricted, version) values (` +
      [q(r.id), q("domestic"), q(r.harm[0]), q(r.agent[0]), q(r.task[0]), q(r.harm[1]), q(r.agent[1]), q(r.task[1]), q(r.hazard), `array[${r.measures.map(q).join(", ")}]::text[]`, q("작업특성"), r.severity, j([]), j([source]), q("overlap_passed"), q("PASS"), o.cont ?? o.max_cont ?? null, o.lcs ?? o.max_lcs ?? null, j({ checker: "scripts/kras/library_overlap.py", checked_at: today, thresholds: { lcs: 12, cont: 0.5, min_len: 12 } }), j({ note: `음식점 추가 문장 ${data.version}`, writer: "clean-room agent", rewrites: 0, law_check: "법령 원문 대조 전 — legal_basis 비움" }), "null", 1].join(", ") +
      ") on conflict (concept_id) do nothing;"
  );
  for (const job of r.jobs) {
    for (const proc of PROC[job]) {
      out.push(`insert into safeclaw_hazard_library_links (concept_id, link_kind, ref, ref2, weight, meta) values (${q(r.id)}, 'kras_process', ${q(proc)}, '', null, ${j({ source: data.version })}) on conflict do nothing;`);
    }
  }
}
out.push("commit;");
console.log(out.join("\n"));
