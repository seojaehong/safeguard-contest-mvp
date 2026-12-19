# PR #231 로그인 검수 반영

2026-12-19 · `feat/login-redesign` · 기준 커밋 `58d74e2a` · 커밋 없이 작업 트리에 보관

검수 원문은 `D:/Users/iceam/dev/_reviews/261219_pr231_232/astra/result.md`의 PR 2 절이다.

## 반영 위치

| 파일과 줄 | 변경 내용 |
| --- | --- |
| `components/AdminLoginPanel.tsx:94,154` | 인증 요청마다 기존 대기 기록에 방법을 넣는다. 이메일 예비 링크를 다른 탭에서 열 수 있도록 기존 localStorage의 요청별 키를 사용한다. |
| `lib/auth-callback.ts:10–40,71–96` | 최근 사용 값과 대기 기록을 분리한다. 요청 키와 15분 유효기간을 검사하고 한 번만 소비한다. kakao, google, email만 허용한다. 이전 형식의 링크도 처리하되 방법을 추정하지 않는다. |
| `components/AuthCallbackClient.tsx:33–47,59–78` | 취소된 요청도 소비한다. 해시 세션 저장이나 소셜 코드 교환이 성공해 세션을 받으면 해당 요청의 방법을 확정한다. |
| `components/AdminLoginPanel.tsx:122–126,211–228` | 이메일 번호 확인으로 세션을 받은 뒤 email을 기록한다. 소셜 버튼의 ‘연결 중’ 표시는 직전에 성공한 방법과 독립적이다. |
| `app/globals.css:9924–9944,10175–10179` | 구글 버튼은 두 테마에서 --ink-3, --paper, --ink를 사용한다. SVG의 브랜드 색은 유지했다. |
| `tests/helpers/login-page.ts:5–9`, `tests/login-panel-browser.test.ts:82–180` | 실제 로그인·콜백 화면을 Chromium에서 열어 합성 응답으로 확인한다. 인증 전후의 저장값, 다시 연 화면의 배지, 이메일 예비 링크, 취소와 교환 실패, 발송·검증 실패 및 이메일 변경을 검사한다. |
| `tests/auth-callback.test.ts:92–111,175–186` | 이전 형식, 잘못된 방법, 만료, 재사용, 동시 요청의 순서와 방법을 검사한다. |
| `tests/frontend-route-coverage.test.ts:18–22` | Windows에서 전체 lag 목록을 명령줄로 넘기면 ENAMETOOLONG이 발생했다. 동일한 검사 코드를 표준 입력으로 보내며 목록과 판정 조건은 유지했다. |
| `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json:5`, `evaluation/frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json:591–594` | 정적 지문을 54456576으로 시작하는 값으로 갱신하고 기존 브라우저 보고서와의 차이를 기록했다. 전체 브라우저 매트릭스는 재생성하지 않았다. |

## 검증

운영 계정으로 로그인하지 않았다. 검증 로그는 이 문서와 같은 폴더에 있다.

| 항목 | 결과 | 로그 |
| --- | --- | --- |
| TypeScript | `npm.cmd run typecheck` 종료 코드 0 | `typecheck.log` |
| 정적 화면 감사 | 페이지 42개, 컴포넌트 52개, 위반 0건, 경로 누락 0건 | `audit.log` |
| 로그인·콜백·화면·디자인 8개 파일 | 105건 중 104건 통과. 글꼴 규칙 1건은 시간 초과 후 같은 제한으로 단독 재실행해 통과 | `targeted.log`, `design-recheck.log` |
| 화면 경로와 지문 | 42건 중 37건 통과. 시간 초과 5건을 재실행해 모두 통과. 전체 지문과 lag 허용 여부 대조 포함 | `routes.log`, `routes-recheck.log` |

관련 9개 파일의 서로 다른 시험 147건은 재실행을 포함해 모두 통과했다. 기본 시간 제한을 넘긴 시험을 확인하기 위해 8개 파일 실행에는 `--testTimeout=60000`, 경로 5건의 재실행에는 `--testTimeout=30000`을 사용했다. 저장소의 제한 시간은 변경하지 않았다.
