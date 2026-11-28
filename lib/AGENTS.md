# lib/ 작업 규칙

- 타입 규율: `any` 금지. 외부 데이터는 `unknown` + type guard(isRecord, readString) 패턴.
- 정책/결정 로직(타임아웃 예산, 모델 체인, 재시도 규칙 등)은 순수 함수로 `lib/*-policy.ts`에 분리하고 `tests/`에 vitest 단위 테스트를 붙인다. 예: `ai-deliverables-policy.ts`.
- AI 타임아웃 env는 경로별로 분리되어 있다:
  - `GEMINI_TIMEOUT_MS` → `lib/ai.ts` (/api/ask 본문 답변 경로, 기본 25s)
  - `GEMINI_DELIVERABLES_TIMEOUT_MS` → `lib/ai-deliverables.ts` (구조화 문서 7-way 병렬, 기본 45s)
  - deliverables가 `GEMINI_TIMEOUT_MS`를 상속하게 만들지 말 것 — prod에서 20s로 물려받아 전 문서 타임아웃된 이력 있음 (2026-07-02).
- Vertex 호출은 `lib/vertex/client.ts` `generateWithVertex(model, prompt, {generationConfig, timeoutMs})` 경유. Promise.race 타임아웃 내장.
- 외부 연동은 전부 `mode: mock|live|fallback` + `status.detail` 문자열 패턴 (lib/types.ts AskResponse).
- 검증 명령 (Windows Git Bash): `npm.cmd test` / `npm.cmd run typecheck` / `npm.cmd run build`.
- 위험성평가 품질 규칙(`lib/risk-v0/quality.ts`)을 더하면 `QUALITY_RULE_IDS`와 `tests/risk-v0-quality.test.ts`의 `POSITIVE` 양성 표본을 함께 더한다(표가 규칙 전부를 덮는지 시험이 센다). 메시지는 「확인 필요」로 끝낸다. 척도의 허용 경계·구간은 `QualityScaleInput.spec`(원장 = `specFromRow`, 체험 = 내장 `BUILTIN_SPECS`)에서 읽고, 내장 척도에 경계 숫자를 새로 넣지 않는다(사업장이 정한다). 체험 경로(`trial-core`)는 `actions: []` 로 부르므로 조치 행만 보는 규칙은 체험에서 영영 안 난다 — 조치 행이 없으면 원장 칸 글자(`fields.controlMeasure` 등)로 보는 갈래를 함께 둔다(RQ-R06 `ppeOnlyMeasure`). 「조치 없음」 문구 판정은 두 곳에 따로 있다 — 내용 점검 `quality-content.ts` `NO_ACTION`(칸 전체 일치로만 넓힌다)과 `quality.ts` 담당·기한 판정. 한쪽을 넓혀도 다른 쪽은 그대로다. 체험 경로는 `evaluateContentQuality(rows, scales, { processReference: PROCESS_HARM_REFERENCE })` — 참고 데이터(reference)가 없어 Q01·Q02 가 안 돌고, 공정별 흔한 위험은 오프라인 표(`process-harm-reference.ts`, RQ-Q09)로 본다. 이 표는 reference 가 있으면 쓰지 않으므로 원장 경로 결과는 안 바뀐다. 표 항목을 더하면 교차시험 재실행(AIR 프레스·주방·하인리히)으로 새 후보 0건을 확인한다. 라이브러리 규칙과 같은 결함을 오프라인 갈래로 더할 때는 라이브러리 규칙이 이미 낸 행을 건너뛴다(RQ-Q08 ← RQ-Q02 `q02Rows`). `POSITIVE` 표본은 `useContent` 의 참고 데이터가 라이브러리 규칙을 먼저 내므로 오프라인 규칙 표본에서는 `reference = null` 로 둔다.
- 체험 경로의 회차 결과는 세 묶음이다(`trial-core` `fileCycleFindings`·`recordNotes`·`ledgerFindings`). 참여(RQ-P01)·결과 공유(RQ-S02)는 파일 안 흔적(`trial-records.ts` `findRecordTraces`)으로 가른다 — 평가 행 본문은 보지 않고(대책의 「게시·교육」은 기록이 아니다), 이름표처럼 짧은 칸(`RECORD_LABEL_MAX`)·시트 이름만 본다. 낱말을 넓히면 결재란(작성·검토·승인·서명)·별첨 사례 문장 음성 표본(`tests/risk-v0-trial-records.test.ts`)이 그대로인지 보고, 교차시험 재실행(`RECORDS=1`)으로 가람·AIR·하인리히 판정을 다시 적는다.
- 시트 행 분류(`lib/risk-v0/sheet-binding.ts` `classifyRows`)는 넷째 인자로 시트 병합(`info.merges`)을 받아야 공정 구획 제목 행(위험요인 열과 위험성 열을 한 칸으로 덮는 병합)을 뺀다. 새 호출처도 병합을 넘긴다. 시험 합성 입력은 빈 행을 추출에서 빼고, 병합 칸은 엔진처럼 같은 글자를 `mergedFrom` 으로 복제한 모양과 null 모양 둘 다 본다.
- 되쓰기(`writeback.ts`)는 `field:`·`scale:` 열 말고 `acceptable` 열도 쓴다(원장 `acceptable` → 원래 칸 표기: 체크 칸·O/X·허용/불가 계열). 이월 병합은 「허용 열이 묶였으면 파일 값」이라, 허용 여부를 되쓰지 않으면 재업로드 때 사람이 정한 값이 옛 글자로 덮인다 — 둘은 함께 바꾼다.
- 시트 표 폭(자료 끝의 전폭 제목 판정)은 되쓰기 ID 열(`SAFECLAW_HAZARD_ID`, 인쇄 범위 밖 오른쪽)을 뺀 머리글 열로 잰다. 자료 끝·행 고르기를 고치면 ID 열이 붙은 재업로드 표본에서도 채택 행이 같은지 시험한다.
- 허용 여부 열(`acceptable`)은 위험요인 열에서 머리글이 빈 열 없이 이어진 본 표 범위 안에서만 묶고, 위 칸이 개선 후·잔여 문맥이면 묶지 않는다(원장에 개선 후 허용 칸이 없다). 칸 값은 `parseAcceptable` 하나로 읽는다(체크 칸 표기 먼저, 불가 먼저, 조건부는 칸 전체). 화면 이름표는 `result-view.ts` `ACCEPTABLE_OPTIONS`·`acceptableLabel` 한 곳 — 영문 값을 화면에 내지 않는다.
- 엔진이 주는 엑셀 날짜 칸 「…T15:00:00.000Z」는 ExcelJS 가 벽시계를 UTC 로 읽은 값이다 — Z 는 시간대 변환 없이 적힌 연월일로 읽고, 명시적 오프셋(+09:00 등)만 옮긴다(`quality.ts` `isoInstantToKstDate`). 시각 범위 밖이면 날짜 아님.
