# 에이전트 규칙표

이 저장소에서 에이전트가 되풀이한 실수와, 그것을 **막는 장치**를 짝지어 둔다.
지적을 받으면 실수를 고치고 여기 한 줄을 더한다. 규칙이 이미 있는데 막는 장치가 없으면
그것은 반복이다. 같은 변경에서 장치를 만든다(pstack `/correct`).

## 막는 장치(CI 에서 실패한다)

| 규칙 | 막는 장치 | 근거 |
|---|---|---|
| 확정본·전파본 스냅숏은 ee5c56f0의 발행 바이트를 유지한다. 검토안의 이번 회차 미분류 대책·담당·기한은 칸당 200자로 제한하고, JSON 증가분이 500,000바이트를 넘으면 세 칸을 전 행에서 생략한다 | `tests/risk-v0-meeting-export.test.ts` · `tests/risk-v0-meeting-snapshot.test.ts`(두 발행본 전체 바이트, 검토안 상한, 구·신 엔진 본문) | D-1 4차 루프 정지 |
| 처음 만들어요 분류는 공정별·건설 배치 전체별 id순 첫 1,000행을 사용한다. 배치 GET은 인코딩된 URL 6,000바이트 이내로 보내고, 총수가 있으면 마지막 행까지 읽는다 | `tests/risk-v0-hazard-suggest.test.ts`(단건 응답 바이트·실제 GET·후속 페이지 오류 대조) | PR G 2차 경계 시험 |
| 공정이 비거나 업종과 무관한 업종은 KRAS 원본을 고치지 않고 industry-borrow 설정으로 다른 업종 공정을 빌린다 | `tests/risk-first-time-industry-catalog.test.ts` · `tests/first-time-industry-borrow-reader.test.ts`(운영 조회기) | 50106·50109 화물운수업, 10301 석회석광업 |
| 사업자번호 조회 추천은 공단 코드 먼저(표준산업분류 10차·산재 코드 정확 일치), 업종명 낱말 맞추기는 하지 않는다(코드 없으면 글자 그대로 같은 이름만, 아니면 빈 추천) | `tests/first-time-industry-suggest.test.ts` · `tests/risk-v0-first-time-workplace.test.ts` · `tests/first-time-industry-ui.test.ts` | #181 음식점에 제조업을 추천한 사례 |
| 비회원 답은 sessionStorage(safeclaw:first-time-carry, 10분, 한 번 읽으면 지움)로만 로그인 뒤에 넘긴다 — 서버 저장 금지 | `tests/acceptance/first-time-carry.acceptance.test.ts` · `tests/acceptance/first-time-guest-carryover.acceptance.test.ts` | 261208 비회원 답 이어 쓰기 |
| 처음 만들어요 회원 업종판은 사업자번호를 업종 검색창(숫자 10자리)에서 받는다 — 별도 단계 없음, 비회원은 로그인 안내만 | `tests/acceptance/first-time-biz-in-search.acceptance.test.ts` | 261208 업종 검색창에서 사업장 조회 |
| 제안본과 질문은 현재 미리보기의 행별 답을 공유하고, 질문을 보류해도 회원·비회원 생성 요청에 기존 표시를 담는다 | `tests/first-time-industry-ui.test.ts` | 261207 제안본 전환 시 행 표시 유실 |
| 처음 만들어요의 긴 질문에서는 같은 일 이름과 그 안의 같은 위험 문장을 한 번씩 표시하고, 체크한 문장의 모든 원장 행 열쇠에 답을 기록한다 | `tests/risk-v0-first-time-questions.test.ts` · `tests/first-time-industry-ui.test.ts` | 261207 동명 공정의 펼침 목록 중복 |
| 기다리지 않는 스트림 cancel(`void reader.cancel()`·맨 문장·화살표 본문)은 `.catch(() => undefined)` 로 끝낸다 | `tests/stream-cancel-catch-contract.test.ts`(TypeScript AST 검사, `node scripts/check_stream_cancel.mjs`) | #124 — abort 리스너 2곳이 unhandledRejection |
| 코드 파일은 작업본에서도 LF | `.gitattributes`(`*.ts`·`*.mjs` 등 `eol=lf`) + `tests/shebang-lf-worktree.test.ts`(셔뱅 첫 줄 CR 검사, `node scripts/check_shebang_lf.mjs`) | 261026·261027 CRLF 셔뱅 SyntaxError |
| 타이포 역할 판정은 감사 스크립트 하나만 한다 | 표 = `lib/frontend-design-contract.ts`(`frontendTypographyRoles`·`frontendSemanticRoleOverrides`), 함수 = `scripts/frontend_typography_classifier.mjs`. vitest 계약은 판정을 따로 구현하지 않고 감사를 돌린다 | #121 — 같은 textarea 를 한쪽은 longform, 한쪽은 body |
| `query_safety_knowledge` 가 `registeredTasks`·도구 설명문 예시로 약속한 입력은 도구 진입점(`buildPublishedSafetyKnowledge`)에서 `found:true` 여야 한다. 퍼지 포함 매칭은 열지 않는다(정확 일치만) | `tests/query-safety-knowledge-contract.test.ts`(등록 작업유형 전수·MCP↔클로 설명문 예시 일치·위험요인 정확 일치·부분 문자열 음성) | 261122 원격 MCP 점검 P0 — 등록 10개 중 7개가 이름 그대로 물어도 found:false |
| 공개(토큰 없음) MCP 스코프에 테넌트 데이터 도구·공급자 fanout 도구를 넣지 않는다. `generate_risk_assessment` 는 공개면 `template` 로 고정한다 | `tests/mcp-public-tier.test.ts`(허용 목록을 도구 전수와 대조) + `tests/mcp-risk-assessment-default-mode.test.ts`(모드 고정 계약) | 261112 — 무인증 공개 전환. 새면 남의 현장이 보이거나 우리 모델 비용이 나간다 |
| 화면 지문 identity(`canonicalFrontendIdentityFiles()` 가 돌려주는 파일 — app·components 의 모든 TSX 포함)를 바꾸면 `static-audit.json` 을 다시 만들어 같은 PR 에 넣는다. 그리고 브라우저 매트릭스를 다시 만들거나(`node ./scripts/frontend_consistency_browser_audit.mjs`), `evaluation/frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json` 에 새 identity 와 사유 한 줄을 더한다(static-audit 재생성 뒤의 값으로) | `tests/frontend-route-coverage.test.ts`(identity 불일치면 실패, 브라우저 보고서가 뒤처졌는데 목록에 없으면 실패. 판정 = `browserEvidenceLagDecision`) | #121·#123 · 과제 22(07-18 보고서 문자열만 보고 통과하던 탈출구) |
| `lib/risk-v0/**` 는 xlsx·pptx 를 직접 만들거나 읽지 않는다 — `exceljs`·`pptxgenjs`·`lib/xlsx-builder` import 금지, 문서는 k-labor 원격 오피스 도구(`callOfficeTool`)에 맡긴다 | `tests/risk-v0-no-local-office.test.ts`(lib/risk-v0 아래 .ts·.tsx 본문의 금지 import 검사) | 위험성평가 v0 P1 — 문서 엔진 로컬 재구현 금지(`docs/risk-v0/README.md`) |

## 고르는 도구(막지는 않는다)

| 언제 | 도구 |
|---|---|
| PR 올리기 전 | `node scripts/affected_tests.mjs` — 바뀐 파일로 돌릴 시험과 명령(지문 재생성·`leave:test`)을 고른다. 바뀐 모듈 import grep 만으로 고르지 않는다(#121 CI 18분). 선택 규칙은 `tests/affected-tests-selection.test.ts` 가 고정한다 |
| 병합 뒤 운영 확인 | `.claude/skills/verify-safeclaw/`(`verify.mts doctor` / `drive`) |

## 한 번만 할 일

- `.gitattributes` 는 **새로 꺼낸 파일에만** 걸린다. 이 변경 전에 만든 작업본은 `node scripts/check_shebang_lf.mjs` 가 FAIL 이면 그 파일들을 지우고 `git checkout -- <파일>` 로 다시 꺼낸다(커밋 안 한 변경이 없을 때).

## 판단으로 남긴 것(장치 없음)

- 운영에서 로그인 full(AI 생성) 실행 금지. 합성 입력만.
- 서비스 문구에 「노무사」·확률·적중률 금지(사용자 출력 게이트가 일부를 막는다).
- 소개 화면 운영자 경력 문장은 예외(261214 재홍님 지시)
- 프로세스 종료는 PID 지정. `taskkill /IM node.exe` 금지.
