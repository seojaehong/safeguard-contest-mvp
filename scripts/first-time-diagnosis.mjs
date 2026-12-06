// Summarize the measured scopes and prioritize independent review using local link evidence.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: { snapshot, out } } = parseArgs({ options: {
  snapshot: { type: "string" }, out: { type: "string", default: "evaluation/first-time-all-industries" }
} });
if (!snapshot) throw Error("--snapshot <folder> is required");
const load = async (dir, file) => JSON.parse(await readFile(path.join(dir, file), "utf8"));
const [all, service] = await Promise.all(["all", "service"].map(scope => load(out, `repro-${scope}.json`)));
if (!all.passed || !service.passed || all.fingerprint !== service.fingerprint) throw Error("먼저 같은 판으로 전 범위를 재현하세요.");

async function table(name) {
  const bytes = await readFile(path.join(snapshot, name + ".json"));
  if (createHash("sha256").update(bytes).digest("hex") !== all.snapshotDigests[name]) throw Error(`사본 불일치 ${name}`);
  return JSON.parse(bytes);
}
const [library, links] = await Promise.all(["safeclaw_hazard_library", "safeclaw_hazard_library_links"].map(table));
const queue = (await readFile(path.join(out, "fit-queue-service.jsonl"), "utf8")).split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line));
if (queue.length !== service.totals.pendingPairs) throw Error("서비스 대기 목록 건수가 맞지 않습니다.");
const concepts = new Map(library.map(row => [row.concept_id, row]));
const factoryProcs = new Set(all.reports.filter(r => r.major === "제조업").flatMap(r => r.processes.map(p => p.code)));
const direct = new Set(), factoryExample = new Map();
for (const link of links.filter(l => l.link_kind === "kras_process")) {
  direct.add(`${link.ref}/${link.concept_id}`);
  if (factoryProcs.has(link.ref) && !factoryExample.has(link.concept_id)) factoryExample.set(link.concept_id, link.ref);
}
const vocabulary = /선삭|프레스|원료 포대|금형|선반 척|절곡기|히터 단자함/u;
const flags = queue.filter(q => direct.has(`${q.process}/${q.concept}`) && factoryExample.has(q.concept)
  && vocabulary.test(concepts.get(q.concept).hazard));
const ranked = Object.entries(Object.groupBy(flags, r => r.industry)).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
const lines = ["# 소분류별 측정표", "", "측정 단위는 업종에서 고른 모든 공정입니다. 개념 수는 공정별 중복을 제거한 뒤 합산했습니다. 질문 수는 업종 안에서 묶은 값입니다.", "",
  "| 범위 | 소분류 | 실공정 | 공정×개념 | 질문 합계 | 원문 없는 공정 | 구체 문장 없는 공정 | 자리 행만 있는 공정 | 질문 40개 초과 |",
  "|---|---:|---:|---:|---:|---:|---:|---:|---:|"];
for (const report of [service, all]) {
  const ps = report.reports.flatMap(r => r.processes);
  lines.push(`| ${report.scope} | ${report.reports.length} | ${ps.length} | ${ps.reduce((n,p)=>n+p.conceptCount,0)} | ${report.reports.reduce((n,r)=>n+r.questionCount,0)} | ${ps.filter(p=>p.withoutSentence).length} | ${ps.filter(p=>p.withoutReviewedSentence).length} | ${ps.filter(p=>p.placeholderOnly).length} | ${report.reports.filter(r=>r.questionCount>40).length} |`);
}
lines.push("", "## 문맥이 어긋날 수 있는 서비스업 공정", "",
  `미판정 ${queue.length}쌍 가운데 ${flags.length}쌍이 아래 조건을 모두 충족합니다. ${ranked.length}개 소분류에 걸쳐 있습니다.`, "",
  "1. 서비스업 공정과 제조업 공정이 같은 개념에 각각 kras_process로 직접 연결됩니다.",
  `2. 해당 라이브러리 위험 문장에 다음 제조 작업 표현 가운데 하나가 있습니다. ${vocabulary.source.split("|").join(", ")}.`, "",
  "이 조건은 검수 순서를 정할 때 쓰는 근거입니다. 제조 설비를 실제 취급하는 서비스업 공정도 있으므로 최종 적합 판정은 작업 문맥을 확인해야 합니다.", "",
  "| 소분류 | 대기 쌍 | 서비스 공정 예 | 같은 개념의 제조 공정 예 | 개념 및 문장 단서 | 라이브러리 출처 |", "|---|---:|---|---|---|---|");
for (const [industry, samples] of ranked) {
  const q = samples[0], lib = concepts.get(q.concept);
  lines.push(`| ${industry} ${q.industryName} | ${samples.length} | ${q.process} ${q.processName} | ${factoryExample.get(q.concept)} | ${q.concept} · ${lib.hazard.match(vocabulary)[0]} | ${lib.origin} · ${[...new Set(lib.sources.map(s => s.kind))].join(", ")} |`);
}
lines.push("", "## 질문 40개 초과", "", "| 소분류 | 이름 | 대분류 | 질문 |", "|---|---|---|---:|");
for (const r of all.reports.filter(r=>r.questionCount>40).sort((a,b)=>b.questionCount-a.questionCount || a.business.localeCompare(b.business))) {
  lines.push(`| ${r.business} | ${r.label} | ${r.major} | ${r.questionCount} |`);
}
lines.push("", "## 소분류 282개 전수", "", "공정 코드별 이름과 개념 수는 [전수 JSON](repro-all.json)의 각 업종 processes에 있습니다. 공정 0개인 업종에는 초안에서 현장 확인 한 행을 별도로 만듭니다.", "",
  "| 코드 | 소분류 | 실공정 | 공정별 개념 수 (평가 순서) | 질문 | 원문 없는 공정 코드 | 자리 행만 있는 공정 코드 |", "|---|---|---:|---|---:|---|---|");
for (const r of all.reports) {
  const codes = field => r.processes.filter(p=>p[field]).map(p=>p.code).join(", ") || "—";
  lines.push(`| ${r.business} | ${r.label} | ${r.processCount} | ${r.processes.map(p=>p.conceptCount).join(", ") || "—"} | ${r.questionCount} | ${codes("withoutSentence")} | ${codes("placeholderOnly")} |`);
}
await writeFile(path.join(out, "diagnosis-tables.md"), lines.join("\n")+"\n");
console.log(JSON.stringify({ industries: all.reports.length, reviewPairs: flags.length, reviewIndustries: ranked.length }));
