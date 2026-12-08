# 비회원 답 이어 쓰기 · Builder 3바퀴 검증 결과

브랜치 `feat/first-time-guest-carryover`, 기준 HEAD `ddd1271565c7cf5ff64d267f94fd16ea392429ae`. 아래 결과는 이 커밋 위의 작업 트리에서 합성 세션과 로컬 브라우저로 검증한 내용이다. 보호 수락 시험 파일 변경은 0건이다.

타입 검사 오류 0건. 지정 시험 6개 파일 95건과 추가 계약 시험 63건이 통과했다. E2·E3·E6은 보호 로직 제거 시 실패하는 것도 확인했다.

## 2바퀴 판정표의 처리 결과

아래 시험 이름은 모두 [비보호 워크스페이스 시험](../../tests/first-time-carryover-workspace.test.ts)에 있다. 인증과 원장은 [화면 도우미](../../tests/helpers/first-time-industry-page.ts)에서 실제 컴포넌트를 열어 확인했다.

| 행 | 바꾼 곳과 동작 | 대응 시험 |
|---|---|---|
| E1 | [RiskFirstTimeFlow](../../components/RiskFirstTimeFlow.tsx)의 복원 오류 화면에서 재시도하거나 처음 화면으로 돌아갈 수 있다. 4xx에서는 일 목록을 열어 유효한 일로 고친 뒤 미리보기를 다시 받는다. | 「E1·E5 입력 거부는 일을 고쳐 유효한 제안본을 다시 연다」, 「E1 서버 오류에서 처음 화면으로 나간다」, 기존 503 재시도 시험 |
| E2 | [RiskLedgerWorkspace](../../components/RiskLedgerWorkspace.tsx)는 로그아웃·계정 변경 알림을 받으면 이전 사용자의 원장을 내리고 세션을 다시 조회한다. 새 사용자의 원장은 조직·현장을 다시 불러온다. 뒤늦게 도착한 이전 조회 결과는 무시한다. | 「E2 %s를 받으면 열린 답과 이전 범위를 지우고 인증을 다시 확인한다」를 SIGNED_OUT과 SIGNED_IN으로 실행 |
| E3 | [carry.ts](../../lib/risk-v0/first-time/carry.ts)는 조직·현장이 없어 대기할 때만 최초 회원의 `ownerId`를 기록하고 원래 `savedAt`을 유지한다. 다른 사용자가 읽으면 키를 지운다. 비회원이 저장하는 값은 `{ v: 1, savedAt, answers }`다. 답과 소유자의 저장 위치는 이 탭의 sessionStorage다. | 「E3 범위 대기 후 새 문서에서 %s 계정의 소유권을 검사한다」에서 같은 계정의 미리보기 1건, 다른 계정 0건. 기존 범위 대기 시험에서 저장값 전체 비교 |
| E4 | 원장은 이어 열기로 시작했다는 값을 회차 조회 중에도 유지한다. 회차·평가 행·후속 정보 조회를 마친 뒤 화면을 전환한다. 조회 실패 시 완료 화면에서 같은 회차 열기를 재시도한다. | 「E4·E8 음식점판은 회차 조회 실패와 재시도 동안 완료 화면을 유지한다」에서 조회 실패 뒤 재시도, 생성 1건, 미리보기 1건 확인 |
| E5 | 워크스페이스 자료의 일 ID를 `T00001`, 행 키를 `T00001:C1` 등의 형식으로 교체했다. 합성 미리보기와 생성 응답 전에 [서버 입력 파서](../../lib/risk-v0/first-time/create.ts)를 적용한다. 음식점판은 음식점 일 ID로 검사한다. | 「E1·E5 입력 거부는 일을 고쳐 유효한 제안본을 다시 연다」에서 종전 `T1`의 실제 파서 오류와 수정 후 성공 확인. 회원 생성·비회원 초안 시험도 같은 파서를 통과 |
| E6 | 원장은 세션 조회 오류를 표시하고 답을 보존한다. [공통 인증 클라이언트](../../lib/supabase-browser-client.ts)는 직전에 세션이 있었던 경우에 로그아웃 정리를 실행한다. 명시적으로 로그아웃할 때는 서버 응답 전에 키를 지운다. | 「E6 세션 조회 실패와 이전 세션 없는 SIGNED_OUT은 비회원 답을 보존한다」, 기존 「회원 원장이 다른 탭의 SIGNED_OUT을 받으면 대기 중인 키를 지운다」 |
| E7 | 공통 인증 클라이언트는 같은 브라우저 설정의 인스턴스와 정리 구독을 재사용한다. [인증 세션 정리 모듈](../../lib/auth-session-cleanup.ts)의 키와 정리 함수를 [로그인 화면](../../components/AdminLoginPanel.tsx), [현장 화면](../../components/FieldOperationsWorkspace.tsx), 원장이 공유한다. | 「E7 여러 화면이 같은 인증 클라이언트를 요청해도 정리 리스너는 한 번 등록한다」에서 생성 1회·구독 1회 확인 |
| E8 | 비보호 시험에서 로그아웃 500, 지연 중인 요청의 문구, 음식점판 복원, 생성 후 미리보기 건수를 확인한다. 문구는 응답을 보류한 상태에서 읽고 건수는 회차가 열린 뒤 `expect.poll`로 확인한다. | 「E8 로그아웃 500에도 대기 중인 답을 지운다」, 「E8 일 고치기를 기다리는 동안 조회 문구를 보인다」, E4 음식점판 시험, 「만들기와 회차 열기를 마친 뒤에도 미리보기는 한 건이다」 |
| E9 | 복원 시 저장한 후보를 회원 목록에서 찾을 수 없으면 ‘비슷한 위험’을 연다. 선택을 생략하고 저장한 경우에는 회원 후보가 있어도 제안본을 바로 연다. | 「E9 저장한 선택이 없으면 회원 후보가 있어도 제안본으로 이어진다」, 기존 「저장한 위험이 회원 후보에 없으면 비슷한 위험을 다시 고른다」 |
| E12 | 일반 미리보기는 함수형 상태 갱신으로 응답 시점의 선택이 새 목록에 있는지 확인한다. | 「E12 일 편집 후 다시 조회하면 현재 후보에 남은 선택만 유지한다」에서 후보 유지·교체 양쪽 확인 |

## 개인정보 회귀 시험

Vite가 브라우저 시험 번들을 만들 때 보호 로직 한 곳씩을 제거해 각각 독립 실행했다. 정상 구현에서 통과한 시험들이 아래 변경을 검출했다. [변형별 실행 로그](round3-mutations.log)

| 변형 | 검출 결과 |
|---|---|
| E2 인증 알림에서 원장 초기화·재확인 호출 제거 | 로그아웃 및 다른 사용자 로그인 시험 2건 실패 |
| E3 읽을 때 소유자 일치 조건 제거 | 다른 계정 시험 1건 실패, 같은 계정 시험 통과 |
| E6 세션 조회 오류를 세션 없음으로 처리 | 답 보존 시험 1건 실패 |
| E6 직전 세션 확인 없이 SIGNED_OUT에서 키 삭제 | 답 보존 시험 1건 실패 |

## 명령과 증거

```powershell
npm.cmd run -s typecheck
node node_modules/vitest/vitest.mjs run tests/acceptance/first-time-carry.acceptance.test.ts tests/acceptance/first-time-guest-carryover.acceptance.test.ts tests/acceptance/first-time-biz-in-search.acceptance.test.ts tests/first-time-industry-ui.test.ts tests/first-time-guest-ui.test.ts tests/first-time-carryover-workspace.test.ts
npm.cmd run -s audit:frontend-consistency
node node_modules/vitest/vitest.mjs run tests/auth-callback.test.ts tests/frontend-route-coverage.test.ts tests/risk-v0-workflow.test.ts --maxWorkers=1 --testTimeout=30000
```

- 프런트 정적 감사 종료 코드 0. 위반 0건, 경로 누락 0건. 정적 감사와 브라우저 증거 목록 마지막 항목의 `sourceIdentity`는 `c7007f0bba8b70871953b8bcfbca16eeb35e1b1e9cb55d530588d4d15899a431`이다. 전체 경로 브라우저 보고서는 기존 실행 기준이다. [감사 로그](round3-audit.log) · [정적 감사](../frontend-audit-runner-port-v2-2026-07-11/static-audit.json) · [브라우저 증거 목록](../frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json)
- 추가 인증·프런트 경로·원장 흐름 계약 시험 63건 통과, 종료 코드 0. [계약 시험 로그](round3-contracts.log)
- 타입 검사 종료 코드 0, 진단 0건. [tsc 실행 로그](round3-tsc.log)
- 지정 명령 최종 종료 코드 0. 워커 수만 `VITEST_MAX_WORKERS=1`로 설정해 6개 파일 95건 전부 통과했다(108.78초). 이 중 비보호 워크스페이스 시험은 28건이다. 기본 병렬 실행에서는 본문 95건이 통과했으나 보호 시험 1개 파일의 브라우저 종료 훅이 10초를 넘겨 종료 코드 1이었다. [최종 실행 로그](round3-final-tests.log) · [기본 병렬 실행 로그](round3-tests.log)
