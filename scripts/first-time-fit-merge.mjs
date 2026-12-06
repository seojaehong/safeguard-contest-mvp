import path from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { agreed, compare, identity, jsonl, judgment, key, loadSources, readRows, save } from "./first-time-fit-io.mjs";

function index(rows, sources, file) {
  const byKey = new Map();
  for (const row of rows) {
    const id = identity(row), k = key(id);
    if (byKey.has(k)) throw Error(file + ": duplicate key " + k);
    try {
      byKey.set(k, { id, decision: judgment(row, sources.get(row.concept + "/" + row.libraryVersion)) });
    } catch (error) { throw Error(file + ": " + k + ": " + error.message); }
  }
  return byKey;
}

function reviewHtml(rows, sources) {
  const review = rows.filter(r => !r.agreed).map(row => ({ ...row, original: sources.get(row.concept + "/" + row.libraryVersion) }));
  const data = JSON.stringify(review).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>공정별 위험 문장 검수</title><style>body{font:16px/1.55 system-ui;margin:2rem auto;padding:0 1rem;max-width:56rem}
section{border-top:1px solid #aaa;padding:1rem 0}label,button{display:inline-block;padding:.5rem}p{white-space:pre-line}h2{font-size:1.2rem}</style>
<h1>공정별 위험 문장 검수</h1><p>검수 대상 ${review.length}쌍 · 선택한 쌍만 파일에 담습니다.</p>
<button id="download">고른 결과 JSON 내려받기</button> <output id="count">0쌍 선택</output><main></main>
<script type="application/json" id="rows">${data}</script><script>
const rows = JSON.parse(document.querySelector('#rows').textContent);
const choices = new Map();
function element(parent, tag, text) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}
function sentence(s) {
  const laws = s.legal_basis.map(ref => [ref.law, ref.article, ref.paragraph, ref.item, ref.title].filter(Boolean).join(" "));
  return [s.hazard, ...s.measures, ...laws].join("\\n");
}
rows.forEach((r, i) => {
  const section = element(document.querySelector("main"), "section");
  element(section, "h2", r.industryName + " › " + r.processName);
  element(section, "small", [r.industry, r.process, r.concept, "v" + r.libraryVersion].join(" / "));
  element(section, "h3", "원래 문장");
  element(section, "p", sentence(r.original));
  for (const [name, d] of [["아스트라", r.astra], ["솔", r.sol]]) {
    element(section, "h3", name + " · " + (d.fit ? "적합" : "부적합") + " · " + d.confidence);
    element(section, "p", d.reason);
    if (d.sentence) element(section, "p", "초안\\n" + sentence(d.sentence));
  }
  const options = [["original", "원문 사용", true, null], ["field-check", "현장 확인", false, null]];
  if (r.astra.sentence) options.push(["astra", "아스트라 초안", false, r.astra.sentence]);
  if (r.sol.sentence) options.push(["sol", "솔 초안", false, r.sol.sentence]);
  for (const [choice, title, fit, draft] of options) {
    const label = element(section, "label"), input = element(label, "input");
    input.type = "radio"; input.name = "row-" + i; input.value = choice;
    label.append(title);
    input.onchange = () => {
      choices.set(i, {industry:r.industry, process:r.process, concept:r.concept, libraryVersion:r.libraryVersion, choice, fit, sentence:draft});
      document.querySelector("#count").textContent = choices.size + "쌍 선택";
    };
  }
});
document.querySelector("#download").onclick = () => {
  const data = rows.flatMap((r, i) => choices.has(i) ? [choices.get(i)] : []);
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:"application/json"}));
  const link = document.createElement("a");
  link.href = url; link.download = "fit-review.json"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
</script></html>
`;
}

async function main() {
  const { values: { astra, sol, out, html } } = parseArgs({ options: {
    astra: { type: "string" }, sol: { type: "string" }, out: { type: "string" }, html: { type: "string" }
  } });
  if (!astra || !sol || !out) throw Error("Usage: --astra <file> --sol <file> --out <file> [--html <file>]");
  const files = [astra, sol, out, html].filter(Boolean);
  if (new Set(files.map(f => path.resolve(f).toLowerCase())).size !== files.length) throw Error("Use distinct input and output files");
  const [a, s, sources] = await Promise.all([readRows(astra), readRows(sol), loadSources()]);
  if (a.length !== s.length) throw Error("Judgment line counts differ");
  const left = index(a, sources, astra), right = index(s, sources, sol);
  const rows = [];
  for (const [k, entry] of left) {
    const other = right.get(k);
    if (!other || !isDeepStrictEqual(entry.id, other.id)) throw Error("Judgment key or metadata mismatch: " + k);
    rows.push({ ...entry.id, agreed: agreed(entry.decision, other.decision), astra: entry.decision, sol: other.decision });
  }
  rows.sort(compare);
  if (html) await save(html, reviewHtml(rows, sources));
  await save(out, jsonl(rows));
  console.log(JSON.stringify({ rows: rows.length, agreed: rows.filter(r => r.agreed).length }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
