import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

function escape(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const sizeLabel = size => size === "original" ? "원본" : `긴 변 ${escape(size)} px`;
const number = value => value == null ? "—" : escape(value.toLocaleString("ko-KR"));
const titleKey = title => title.normalize("NFC").trim().replace(/\s+/gu, " ");

function renderRound(photo, sizes, round) {
  const rows = sizes.map(size => photo.runs.find(run => run.repeat === round && run.size === size));
  const complete = sizes.length > 1 && rows.every(row => row && !row.failure);
  const titles = rows.map(row => new Set(row?.candidates.map(c => titleKey(c.title))));
  const cells = rows.map((row, index) => {
    if (!row) return "<td>실행 기록 없음</td>";
    if (row.failure) return `<td><strong>분석 실패</strong><p>${escape(row.failure)}</p></td>`;
    const items = row.candidates.map(c => {
      const unique = complete && titles.every((set, i) => i === index || !set.has(titleKey(c.title)));
      return `<li><strong>${unique ? `<mark>${escape(c.title)}</mark> <small>이 크기에만 표시</small>` : escape(c.title)}</strong>
        <p>${escape(c.observation)}</p><p>${escape(c.description)}</p></li>`;
    }).join("");
    return `<td>${items ? `<ul>${items}</ul>` : "후보 없음"}
      ${row.signals.length ? `<p class="signals">사진 신호 · ${row.signals.map(escape).join(" · ")}</p>` : ""}</td>`;
  });
  const metrics = [["입력 토큰", "inputTokens"], ["출력 토큰", "outputTokens"], ["호출 시간 (ms)", "elapsedMs"]];
  return `<div class="scroll"><table><caption>${round}회차</caption><thead><tr><th scope="col">비교 항목</th>
    ${sizes.map(size => `<th scope="col">${sizeLabel(size)}</th>`).join("")}</tr></thead><tbody>
    <tr><th scope="row">실제 이미지</th>${sizes.map(size => {
      const v = photo.variants[size];
      return `<td>${v?.width ? `${number(v.width)} × ${number(v.height)} px<br>${v.resized ? "JPEG 축소본" : "원본 그대로"}` : "—"}</td>`;
    }).join("")}</tr>
    <tr><th scope="row">위험 후보</th>${cells.join("")}</tr>
    ${metrics.map(([label, key]) => `<tr><th scope="row">${label}</th>${rows.map(row => `<td>${number(row?.[key])}</td>`).join("")}</tr>`).join("")}
    </tbody></table></div>`;
}

export function renderReport(data) {
  const sizes = ["original", "1600", "1024"].filter(size => data.sizes.includes(size));
  const sections = data.photos.map((photo, index) => {
    const rounds = [...new Set(photo.runs.map(row => row.repeat))];
    return `<section><h2>${escape(photo.name)}</h2>
      ${photo.thumbnail ? `<img alt="${escape(photo.name)} 미리보기" src="data:image/jpeg;base64,${escape(photo.thumbnail)}">` : "<p>미리보기 없음</p>"}
      ${rounds.map(round => renderRound(photo, sizes, round)).join("")}
      <fieldset><legend>사진별 판정</legend>${["원본이 낫다", "비슷", "작은 쪽도 충분"].map(label =>
        `<label><input type="radio" name="verdict-${index}"> ${label}</label>`).join("")}</fieldset></section>`;
  });
  return `<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>사진 크기별 위험 후보 비교</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6f6;color:#142f35;font:16px/1.55 system-ui,sans-serif}main{max-width:1280px;margin:auto;padding:24px}
h1,h2,legend,caption{line-height:1.3}h2{overflow-wrap:anywhere}section{margin:24px 0;padding:24px;background:white;border:1px solid #ccd5d7}
img{max-width:100%;height:auto}table{border-collapse:collapse;width:100%;min-width:700px;table-layout:fixed}caption{text-align:left;font-weight:bold;padding:16px 0 8px}
.scroll{overflow-x:auto}th,td{text-align:left;vertical-align:top;border:1px solid #ccd5d7;padding:10px;overflow-wrap:anywhere}
th{background:#edf3f2}th:first-child{width:8em}ul{padding-left:1.2em;margin:0}li+li{margin-top:1em}td p{margin:.35em 0}
mark{background:#ffe4a7;color:#4e3400}small,.signals{color:#455c60}fieldset{margin:18px 0 0;border:1px solid #ccd5d7}label{display:inline-block;padding:5px 12px 5px 0}
</style><main><h1>사진 크기별 위험 후보 비교</h1>
<p>${data.mode === "mock" ? "모의 응답" : "실제 모델"} · ${escape(data.model ?? "모델 호출 없음")} · 사진 ${data.photos.length}장</p>
<p>강조한 제목은 같은 회차에서 한 크기에만 나왔습니다. 표현이 다른 후보는 관찰 내용으로 대조하세요. 실패한 크기가 있는 회차는 강조를 생략합니다.</p>
${sections.join("")}${data.skipped.length ? `<h2>제외한 파일</h2><ul>${data.skipped.map(s => `<li>${escape(s.name)} · ${escape(s.reason)}</li>`).join("")}</ul>` : ""}
</main></html>`;
}

async function main() {
  const help = "node scripts/photo-size-quality-report.mjs --in <results.json> [--out <report.html>]";
  const { values } = parseArgs({ options: { in: { type: "string" }, out: { type: "string" }, help: { type: "boolean" } } });
  if (values.help) return console.log(help);
  if (!values.in) throw new Error(help);
  const output = resolve(values.out ?? join(dirname(values.in), "report.html"));
  if (output === resolve(values.in)) throw new Error("입력 JSON과 HTML의 경로가 같습니다.");
  const data = JSON.parse(await readFile(values.in, "utf8"));
  await writeFile(output, renderReport(data));
  console.log(output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
