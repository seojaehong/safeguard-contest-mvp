# 비회원 답 이어 쓰기 · Builder 4바퀴 단순판

브랜치 `feat/first-time-guest-carryover`, 기준 HEAD `71567a26`. 회원 원장은 처음 열릴 때 탭에 남은 답을 한 번 처리한다. 조직·현장이 있으면 10분 이내의 유효한 답으로 제안본을 열고, 범위가 없으면 키를 지운다.

| 대상 | 덜어낸 처리 | 확인한 동작 |
|---|---|---|
| 인증 클라이언트·로그아웃 | 공통 클라이언트 재사용과 이어 쓰기용 인증 구독을 걷어내고 `lib/auth-session-cleanup.ts`를 삭제했다. | 공통 클라이언트는 `origin/master`와 동일하다. 로그인 화면과 현장 화면의 로그아웃 버튼은 각각 키를 지운다. 저장소 접근은 별도 try로 감쌌다. 로그인 화면에서는 로그아웃 서버가 500을 반환해도 키가 지워졌다. |
| 회원 원장 | 사용자 ID에 따른 재마운트, 계정 변경 감시, 세션 재확인, 범위 대기와 소유자 기록을 제거했다. | 토큰 조회와 최초 인증 확인은 `origin/master`와 같다. 범위 없는 회원의 저장 키가 사라졌고 미리보기 요청은 0건이었다. 비회원 시작 화면 재진입 시에도 키를 지운다. |
| 저장 형식 | 보관 시간을 30분에서 10분으로 줄이고 `ownerId`, 대기 중 다시 쓰기, 읽기 함수의 사용자 인자를 제거했다. | 탭의 sessionStorage에서 한 번 읽고 키를 지운다. 만료·손상·허용되지 않은 업종을 걸러낸다. |
| 제안본 복원 | 복원 오류에서 「일 고치기」를 여는 조건을 HTTP 400이면서 코드가 `BAD_INPUT`인 경우로 좁혔다. | 400 `NO_SCOPE`와 403 `BAD_INPUT`에서는 재시도·처음 화면 이동만 제공한다. 저장한 `customConcept`로 시작해 입력을 고친 뒤에도 회원 후보에 남은 선택을 복원한다. |
| 회차 열기 | 완료 화면 보존용 회차 처리를 이어 쓰기로 시작한 경우에만 적용했다. | 음식점판은 조회 중 「처리 중입니다…」를 표시하고 버튼을 잠근다. 실패 후 완료 화면에서 재시도해도 생성 1건·미리보기 1건이다. 일반 회원은 기존 `chooseCycle`을 거쳐 선택한 화면으로 간다. |
| 비보호 시험 | 인증 알림·소유자·세션 재확인·인증 클라이언트 단일 생성 시험과 강제 세션 오류 도우미를 제거했다. | 두 실제 로그아웃 버튼에서 클릭 전 키 존재와 클릭 후 삭제를 확인했다. 비회원의 로그인 이동, 표시 복원, 자동 생성 방지와 범위 없는 원장의 미리보기 0건도 확인했다. |

## 검증 결과

| 검증 | 결과 |
|---|---|
| TypeScript | 진단 0건, 종료 코드 0. [타입 검사 로그](round4-tsc.log) |
| 지정 Vitest 명령 | 워커 1개, 6개 파일 91건 전부 통과. 156.54초. [시험 로그](round4-tests.log) |
| 인증·프런트 경로·원장 계약 | 3개 파일 63건 통과. [계약 시험 로그](round4-contracts.log) |
| 회귀 검출 | 브라우저 시험 번들에서 범위 없는 키 삭제·두 로그아웃 정리·저장한 후보 초기화·오류 조건·회차 열기 동작을 되돌렸다. 관련 시험 8건이 예상대로 실패했고 503 대조 사례는 통과했다. [변형 시험 로그](round4-mutations.log) |
| 보호 시험 | 지정 수락 시험 3개의 SHA-256이 작업 전후 일치했다. 기존 미커밋 만료값 변경 2개 파일을 보존했다. |
| 프런트 감사 | 위반 0건, 경로 누락 0건. 정적 지문 `3c13aad4dacecd84c0c27c44ac1f4ad61bd8344608a7aa3bdd114d64381da3cb`을 갱신했다. 전체 경로 브라우저 보고서는 이전 실행 기준이며 이번 브라우저 검증은 지정 기능에 한정했다. [감사 로그](round4-audit.log) · [정적 감사](../frontend-audit-runner-port-v2-2026-07-11/static-audit.json) · [브라우저 증거 목록](../frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json) |

## 인증 파일의 master 대비 차이

```text
git diff origin/master --stat -- lib/supabase-browser-client.ts components/AdminLoginPanel.tsx components/FieldOperationsWorkspace.tsx
 components/AdminLoginPanel.tsx          | 2 ++
 components/FieldOperationsWorkspace.tsx | 2 ++
 2 files changed, 4 insertions(+)
```

두 화면에 각각 추가된 줄은 `clearCarry` import와 `try { clearCarry(sessionStorage); }` 호출 및 오류 처리다. 모든 변경은 작업 트리에 두었다.
