# 비회원 답 이어 쓰기 · Builder 2차 결과

2026-12-08, `feat/first-time-guest-carryover`의 `c713d705` 기준 작업본. G4의 Act on 12개 행(D1~D11, D13)을 반영했다. 지정 시험은 **82건 중 80건 통과, 2건 실패**했다. 두 실패 모두 D5에서 교체한 이전 문구를 보호 시험이 기다리는 지점에서 발생했다.

## 판정표별 변경과 시험

아래 시험 이름은 별도 표기가 없으면 [회원 워크스페이스 시험](../../tests/first-time-carryover-workspace.test.ts)에 있다.

| 행 | 바꾼 곳과 동작 | 시험 이름과 확인 결과 |
|---|---|---|
| D1 | [carry.ts](../../lib/risk-v0/first-time/carry.ts)의 `clearCarry`가 탭의 carry 키를 지운다. [AdminLoginPanel](../../components/AdminLoginPanel.tsx)과 [FieldOperationsWorkspace](../../components/FieldOperationsWorkspace.tsx)는 로그아웃을 시작할 때 호출하고, [공통 인증 클라이언트](../../lib/supabase-browser-client.ts)는 `SIGNED_OUT`을 받을 때도 호출한다. | 「조직 없는 회원이 로그아웃하면 같은 탭의 키를 지운다」, 「회원 원장이 다른 탭의 SIGNED_OUT을 받으면 대기 중인 키를 지운다」 통과 |
| D2 | [RiskLedgerWorkspace](../../components/RiskLedgerWorkspace.tsx)의 비회원 화면 진입과 브라우저 뒤로 가기 캐시에서 복귀한 시점에 키를 지운다. | 「비회원 시작 화면에 들어오면 남아 있던 답을 지운다」, 「비회원이 직접 고른 위험과 표시를 저장한 뒤 로그인 문서로 이동한다」 통과. 후자는 로그인 문서 도착 뒤 저장값과 요청 목록을 확인한다. |
| D3 | [RiskFirstTimeFlow](../../components/RiskFirstTimeFlow.tsx)의 복원 안내 옆 「처음 화면으로」가 `onExit`를 호출한다. | 「현장이 있으면 제안본과 표시를 복원하고 처음 화면으로 돌아간다」 통과 |
| D4 | `carry.ts`에서 저장과 읽기 양쪽에 후보 ID 형식과 길이 제한을 적용한다. `RiskFirstTimeFlow`는 비회원이 고른 ID를 저장하고, 회원 후보와 일치하면 생성 요청에 복원한다. 저장한 후보가 사라지면 「비슷한 위험」을 연다. | 「비회원이 직접 고른 위험과 표시를 저장한 뒤 로그인 문서로 이동한다」, 「만들기와 회차 열기를 마친 뒤에도 미리보기는 한 건이다」, 「저장한 위험이 회원 후보에 없으면 비슷한 위험을 다시 고른다」, 「저장·복원에서 유효하지 않은 후보 ID를 버린다」 4개 입력 통과 |
| D5 | `RiskFirstTimeFlow`의 비회원 초안 안내를 「저장하고 엑셀로 받으려면 로그인하세요. 이 창에서 로그인하면 고른 내용이 이어져요.」로 교체했다. | 「비회원이 직접 고른 위험과 표시를 저장한 뒤 로그인 문서로 이동한다」에서 새 문구와 로그인 이동을 확인했다. 아래 보호 시험 2건은 이전 문구를 요구해 실패했다. |
| D6 | 회원 미리보기가 실패하면 오류와 「다시 불러오기」를 보인다. 이미 읽은 일·직접 적은 일·표시는 컴포넌트 상태에 남고, 재시도에서 같은 답으로 요청한다. | 「미리보기 실패 뒤 같은 답으로 다시 불러오고 일을 고치면 이어 열기 안내를 끈다」 통과. 첫 요청과 재요청 본문이 같고 네 번째 행의 표시가 유지됐다. |
| D7 | `RiskFirstTimeFlow`는 이어 열기 미리보기가 성공한 뒤 안내를 켜고, 일 편집·업종 선택·새 미리보기 요청을 시작하면 끈다. | 같은 재시도 시험에서 실패 화면과 일 편집 후 제안본에는 안내가 없고, 성공 직후 제안본에는 안내가 있음을 확인했다. |
| D8 | `RiskLedgerWorkspace.openFirstTimeCycle`에서 회차 목록을 다시 읽기 전에 진입 상태를 일반 만들기로 전환해 `resume`을 비운다. | 「만들기와 회차 열기를 마친 뒤에도 미리보기는 한 건이다」 통과. 생성 1건, 회차 열기 완료까지 미리보기 총 1건 |
| D9 | [화면 도우미](../../tests/helpers/first-time-industry-page.ts)의 `#workspace-resume`에서 실제 원장을 연다. Playwright 경로 응답으로 합성 인증 세션과 조직·현장을 지정한다. | 「조직이 없으면 답을 유지하고 미리보기를 요청하지 않는다」, 「현장이 있으면 제안본과 표시를 복원하고 처음 화면으로 돌아간다」, 「허용되지 않은 업종이면 키를 지우고 시작 화면을 연다」와 D1·D8 시험 통과 |
| D10 | `RiskFirstTimeFlow`에서 저장 예외를 기록한 뒤에도 로그인 주소로 이동한다. | [비회원 화면 시험](../../tests/first-time-guest-ui.test.ts)의 「비회원이 처음 만들어요를 누르면 플래그에 따라 로그인 안내 또는 초안을 본다」 통과. 저장 함수가 `QuotaExceededError`를 던진 뒤 로그인 주소 도착을 확인했다. |
| D11 | `RiskFirstTimeFlow`의 직접 적은 일 입력과 로딩 표시 조건에 `industries \|\| resume`을 적용했다. 일 목록 등 조회는 「잠시만 기다려 주세요…」, 생성 요청은 「평가표를 만드는 중이에요…」를 표시한다. | 「미리보기 실패 뒤 같은 답으로 다시 불러오고 일을 고치면 이어 열기 안내를 끈다」와 보호 시험 「음식점판은 음식점 세 가지와 한식 음식점의 일곱 가지 일을 표시한다」 통과 |
| D13 | 기존 제안본의 자동 펼침 동작을 [워크스페이스 시험](../../tests/first-time-carryover-workspace.test.ts)에 고정하고 이번 결과로 이 문서를 갱신했다. | 「표시가 있는 네 번째 묶음은 처음부터 펼쳐진다」 통과. 제목을 누르기 전 네 번째 묶음의 `aria-expanded`와 「있어요」의 `aria-pressed`가 모두 `true`였다. |

## 지정 명령 결과

| 시험 파일 | 통과 | 실패 |
|---|---:|---:|
| first-time-carry.acceptance | 16 | 0 |
| first-time-guest-carryover.acceptance | 7 | 2 |
| first-time-biz-in-search.acceptance | 17 | 0 |
| first-time-industry-ui | 23 | 0 |
| first-time-guest-ui | 2 | 0 |
| first-time-carryover-workspace | 15 | 0 |
| 합계 | 80 | 2 |

```powershell
npm.cmd run -s typecheck
node node_modules/vitest/vitest.mjs run tests/acceptance/first-time-carry.acceptance.test.ts tests/acceptance/first-time-guest-carryover.acceptance.test.ts tests/acceptance/first-time-biz-in-search.acceptance.test.ts tests/first-time-industry-ui.test.ts tests/first-time-guest-ui.test.ts tests/first-time-carryover-workspace.test.ts
npm.cmd run -s audit:frontend-consistency
node node_modules/vitest/vitest.mjs run tests/auth-callback.test.ts tests/frontend-route-coverage.test.ts --maxWorkers=1 --testTimeout=30000
```

- 타입 검사(`tsc --noEmit --incremental false`) 종료 코드 0. [타입 검사 로그](round2-tsc.log)
- 지정 Vitest 명령 종료 코드 1. 보호 시험 「비회원 초안에서 이어서 저장하면 현재 답을 탭에 남기고 로그인 문서만 요청한다」와 「비회원이 일을 빼고 제안본을 다시 받으면 사라진 행의 표시를 저장하지 않는다」가 모두 공통 함수에서 이전 안내 문구와의 완전 일치를 기다리다 종료됐다. 두 사례 모두 저장 버튼 클릭 전이다. [이전 문구](../../tests/acceptance/first-time-guest-carryover.acceptance.test.ts#L14) · [실패 위치](../../tests/acceptance/first-time-guest-carryover.acceptance.test.ts#L242) · [지정 명령 로그](round2-tests.log)
- 프런트 정적 감사 종료 코드 0, 위반 0건, 경로 누락 0건. 브라우저 증거 목록 마지막 항목과 정적 감사의 `sourceIdentity`는 `2d2047c438f84ef16e4a31a6ae4eec20b017156173c29270793ece2928e9f918`이다. 전체 경로 브라우저 보고서는 기존 실행 기준이다. [감사 로그](audit.log) · [정적 감사](../frontend-audit-runner-port-v2-2026-07-11/static-audit.json) · [브라우저 증거 목록](../frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json)
- 추가 인증·프런트 경로 계약 시험 56건 통과, 종료 코드 0. [계약 시험 로그](round2-contracts.log)

보호 시험 파일의 변경 내역은 0건이다. 검증은 합성 세션과 응답을 사용한 로컬 브라우저에서 수행했다. 공유 작업 큐는 이 세션에 Notion OAuth 커넥터가 없어 미기록 상태다.
