import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const evidence = fileURLToPath(new URL("../evaluation/first-time-all-industries/", import.meta.url));
const fitTable = new URL("../lib/risk-v0/first-time/industry-fit.json", import.meta.url);
const count = n => n.toLocaleString("ko-KR");
const readJson = async file => JSON.parse(await readFile(file, "utf8"));

export async function firstTimeResult(out) {
  const ref = name => path.relative(out, path.join(evidence, name)).split(path.sep).join("/");
  const [restaurant, service, all, before, table] = await Promise.all([
    ...["restaurant", "service", "all"].map(scope => readJson(path.join(out, `repro-${scope}.json`))),
    readJson(path.join(evidence, "service-fit-before.json")), readJson(fitTable)
  ]);
  const serviceIds = new Set(service.reports.map(r => r.business));
  const pairs = table.pairs.filter(p => serviceIds.has(p.industry) && p.judgedBy === "gpt-6.2-astra" && p.judgedAt === "2026-12-06");
  const fit = pairs.filter(p => p.fit).length;
  const replaced = pairs.filter(p => !p.fit && p.sentence).length;
  const fieldChecks = pairs.length - fit - replaced;
  const agreed = pairs.filter(p => p.review === "agreed").length;
  const sameSnapshot = Object.entries(before.snapshotDigests).every(([k, v]) => restaurant.snapshotDigests[k] === v);
  const comparison = [];
  if (sameSnapshot) {
    const actual = restaurant.reports.map(r => ({ business: r.business,
      patterns: r.patterns.map(p => ({ pattern: p.pattern, rows: p.rows, sha256: p.hashes[0] })) }));
    if (JSON.stringify(actual) !== JSON.stringify(before.restaurant)) throw Error("음식점 저장 결과가 반영 전과 다릅니다.");
    let total = 0, previous = 0, current = 0;
    const original = service.reports.filter(row => !row.borrowedFrom);
    const borrowed = service.reports.filter(row => row.borrowedFrom);
    if (borrowed.length) {
      const added = borrowed.reduce((sum, row) => sum + row.processes.length, 0);
      comparison.push(`기존 공정의 전후 비교에서 새로 빌린 공정 ${added}개(${borrowed.map(row => row.business).join("·")})를 제외했다. 업종별 재현에는 모두 포함했다.`, "");
    }
    comparison.push("| 서비스업 대분류 | 전체 공정 | 반영 전 | 반영 후 | 감소 |", "|---|---:|---:|---:|---:|");
    for (const group of before.groups) {
      const processes = original.filter(r => r.major === group.major).flatMap(r => r.processes);
      if (group.processes !== processes.length) throw Error(`비교할 공정 수가 다릅니다. ${group.major}`);
      const after = processes.filter(p => p.withoutReviewedSentence).length;
      comparison.push(`| ${group.major} | ${processes.length} | ${group.withoutReviewedSentence} | ${after} | ${group.withoutReviewedSentence - after} |`);
      total += processes.length;
      previous += group.withoutReviewedSentence;
      current += after;
    }
    comparison.push(`| **합계** | **${total}** | **${previous}** | **${current}** | **${previous - current}** |`);
    if (current > 0) {
      comparison.push("", "구체 문장이 없는 공정은 다음과 같다.", "");
      for (const industry of original) {
        for (const p of industry.processes.filter(p => p.withoutReviewedSentence)) {
          comparison.push(`- ${industry.label} · ${p.name} (${industry.business}/${p.code}) — 연결된 라이브러리 개념 ${p.conceptCount}개`);
        }
      }
    }
    comparison.push("", `음식점 3종의 답안 3종 모두 반영 전과 원장 행 수·내용·순서 및 생성 요약의 SHA-256이 일치했다. [반영 전 측정값](${ref("service-fit-before.json")})`);
  } else {
    comparison.push("입력 사본이 달라 2026-12-06 기준과의 전후 비교는 생략했다.");
  }
  const scopes = { restaurant: "음식점", service: "서비스업", all: "전체" };
  return [
    "# 서비스업 적합 판정 반영 결과", "",
    `2026-12-06 서비스업 **${count(pairs.length)}쌍**에 아스트라의 적합 여부와 문장을 반영했다. 각 쌍의 판정자는 \`gpt-6.2-astra\`로 기록했다.`, "",
    "| 판정 사용 방식 | agreed | astra-only | 합계 |", "|---|---:|---:|---:|",
    ...[["라이브러리 원문 사용", p => p.fit], ["업종 문장 사용", p => !p.fit && p.sentence],
      ["부적합·대체문장 없음 → 현장 확인", p => !p.fit && !p.sentence]].map(([label, predicate]) => {
      const subset = pairs.filter(predicate);
      const shared = subset.filter(p => p.review === "agreed").length;
      return `| ${label} | ${count(shared)} | ${count(subset.length - shared)} | ${count(subset.length)} |`;
    }),
    `| **합계** | **${count(agreed)}** | **${count(pairs.length - agreed)}** | **${count(pairs.length)}** |`, "",
    `두 모델이 같은 적합 여부를 선택하고 모두 high인 쌍을 agreed로 표시했다. 후속 검수 대상은 \`review === "astra-only"\`로 찾을 수 있다. 원문 사용 ${count(fit)}쌍과 대체문장 사용 ${count(replaced)}쌍에는 라이브러리 중대성으로 위험성·허용 여부를 추천하고 빈도는 기존 규칙을 따른다. 대체문장이 없는 ${count(fieldChecks)}쌍은 현장 확인 행으로 남는다. 서비스업 미판정 대기는 ${count(service.totals.pendingPairs)}쌍이다.`, "",
    "## 구체 문장이 없는 공정", "",
    "한 공정의 초안에 원문 또는 업종 대체문장으로 대책을 채운 행이 하나도 없으면 집계했다. 공정 자체가 없는 업종의 자리 행은 분모에서 제외했다.", "",
    ...comparison, "", "## 재현 결과", "",
    "| 범위 | 통과 / 전체 업종 | 실패 | 생성 회차 | 모르겠어요 행 | 있어요 행 | 섞음 행 |", "|---|---:|---:|---:|---:|---:|---:|",
    ...[restaurant, service, all].map(r => {
      const rows = [0, 1, 2].map(i => count(r.reports.reduce((sum, s) => sum + s.patterns[i].rows, 0)));
      return `| [${scopes[r.scope]}](repro-${r.scope}.md) | ${r.totals.passedCount} / ${r.totals.industries} | ${r.totals.failedCount} | ${count(r.totals.cyclesCompared)} | ${rows.join(" | ")} |`;
    }), "", `업종마다 고정 답안 3종으로 독립된 메모리 사업장에 ${all.runs}회씩 원장을 생성했다. 회차별 식별자와 생성·수정 시각을 제외한 저장 결과를 대조했다.`, "",
    "## 시험 및 검증", "",
    `반영 전에는 적합 판정 조회, 아스트라 단독 문장 조회, 무문장 행의 미판정 집계에서 3건이 실패했다. 반영 후 같은 시험 파일 2개의 30건이 통과했다. 기존 음식점 고정 해시 단언도 통과했다. [RED](${ref("service-fit-red.log")}) · [GREEN](${ref("service-fit-green.log")})`, "",
    `[입력 전수 대조 및 재실행](${ref("service-fit-apply.log")}) · [범위별 재현](${ref("repro-run.log")}) · [관련 Vitest](${ref("vitest-green.log")}) · [typecheck](${ref("typecheck.log")}) · [화면 일관성 감사](${ref("frontend-audit.log")})`, ""
  ].join("\n");
}
