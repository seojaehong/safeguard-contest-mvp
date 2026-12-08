# 비회원 답을 로그인 뒤 이어 쓰기

브랜치 `feat/first-time-guest-carryover`. 비회원 초안에서 「로그인하고 이어서 저장」을 누르면 현재 답을 탭에 저장한다. 회원 원장은 조직과 현장이 정해진 뒤 이 답을 한 번 읽고, 해당 화면에서 고를 수 있는 업종이면 회원 제안본을 연다. 회차는 사용자가 「평가표 만들기」를 눌렀을 때 생성한다.

## 변경 파일과 줄

| 파일 | 변경 위치와 내용 |
|---|---|
| [carry.ts](../../lib/risk-v0/first-time/carry.ts) | 3–60행. 공개 키·유효기간·답 타입, 허용 필드만 저장, 직접 적은 일 30자 제한, 형식·시간·업종 검사와 한 번 읽기 |
| [RiskFirstTimeFlow.tsx](../../components/RiskFirstTimeFlow.tsx) | 76–109행 복원 초기값, 172–249행 일 목록과 회원 미리보기, 406·448–453행 일 편집과 제안본 안내, 564–573행 비회원 저장 버튼 |
| [RiskLedgerWorkspace.tsx](../../components/RiskLedgerWorkspace.tsx) | 24–25·243–245·337–348·860–862행. 범위가 없으면 키 존재만 확인하고, 범위가 생기면 업종을 검사해 복원 |
| [first-time-industry-page.ts](../../tests/helpers/first-time-industry-page.ts) | 7·29–33행. 회원 시험 화면의 `#resume` 진입 |
| [first-time-guest-ui.test.ts](../../tests/first-time-guest-ui.test.ts) | 82–83행. 변경된 안내와 버튼의 접근 가능한 이름 검사 |
| [AGENTS.md](../../AGENTS.md) | 11행. 비회원 답 보관 규칙과 보호 시험 연결 |
| [static-audit.json](../frontend-audit-runner-port-v2-2026-07-11/static-audit.json) · [browser-evidence-lag.json](../frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json) | 정적 감사 3–5행과 브라우저 증거 목록 314–319행. 새 화면 지문과 전체 브라우저 보고서의 기준 시점 기록 |

## 검증

| 지정 시험 | 통과 | 실패 |
|---|---:|---:|
| first-time-carry.acceptance | 16 | 0 |
| first-time-guest-carryover.acceptance | 7 | 2 |
| first-time-biz-in-search.acceptance | 17 | 0 |
| first-time-industry-ui | 23 | 0 |
| first-time-guest-ui | 2 | 0 |
| 합계 | 65 | 2 |

타입 검사 종료 코드 0. 프런트 정적 감사 위반 0건. [타입 검사 로그](typecheck.log) · [감사 로그](audit.log)

지정 명령의 첫 병렬 실행은 63건 통과, 4건 실패였고 브라우저 종료 훅에서도 시간 초과가 발생했다. 단일 워커에서는 위 표의 두 사례만 반복해서 실패했다. [첫 실행](tests.log) · [순차 실행](tests-serial.log) · [상세 검증](verification.log)

추가한 프런트 경로 검사에서 한 항목이 기본 5초 제한을 넘겼다. 항목 제한을 30초로 둔 독립 재실행에서 42건 모두 통과했고, 정적 감사와 브라우저 증거 목록의 마지막 화면 지문도 일치했다. [프런트 경로 검사 로그](frontend-route.log)

### 보호된 수락 시험 2건이 멈춘 지점

두 사례는 비회원 화면을 준비하면서 네 번째 묶음 D의 초기 표시를 검사한다. D는 표시가 없는 접힌 묶음이다. 공통 도우미가 D를 펼치기 전에 내부 버튼이 보이기를 기다려 5초 후 종료되므로 두 사례 모두 로그인 버튼을 누르는 지점에 도달하지 않는다. 기존 제안본 명세는 처음 세 묶음만 펼치도록 정하고 있다. 수락 시험에서는 D의 제목 버튼을 눌러 펼친 뒤 초기 표시를 검사할 수 있다. [공통 검사 232행](../../tests/acceptance/first-time-guest-carryover.acceptance.test.ts#L232) · [제안본 구현 72행](../../components/RiskFirstTimeProposal.tsx#L72) · [기존 명세 60행](../first-time-proposal/spec.md#L60)

### 실제 원장 컴포넌트의 로그인 전후 확인

Chromium의 같은 탭에서 합성 인증·API 응답으로 비회원 초안부터 회원 회차 생성까지 확인했다. D를 직접 펼쳐 표시한 뒤 일을 편집했다. 비회원 제안본에서 빠진 C는 저장값에서 제외됐고, 로그인 버튼은 본문 없는 로그인 문서 이동만 일으켰다. 조직이 비어 있을 때는 탭의 원래 값이 유지됐고 회원 미리보기 요청은 0건이었다.

현장이 있는 상태로 다시 진입하니 회원 미리보기 1건, 자동 생성 0건이었다. A의 「빼기」와 B의 「있어요」, 일 선택을 확인했다. 생성 버튼을 눌렀을 때 보낸 답에는 A와 B의 표시만 있었고 회원 목록에서 빠진 D는 제외됐다. 새로 고침과 음식점 전용 화면에서의 미허용 업종 폐기도 확인했다. [원장 브라우저 검증 로그](workspace-smoke.log)

## 명세 해석

“30분 안”은 저장 뒤 정확히 30분이 되면 만료되는 것으로 적용했다. 미래 시각도 무효로 처리한다. 직접 적은 일은 기존 입력 검사와 같이 유니코드 코드 포인트로 30자까지 보관한다. 로그인 이동 전 답을 서버에 보내지 않는 조건은 로그인 문서 자체의 GET 요청을 허용하는 것으로 확인했다.

공유 작업 큐는 이 세션에서 Notion OAuth 커넥터를 사용할 수 없어 미기록 상태다.
