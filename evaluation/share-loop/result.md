# SafeClaw 공유·취합·정리 루프

2026-12-19 · feat/share-loop 작업 트리. 커밋·배포·운영 DB 반영 없음.

## PR #233 검수 반영

기준 커밋 `0ec840c8`. 검수 원문 `D:/Users/iceam/dev/_reviews/261219_pr233/astra/result.md`의 6개 지적을 수정했다. D9의 027 허용 여부는 대표 허가 후 병합 시 처리한다. 이번 작업에서는 `tests/acceptance/**`와 마이그레이션을 수정하지 않았다.

| 항목 | 변경 파일과 동작 | 회귀 시험 파일·줄과 이름 | 수정 전 실패 로그 |
|---|---|---|---|
| P1 동시 확인 | `lib/risk-v0/share-loop-store.ts:95–113` 다른 응답이 저장돼 버전이 올라가면 다시 집계한다. 12초 안에 재시도를 시작하며 버전이 멈추면 오류를 반환한다. | `tests/share-loop-server.test.ts:116` · `stores every acknowledgement in a burst of %i workers` (6명·8명), `:190` · `stops retrying a rejected write if the revision never advances` | `red-burst.log` (두 인원 모두 저장 실패) |
| P1 미완료 대책 | `lib/risk-v0/ledger-service.ts:1539–1546` 추가 조치가 있으면 원래 완료일을 쓰지 않는다. 전부 효과 확인한 경우 가장 늦은 확인일을 표시하고 재조치 중에는 진행 중으로 표시한다. | `tests/share-loop-server.test.ts:82` · `uses the latest verification only when every additional measure is verified` | `red-records.log` (재조치인데 2026-12-01 표시) |
| P2 엑셀 인원과 명단 | `lib/risk-v0/ledger-service.ts:363–396,1641–1645,1655` 같은 응답 목록에서 링크별 공유·참여 인원과 이름·시각, 신규·변경 여부를 만든다. | `tests/share-loop-server.test.ts:98` · `exports counts and rosters from the same replies when a worker joins during export` | `red-records.log` (2명이 응답했을 때 1명 표시) |
| P2 완료일 형식 | `lib/risk-v0/share-loop.ts:45` 원장과 같은 `parseLooseDate`를 사용한다. 점과 슬래시를 처리하고 달력에 없는 날짜는 제외한다. | `tests/share-loop-server.test.ts:59` · `normalizes the ledger completion date %s for sharing` | `red-content.log` (점·슬래시·2월 30일) |
| P2 핵심요인 기술법(OPS) | `lib/risk-v0/ledger-service.ts:1536–1542` 위험성 수준 값이 비어 있으면 추가 개선 필요·불필요를 표시한다. 위험에 노출되는 사람의 정보는 공유하지 않는다. | `tests/share-loop-server.test.ts:69` · `shares the OPS improvement decision %s without exposing who is at risk` | `red-content.log` (두 판단 모두 누락) |
| P3 화면 검증 이력 | `evaluation/frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json:585–594` 종전 `da7156c5…`를 복원하고 `7076ce5f…`를 뒤에 추가했다. `origin/master` 대비 6줄 추가·삭제 0줄. `tests/frontend-route-coverage.test.ts:21–22`에서 검사 코드를 표준 입력으로 전달해 Windows 명령줄 길이 제한을 피했다. | `tests/frontend-route-coverage.test.ts:719` · `preserves the consent evidence when appending the share loop identity` | `red-lag.log` (기존 지문·사유 누락) |

### 수정 후 검증

로그는 모두 `evaluation/share-loop/`에 있다. 동시성은 메모리 저장소, 엑셀은 합성 원장에서 작업자에게 전달한 시트 데이터로 확인했다. 운영 DB 동시 쓰기와 전체 브라우저 매트릭스는 실행하지 않았다.

- `review-tsc.log` · `node node_modules/typescript/bin/tsc --noEmit -p .` 종료 코드 0.
- `review-acceptance.log` · 공유 루프 수락 시험 81건 통과. 아래 13개 파일에 포함되므로 합계에 다시 더하지 않았다.
- `review-ledger.log` · 13개 파일 297건 통과, 1건 건너뜀. `review-more.log` · 15개 파일 226건 통과, 1건 건너뜀. `review-targets.log`는 이번 변경 기준 선별 목록이다.
- `review-browser.log` · 공유 화면 브라우저 시험 4건 통과. `review-audit.log` · 화면 감사 위반 0건, 경로 누락 0건.

- 화면 경로 시험 43건은 일괄 실행과 재실행을 합쳐 통과했다. `review-routes.log`에서 41건이 통과했고 시간 초과 2건 중 정적 감사 전제 조건은 `review-routes-isolated.log`에서 통과했다. 지문 시험은 `tests/frontend-route-coverage.test.ts:393–421`에서 모듈을 한 번 불러오고 임시 파일을 병렬 복사하도록 조정했다. 기존 30초 제한과 판정은 유지했다. `review-fixture.log`에서 지문 시험과 이력 보존 시험이 함께 통과했다.
- 중복을 뺀 검증 범위는 30개 파일에서 570건 통과, 2건 건너뜀이다. D9는 이 합계에 포함하지 않았다.

## 최초 구현 위치

| 경로와 줄 | 동작 |
|---|---|
| `lib/risk-v0/share-loop.ts:26,53,81,94` | 공개 항목 선택, 입력 검증, 이름 중복을 제외한 공유·설문 집계 |
| `supabase/migrations/027_share_loop.sql:2,23,48,53,57` | 링크·확인 표와 소유자 정책, 서버 전용 확인 저장 함수. 026의 조직·동의 버전을 복합 외래키로 참조 |
| `app/api/risk-v0/ledger/[...action]/route.ts:64` · `lib/risk-v0/ledger-api.ts:142` · `lib/risk-v0/ledger-service.ts:1495` | 소유자와 회차를 확인한 뒤 링크 발급·목록, 확인자·의견 목록, 후보 선택·조회 |
| `components/ProcessingAgreementCard.tsx:63` · `app/api/processing-agreement/route.ts:50` · `lib/risk-v0/share-loop-store.ts:42` | 선택한 조직의 소유자가 처리위탁 동의. 동의 없으면 409 |
| `app/api/risk-v0/share/route.ts:27` · `lib/risk-v0/share-loop-store.ts:95,117` | 공개 열람과 확인. 호출자·토큰별 요청 수, 동시 요청 수, 본문 16 KiB 제한. 만료·해제 검사 및 공개 필드 선별 |
| `app/share/[sessionId]/page.tsx:415` · `components/RiskShareRecipient.tsx:10` | 비회원 확인 및 재방문. 기기에 토큰 해시와 확인 표시만 저장 |
| `components/RiskLedgerWorkspace.tsx:1464,1577` · `components/RiskSharePanel.tsx:16,129` · `components/RiskShare.module.css:1` | 회차에서 링크 복사, 확인한 사람과 의견 보기, 다음 회차 후보 선택. 평가표 반영은 다음 초안에서 직접 선택할 때만 수행 |
| `lib/risk-v0/ledger-service.ts:141,363,404,1558,1644,1655` | 기본 엑셀의 참여·공유 시트에 이름·한국 시각 표시. 일반 기록 조회 및 품질 점검에 링크별 기록 포함 |
| `tests/share-loop-server.test.ts:1` · `tests/share-loop-public.test.ts:1` · `tests/share-loop-browser.test.ts:1` · `tests/helpers/share-loop-worker.ts:1` | 합성 원장·공개 API·화면 시험 |
| `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json:4` · `browser-evidence-lag.json` 마지막 항목 | 최종 화면 지문과 전체 브라우저 매트릭스 미갱신 사유 |

## 확인 방법과 범위

- 링크 유효 기간은 별도 지정이 없어 7일로 정했다. 링크에는 발급 시점의 공개 내용만 보관한다. 주소의 `#` 뒤 토큰은 공개 API 요청 헤더로 전송한다.
- 확정된 회차의 기존 참여·공유 행은 013에서 수정이 금지된다. 링크마다 공유 기록과 참여 기록을 각각 한 칸에 저장하고 원장 조회 시 합친다. 확인 저장과 두 집계 변경은 같은 트랜잭션에서 처리한다. 동시에 확인이 들어와 버전이 달라지면 다시 집계한다.
- 확인한 사람 이름은 확인 표에서만 읽는다. 기본 엑셀 공유 기록에는 확인자 전원, 참여 기록에는 의견을 남긴 사람의 이름과 시각이 들어간다. 원본 서식 되쓰기 경로는 변경하지 않았다.
- 보호 수락 시험과 엑셀 생성기는 수정하지 않았다. 운영 DB·Vercel·Supabase 설정 변경, 외부 메시지 발송은 없었다. SQL은 정적 검토만 했으며 실제 DB에서 권한·동시성은 검증하지 않았다. 엑셀은 모의 작업자에 전달되는 두 시트 내용을 대조했다.
- 화면은 합성 자료와 로컬 Chromium으로 확인했다. `owner`, `worker`, `consent`, `acknowledged`, `opinions` 각각 390px·1280px PNG를 이 폴더에 저장했다. 전체 브라우저 매트릭스는 재생성하지 않았다.

## 최초 구현 당시 시험 결과 (검수 반영 전)

- `node node_modules/typescript/bin/tsc --noEmit -p .` 종료 코드 0. `tsc.log` 참조. `git diff --check` 통과.
- 원장·공개 API·동의·엑셀 등 12개 시험 파일에서 272건 통과, 기존 XLSX 재열기 1건 건너뜀. 공유 루프 수락 시험 81건과 새 서버 시험 8건을 포함한다. 수락 건수는 매개변수별로 펼친 Vitest 실행 건수다. `ledger-final.log` 참조.
- 브라우저 시험 4건 통과. Chromium 종료에 시간이 걸려 새 시험의 종료 대기 시간을 180초로 늘려 단독 실행했다. `screens-final.log` 참조.
- 화면 일관성 감사 위반 0건. `audit.log` 참조.
- 화면 경로 검사 42건은 여러 실행에서 통과를 확인했다. Windows 명령줄 길이 제한 때문에 기존 브라우저 증거 목록의 마지막 항목을 갱신했다. 최초 일괄 실행의 지연 및 지문 오류는 분리 재검사했다. `regression.log`, `identity.log`, `identity-final.log` 참조.
- 기존 마지막 화면·기록 시험은 일괄 실행 중 3.5초 화면 로딩 제한과 브라우저 종료 시간 초과가 발생했다. `browser.log`, `ledger.log`, `regression.log`에 첫 실행과 재실행 결과를 남겼다.
- D7 일지 저장과 D17 확정본 PPTX 발행·저장·다운로드·본문 시험은 분리 실행에서 통과했다. `recheck.log` 참조. 여러 실행을 합쳐 마지막 화면 34건과 기록 27건의 통과를 확인했고 기존 기록 시험 4건은 건너뛰었다. 일괄 실행이 모두 통과한 것은 아니다.
- D9 실패 = 027 때문
