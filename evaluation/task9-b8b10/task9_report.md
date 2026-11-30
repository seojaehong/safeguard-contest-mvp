# Task 9 · 작업 전 안전회의 일지와 평가행 분류

`feat/risk-b8-b10` · 기준 커밋 `e957626b` · 2026-11-30. B8은 작업 전 안전회의(TBM) 일지 한 건을 기록해 달력과 점검 결과에서 확인하는 경로를, B10은 평가행의 작업 분류를 고쳐 두 경고를 해소하는 경로를 구현했다. 두 묶음 모두 후속 요구가 남아 있다.

요구 정본은 `_SafeClaw_위험성평가영역_만점로드맵_261128.md`이다. B8의 대상 문항은 113행, B10은 116행에 있다. 아래 행 번호는 이번에 읽은 정본 기준이다.

## B8 · 일지를 저장하면 무엇이 달라지는가

> “TBM 실시 기록(작업일·작업·공유한 위험 고정 저장·참석 인원·소속 도급/수급·진행 역할·확인)” — 151행  
> “① TBM 실시 기록 저장(카드 출력 이력과 묶음)” · “⑤ 달력 화면” — 152행

⑤ 확정·내려받기에서 **작업 전 안전회의 일지와 달력**을 연다. 평가표의 작업·위험 한 건을 선택하고 작업일, 소속별 참석 인원, 진행 역할을 적는다. 실제 공유를 확인한 뒤 저장하면 해당 작업일에 일지 건수와 당시 내용이 보인다. 같은 회차·작업일에 발행한 카드가 있으면 사용한 카드를 선택할 수 있다.

| 요구 | 구현 근거 | 합성 시험 |
|---|---|---|
| 당시에 공유한 작업과 위험을 고정 | `components/RiskTbmJournal.tsx:40`에서 입력하고 `lib/risk-v0/ledger-api.ts:137`로 보낸다. `lib/risk-v0/ledger-service.ts:1296`이 사업장·회차·평가행을 확인하고 `lib/risk-v0/legal-records.ts:192`가 사용자에게 보인 문구와 저장 직전 원장 문구를 대조한다. | `tests/risk-v0-tbm-export.test.ts:151`에서 다른 회차·달라진 문구·미확인·잘못된 날짜나 인원을 거절한다. 원장 위험 문구를 수정한 뒤 일지를 다시 읽어 당시 원문을 검증한다. |
| 카드 출력 이력 연결 | `lib/risk-v0/meeting-export.ts:29`와 `lib/risk-v0/tbm-snapshot.ts:42`가 같은 작업명을 만든다. 기존 카드 발행 경로 `lib/risk-v0/ledger-service.ts:1512`와 발행 이력 조회 `lib/risk-v0/ledger-store.ts:446`을 연결한다. 실제 사용한 카드 ID를 공유 기록의 증빙 참조에 저장한다. | `tests/risk-v0-tbm-export.test.ts:170`에서 카드 발행 직후 결과 공유 경고가 남는지, 일지에 해당 카드가 연결되는지, 다른 날짜 카드가 거절되는지 확인한다. |
| 일자별 달력과 결과 공유 점검 | `components/RiskTbmJournal.tsx:12`가 한국 날짜로 회차의 일지를 모은다. `components/RiskLedgerWorkspace.tsx:1197`에서 저장하고 `components/RiskLedgerWorkspace.tsx:470`에서 달력·점검을 다시 읽는다. 결과 공유 기록은 기존 `lib/risk-v0/quality.ts:338`의 검사에 반영된다. | `tests/risk-v0-tbm-export.test.ts:182`에서 월 경계와 일반 회의 제외를 검사한다. 실제 공유를 저장하면 결과 공유 경고가 해소되고 일정 공유 경고는 남는다. [Edge 조작 기록](browser-smoke.txt) |

저장에는 `013_risk_assessment_ledger.sql:297`의 `ra_sharing`을 쓴다. 작업일은 `shared_at`, 총원은 `audience_count`, 소속별 인원은 `audience`, 당시 작업·위험·진행 역할·확인은 `note`, 평가행·카드 참조는 `evidence_refs`에 들어간다. `020_risk_conditional_contract.sql:31`의 소속별 숫자 칸은 평가 참여 기록용이므로 TBM 한 건으로 평가 참여 행까지 만들지 않는다. 회의 자료는 기존 `meeting-snapshot.ts:181`과 `meeting-export.ts:69`의 구조를 확인했다.

**남음 — 자체 주기와 상시평가 운영.** 142행은 “「자체 주기」 선택지를 넣고 경고 기준을 「규정 주기 초과」로 둔다”고 정한다. 152행은 “상시 회차의 주기는 사업장이 정한다(2주·월, 월 고정 아님)”고 명시한다. 013~023의 회차 정의에는 사업장 실시규정에 정한 주기, 수시 사유, 해당 월의 실제 작업 시작일을 보관할 칸이 없다. 020의 행별 `checkCycle`은 개선조치 확인 주기다. 자체 주기 선택·보존과 이에 따른 초과 경고·회차 자동 생성은 저장 구조 승인 대기로 남겼다. 달력의 빈 날짜에는 미실시 경고를 붙이지 않는다.

그 밖에 휴대폰 공유 링크 열람 자동 적재, 주간 회의록과 이행점검자·점검일, 주간 평가 기간과 월간 평가 시점 점검, 작업일 대비 실시율·빠진 날 경고, 상시평가 이행 현황표와 소속별 공유 현황표 출력, 허용 불가 행 상시 안내가 남았다. 현재 한 건은 한 작업·위험을 기록한다.

## B10 · 작업을 분류하고 빠진 행을 점검하는 경로

> “① 공종 = process, 단위작업 = task 대응 확정 + 세부작업 한 칸(`raw_values.extra` 또는 마이그레이션), 비면 「분류 확인」 경고” — 191행  
> “위험성평가 영역에서는 평가표에 비정형 작업 행이 있는지가 판정을 가른다.” — 195행

④ 고치기에서 행을 열어 공종·단위작업·세부작업을 적고, 평소와 다른 일은 **비정형 작업**으로 표시한다. 저장하면 평가표에 세 단계와 표시가 보인다. 분류 경고는 빈 칸을 가리키며 비정형 작업 확인은 회차 전체에서 한 번 안내한다.

| 요구 | 구현 근거 | 합성 시험 |
|---|---|---|
| 세 단계 분류를 저장하고 다시 열기 | `lib/risk-v0/sheet-binding.ts:146`이 서식 머리글을 구분한다. 공종과 단위작업은 기존 칸을 쓰고, 세부작업과 작업 구분은 013의 `ra_assessments.raw_values`(151행) 안에 저장한다. `lib/risk-v0/ledger-service.ts:172`가 쓰고 `lib/risk-v0/ledger-service.ts:161`이 다시 읽는다. | `tests/risk-v0-ledger-service.test.ts:384`의 네 머리글 대응, 389행의 기존 행 수정·저장소·재조회. 병합 셀 보호와 원본 되쓰기도 회귀 시험에 포함했다. |
| 비정형 행 표시·경고 | `components/RiskScaleInputs.tsx:293`의 행 편집기에서 고르고 `components/RiskLedgerWorkspace.tsx:1042`의 표에서 확인한다. `lib/risk-v0/quality.ts:356`이 빈 분류 칸을, `lib/risk-v0/quality.ts:319`가 비정형 행이 없는 회차를 알린다. | `tests/risk-v0-ledger-service.test.ts:389`에서 빈 분류 → 일상 작업 → 비정형 작업 순으로 저장하고 두 경고가 각각 사라지는 시점을 검사한다. |

기존에 저장한 평가행과 바인딩은 그대로 읽는다. 새로 읽는 서식의 「세부 작업명」은 세부작업 칸으로 제안한다. 같은 칸의 내용이 작업 전 회의 카드에도 이어지도록 원장의 내보내기 변환을 반영했다.

**남음 — 공정표 대비 커버리지, 사전조사, 변경 이력.** 190~192행의 공정표 업로드·평가행과의 대조표, 사전조사 기록표와 사고사례 자동 첨부, 회차 간 변경 이력표, 사람 요인 점검과 전체 요인 재점검 목록은 후속 조각이다. 이번 회차의 빈 분류·비정형 표시 점검만으로 공정표 전체를 조사했다고 판정하지 않는다.

## 검증과 작업 상태

| 검증 | 확인 결과 |
|---|---|
| B8 선행 실패 → 통과 | 새 경로가 404였고, 별도 선행 시험에서는 카드 이력이 누락됐다. 구현 후 8건 통과. [일지 실패](b8-red.txt) · [카드 연결 실패](b8-card-red.txt) · [통과](b8-green.txt) |
| B10 선행 실패 → 통과 | 머리글 연결과 누락 경고 시험 2건이 먼저 실패했다. 구현 후 관련 4개 파일 191건 통과. [선행 실패](b10-red.txt) · [통과](b10-green.txt) |
| 회귀 시험 | 새 세부작업 칸에 맞춰 기존 서식 제안 표본과 병합 셀 되쓰기 시험의 입력 칸을 갱신했다. 최종 `vitest run tests/risk-v0 tests/frontend-route-coverage.test.ts --testTimeout=30000` 결과 52개 파일, 733건 통과, 실패 0건, 건너뜀 2건, 기존 TODO 10건. [변경 전 표본과의 차이](risk-suite.txt) · [최종 실행](vitest.txt) |
| 타입·정적 감사 | TypeScript 종료 0. `node scripts/frontend_consistency_audit.mjs` 결과 위반 0건, 경로 누락 0건. 현재 정적 지문과 기존 브라우저 지문의 차이는 지연 사유에 기록했다. [타입 검사](tsc.txt) · [정적 감사](static-audit.txt) |
| 화면 조작 | Edge 390px에서 실제 행 편집기와 일지 컴포넌트를 합성 콜백으로 연결했다. 분류 저장 → 위험 선택 → 공유 확인 → 일지 저장 → 달 변경을 통과했다. 운영 로그인 화면과 전체 브라우저 매트릭스는 검증 범위 밖이다. [재실행 스크립트](browser-smoke.mjs) · [실행 로그](browser-smoke.txt) |

운영 DB 접속·마이그레이션·배포 없이 검증했다. 기존 `evaluation/share-mobile-p1` 변경 32개는 작업 대상에서 제외했다. Git 인덱스가 쓰기 허용 작업본 밖에 있어 검수용 변경은 미커밋이다. 기준 HEAD는 `e957626b`다.

공유 작업 큐에는 착수 행이 생성됐다. 종료 상태 갱신은 Notion 커넥터가 승인을 요구해 적용되지 않았다. 이 작업 세션에서는 해당 승인을 받을 수 없다. [작업 큐 행](https://app.notion.com/p/428b076864e2818b864ffa6c94de6bad)

## 변경 파일

- 화면 — `components/RiskLedgerWorkspace.tsx`, `components/RiskScaleInputs.tsx`, `components/RiskTbmJournal.tsx`
- 원장 — `lib/risk-v0/ledger-api.ts`, `lib/risk-v0/ledger-service.ts`, `lib/risk-v0/ledger-store.ts`, `lib/risk-v0/legal-records.ts`, `lib/risk-v0/meeting-export.ts`, `lib/risk-v0/quality.ts`, `lib/risk-v0/result-view.ts`, `lib/risk-v0/sheet-binding.ts`, `lib/risk-v0/tbm-snapshot.ts`
- 시험·표본 — `tests/helpers/risk-ledger-fakes.ts`, `tests/fixtures/risk-v0/register-source-proposals.snapshot.json`, `tests/risk-v0-coursework-cases.test.ts`, `tests/risk-v0-ledger-service.test.ts`, `tests/risk-v0-quality.test.ts`, `tests/risk-v0-sheet-binding.test.ts`, `tests/risk-v0-tbm-export.test.ts`, `tests/risk-v0-writeback.test.ts`
- 화면 감사 — `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json`, `evaluation/frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json`
- 산출물 — `evaluation/task9-b8b10/`의 `task9_report.md`, 위 표의 로그·브라우저 스크립트, 영향 시험 선택 목록 [affected.txt](affected.txt)
