import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function firstTimeResult(out) {
  const [restaurant, service, all] = await Promise.all(["restaurant", "service", "all"].map(async scope =>
    JSON.parse(await readFile(path.join(out, `repro-${scope}.json`), "utf8"))));
  const evidence = fileURLToPath(new URL("../evaluation/first-time-all-industries/", import.meta.url));
  const ref = name => path.relative(out, path.join(evidence, name)).split(path.sep).join("/");
  const processes = all.reports.flatMap(r => r.processes);
  const noProcess = all.reports.filter(r => !r.processCount);
  const rows = r => [0,1,2].map(index => r.reports.reduce((n,s)=>n+s.patterns[index].rows,0));
  const count = n => n.toLocaleString("ko-KR");
  return [
    "# 처음 만들어요 전 업종 1단계 결과", "",
    "## 진단 요약", "",
    `1. KRAS 소분류 **${all.totals.passedCount}개**가 동일 입력으로 같은 원장 행을 생성했다.`,
    `2. 소분류·세부 업종·건설 단위작업을 합친 실공정은 ${count(processes.length)}개다.`,
    `3. 서비스업은 금융·보험, 운수·창고·통신, 기타의사업이며 ${service.totals.industries}개 소분류를 포함한다.`,
    `4. 음식점 3종의 구판 비교에서는 질문 목록 판 이름만 맞추고 전체 행 바이트를 대조했다. [9건 비교 기록](${ref("draft-restaurant-snapshot-parity.log")})`,
    `5. 일반 미판정 쌍은 개념마다 현장 확인 행을 남긴다. 구체 문장을 사용할 수 없는 공정은 ${count(processes.filter(p=>p.withoutReviewedSentence).length)}개다.`,
    `6. 원문이 없어 자리 행만 생긴 실공정은 ${processes.filter(p=>p.placeholderOnly && p.withoutSentence).length}개다.`,
    `7. 공정 자체가 없는 ${noProcess.map(r=>r.business+" "+r.label).join(", ")}은 업종별 현장 확인 행을 한 줄씩 생성했다.`,
    `8. 모든 공정을 선택하면 질문이 40개를 넘는 곳은 전체 ${all.reports.filter(r=>r.questionCount>40).length}개, 서비스업 ${service.reports.filter(r=>r.questionCount>40).length}개다.`,
    `9. 서비스업 판정 대기 목록은 ${count(service.totals.pendingPairs)}쌍이다. 각 행의 개념·판 번호로 사본의 원문과 출처를 찾을 수 있다.`,
    "10. 기존 음식점 화면을 유지했고 일반 업종은 서버 플래그로 연다. 직접 적은 일은 현장 확인 행과 낱말 검색 후보를 제공한다.", "",
    `[진단 보고](${ref("diagnosis.md")}) · [소분류별 측정표](${ref("diagnosis-tables.md")}) · [대기 목록](fit-queue-service.jsonl) · [한 줄의 형식](${ref("fit-queue.schema.json")})`, "",
    "## 재현 결과", "",
    "| 범위 | 통과 / 전체 | 실패 | 생성 회차 | 모르겠어요 행 | 있어요 행 | 섞음 행 |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...[restaurant, service, all].map(r => `| [${r.scope}](repro-${r.scope}.md) | ${r.totals.passedCount} / ${r.totals.industries} | ${r.totals.failedCount} | ${count(r.totals.cyclesCompared)} | ${rows(r).map(count).join(" | ")} |`),
    "", "행 수는 답안별 한 번 생성한 값의 업종 합계다. 회차마다 독립된 메모리 사업장을 사용해 원장에 저장한 순서, 위험·대책·법 칸, 추천값, origin을 비교했다. 서로 다른 사업장·회차·척도 식별자와 생성·수정 시각을 제외했다. 선행 범위의 모집단·답안별 일치·사본·코드 지문을 확인해야 다음 범위를 실행할 수 있다.", "",
    "## 플래그와 변경 파일", "",
    "서버 환경변수 `SAFECLAW_FIRST_TIME_ALL_INDUSTRIES`는 정확히 `true`일 때 일반 소분류 코드를 허용한다. 기본값은 꺼짐이다. 기존 원장 플래그와 사용자·사업장 권한 검증도 적용된다. API 입력은 기존 answers.business에 문자열 코드를 넣고, jobs에는 그 소분류의 공정 코드 또는 빈 배열(전체)을 넣는다. 선택 입력 customJob은 30자까지 받는다.", "",
    "| 위치 | 변경 파일 |",
    "|---|---|",
    "| 서버 라우트 | `app/api/risk-v0/ledger/[...action]/route.ts` |",
    "| `lib/risk-v0/first-time/` | `choices.ts`, `create.ts`, `draft.ts`, `industries.ts`, `restaurant-industries.json`, `fit.ts`, `custom-job.ts`, `restaurant-fit.json` → `industry-fit.json` |",
    "| `lib/risk-v0/` | `hazard-suggest.ts`, `ledger-api.ts`, `ledger-service.ts`, `quality.ts` |",
    "| 도구 | `scripts/first-time-repro-all.mjs`, `scripts/first-time-fit-queue.mjs`, `scripts/first-time-result.mjs`, `scripts/first-time-diagnosis.mjs`, `scripts/kras/restaurant_additions_sql.mjs` |",
    "| `tests/` | `risk-first-time-custom-job.test.ts`, `risk-first-time-industry-catalog.test.ts`, `risk-first-time-industry-draft.test.ts`, `risk-first-time-restaurant-sentences.test.ts`, `risk-v0-first-time-create.test.ts`, `risk-v0-first-time-draft.test.ts` |",
    "| `evaluation/first-time-all-industries/` | 진단 본문·전수표, 범위별 JSON·Markdown 3벌, 검수 대기 JSONL·스키마, 실행 로그 및 이 보고. 폴더의 `.gitignore`는 증거 로그를 포함하도록 한다. |", "",
    "기준 커밋은 `ff1af106`이며 작업 폴더에 결과를 남겼다. PowerShell에서 다음 순서로 같은 사본을 측정할 수 있다.", "",
    "```powershell",
    "$snapshot = 'D:/Users/iceam/dev/_reviews/261206_firsttime_all/kras_snapshot'",
    "$out = 'evaluation/first-time-all-industries'",
    "foreach ($scope in 'restaurant','service','all') {",
    "  node scripts/first-time-repro-all.mjs --snapshot $snapshot --scope $scope --runs 2 --out $out",
    "  if ($LASTEXITCODE -ne 0) { throw \"재현 실패 $scope\" }",
    "}", "node scripts/first-time-diagnosis.mjs --snapshot $snapshot --out $out", "```", "",
    "## 시험 근거와 이동한 단언", "",
    `[구판 고정 및 일반업종 RED](${ref("draft-red.log")}) → [초안 GREEN](${ref("draft-green.log")}). [플래그·서비스 생성 RED](${ref("red-catalog.log")}) → [카탈로그·API GREEN](${ref("green-catalog.log")}). [범위별 실행·선행 단계 거절](${ref("repro-run.log")}).`,
    "", `[관련 Vitest](${ref("vitest-green.log")}) · [TypeScript 검사](${ref("typecheck.log")}) · [화면 일관성 감사](${ref("frontend-audit.log")}). 사무도구 모듈을 별도로 지정해야 하는 기존 XLSX 재열기 시험 1건은 건너뛰었다.`, "",
    "| 기존 단언 | 대응 단언 |",
    "|---|---|",
    "| 식당 판 이름과 저장 origin이 v2 | 새 판 상수와 저장 origin이 qset-kras-v3, 구판 바이트 비교에서 판 이름만 정규화 |",
    "| RESTAURANT_QSET.jobs와 일 순서 일치 | 같은 FIRST_TIME_JOBS와 일 순서 일치, 3종 바이트 비교 추가 |",
    "| 식당 판정 쌍의 일·중복·사유와 대체문장 4개 | 일반 표에서 음식점 묶음을 골라 같은 단언 적용 |",
    "| 대체문장은 isRestaurantUnfit이 false | 같은 쌍의 resolveFit 결과가 useSentence=true이고 출력 문장·대책도 기존 값 |", "",
    "## 2단계 적용 순서", "",
    "1. 소분류 검색 → 실제 하는 일 선택 → 위험별 질문 순서의 화면을 만든다. 직접 입력 옆에 사람 이름을 쓰지 말라는 안내를 두고, 공정이 없거나 질문이 많은 업종에서도 현장 확인으로 마칠 수 있게 한다.",
    "2. 서비스업 대기 쌍을 제품 밖에서 3모델로 교차 검수한다. 사람이 이견을 정리하고 법 근거 원문을 대조한 뒤 새 판을 만든다. 같은 절차를 전체 업종으로 넓힌다.",
    "3. 새 판에서 음식점 → 서비스업 → 전체 재현을 반복한다. 대표 업종의 실제 화면·저장·재열기와 큰 업종의 응답 시간을 확인한 뒤 서버 플래그와 화면을 순서대로 반영한다.", ""
  ].join("\n");
}
