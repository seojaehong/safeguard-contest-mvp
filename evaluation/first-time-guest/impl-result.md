# 처음 만들어요 비회원 미리보기 구현 결과

2026-12-07 · `feat/first-time-guest-preview` · 작업 시작 HEAD `54ae9755`, 로컬 `origin/master` `b255e0b5`. 변경은 작업 폴더에 있다.

비로그인 상태에서 음식및숙박업을 검색하고 ‘식재료 입고/검수’, ‘재료분리/전처리’를 선택했다. 위험 질문에 답하고 남은 질문을 보류하자 실제 비회원 API가 6행을 반환했다. 초안에는 일·위험·대책·현장 확인, 저장·엑셀 이용 안내, 다시 답해야 한다는 안내와 로그인 링크가 표시됐다.

## 검증 결과

| 확인 항목 | 결과 | 근거 |
|---|---|---|
| 구현 전 수락 시험 | 비회원 모듈을 찾지 못해 수집 단계에서 실패 | [guest-red.log](guest-red.log) |
| 구현 후 수락 시험 | 35개 중 33개 통과, 로그인판 비교 전제에서 2개 실패 | [guest-green.log](guest-green.log) |
| 지정한 관련 시험 전체 | 157개 통과, 수락 시험 2개 실패, 1개 건너뜀 | [first-time-related.log](first-time-related.log) |
| 비회원 화면·HTTP 검증 및 견본·사용량 회귀 시험 | 19개 통과. 플래그 켜짐·꺼짐, 표 머리글, 로그인 링크, 요청 경로, 본문 제한과 오류 응답을 검증 | [guest-ui-route.log](guest-ui-route.log) |
| TypeScript 전체 검사 | 보호된 수락 시험의 판독기 두 곳에서 TS2322 | [typecheck.log](typecheck.log) |
| 프런트 감사 | 정적 감사 위반 0개. 현재 소스 지문으로 지정한 경로 대조 시험 통과 | [frontend-audit.log](frontend-audit.log) · [route-coverage.log](route-coverage.log) |
| 로그인판 초안 재현 | 음식점 3개 업종·18회차, 서비스 57개·342회차, 전체 282개·1,692회차. 각 보고서의 표 전체가 기준본과 순서와 문자열까지 일치 | [repro.log](repro.log) · [음식점](repro/repro-restaurant.md) · [서비스](repro/repro-service.md) · [전체](repro/repro-all.md) |
| 비로그인 390px | 네 단계 모두 문서 너비 390px. 최종 실행에서 비회원 jobs·preview·draft가 각각 HTTP 200 | [최종 실행 로그](capture-final.log) · [업종](guest-01-390.png) · [일](guest-02-390.png) · [질문](guest-03-390.png) · [초안](guest-04-390.png) |

## 수락 시험과 로그인판 계약의 충돌

1. **전부 ‘없음’인 경우**. 수락 시험 182행은 로그인판 회차 생성에 무조건 HTTP 201을 요구한다. 기준 브랜치의 `createFirstTimeCycle`은 행이 0개면 HTTP 400 `NO_ROWS`로 응답한다. 기존 [회차 생성 시험](../../tests/risk-v0-first-time-create.test.ts) 129–136행은 이 상태 코드와 빈 회차가 저장되지 않았음을 확인한다. 비회원은 저장할 회차가 없어 0행 초안과 빈 표 안내를 제공한다. 로그인판의 400을 유지했다.
2. **KRAS 일 ID**. 수락 시험은 판독기가 반환한 합성 ID `mix`를 선택하고 165행에서 로그인판의 HTTP 200을 요구한다. [입력 파서](../../lib/risk-v0/first-time/create.ts) 26행은 KRAS 일 ID에 `T`와 다섯 자리 숫자 또는 `unlisted`를 허용한다. 기준 브랜치에도 같은 규칙이 있다. 명세의 ‘로그인판과 같은 일 ID’를 따랐다. 실제 KRAS 91002의 공정 ID로 미리보기와 초안까지 확인했다.
3. **타입 검사**. 보호된 수락 시험 49행은 `ref2: null`을 제공한다. [판독기 계약](../../lib/risk-v0/hazard-suggest.ts) 58행은 문자열을 요구하며 [기존 스키마](../../supabase/migrations/021_safeclaw_hazard_library.sql) 63행도 `text not null default ''`를 사용한다. 수락 시험 56행의 라이브러리 행은 필수인 `origin`, 작업·기인물·재해형태 코드와 표시값 등을 생략한다. 해당 시험과 기존 판독기 타입을 유지했다.

## 변경한 파일과 판단

| 파일 | 변경 |
|---|---|
| `lib/risk-v0/first-time/assessment.ts`, `lib/risk-v0/ledger-service.ts` | 공통 업종·일 조회, 초안 계산, 순수 미리보기 행 변환과 직접 입력 후보 선택을 분리했다. 로그인 서비스가 범위 확인 후 같은 함수를 사용한다. 로그인판의 회차 생성·오류 계약을 보존했다. |
| `lib/risk-v0/first-time/guest.ts` | 세 가지 공개 동작과 클라이언트별 요청 제한, 입력 검사, 공개 응답 필드를 구현했다. |
| `lib/risk-v0/ledger-error.ts`, `lib/risk-v0/first-time/create.ts`, `lib/risk-v0/first-time/custom-job.ts` | 원장 서비스 전체를 불러오지 않고 동일한 오류 타입으로 기존 답 검증을 재사용한다. |
| `lib/risk-v0/ledger-enabled.ts`, `lib/risk-v0/ledger-api.ts`, `app/api/risk-v0/first-time-guest/[action]/route.ts` | 플래그를 공유한다. 공개 경로는 본문 스트림을 32KiB에서 제한한 뒤 JSON을 해석하고 기존 Supabase 참조표 판독기를 사용한다. |
| `app/tools/risk-ledger/page.tsx`, `components/RiskLedgerWorkspace.tsx`, `components/RiskSampleTrial.tsx` | 페이지 플래그로 비회원 진입을 연다. 이 진입이 열려 있는 첫 화면에서는 견본 체험의 자동 방문 기록을 생략한다. |
| `components/RiskFirstTimeFlow.tsx`, `components/RiskFirstTimeFlow.module.css` | 사업자번호를 건너뛰고 업종부터 시작한다. 표는 긴 문장을 줄바꿈하고 로그인 안내를 표 위에 둔다. |
| `tests/first-time-guest-ui.test.ts`, `tests/helpers/first-time-guest-page.ts`, `tests/first-time-guest-route.test.ts` | 비로그인 브라우저와 HTTP 요청 시험을 추가했다. |
| `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json`, 같은 폴더의 `browser-evidence-lag.json` | 정적 감사를 다시 생성하고 2026-12-07 지문 한 건을 추가했다. |

## 확인 범위와 남은 위험

- 화면 캡처는 세 플래그를 켠 로컬 Next.js 개발 서버에서 수행했다. Supabase 환경 변수의 존재와 연결 대상의 로컬 여부만 확인했다. 외부 네트워크 금지에 따라 실제 판독기에 제공된 KRAS 스냅샷을 읽는 루프백 조회 서버를 연결했다. 외부 글꼴 요청도 차단해 로컬 대체 글꼴로 확인했다. 운영 Supabase 연결과 전체 경로 브라우저 매트릭스는 이번 검증 범위 밖이다.
- 기본 제한기는 서버 인스턴스별로 IP 해시당 10분에 60회를 허용한다. 여러 인스턴스가 한도를 공유하지 않으며 배포 프록시가 첫 번째 전달 IP를 신뢰할 수 있게 설정해야 한다.
- 전체 수락 시험과 전체 타입 검사는 위 충돌이 남아 있다. `tests/acceptance/**`와 `industry-fit.json`은 변경하지 않았다.

## 2바퀴

비회원 기능을 켜도 첫 화면에서 견본의 기존 `landing_view`가 한 번 발생한다. `RiskSampleTrial`과 `RiskLedgerWorkspace`에서 `trackLanding`을 제거했다. UI 시험의 요청 목록도 바로잡아 첫 화면의 사용량 요청 한 번과 이후 미리보기·초안 요청을 확인했다.

공개 경로는 `x-real-ip`, `x-vercel-forwarded-for`의 첫 값, `x-forwarded-for`의 첫 값, `unknown` 순으로 주소를 고른 뒤 기존 방식으로 해시한다. 경로 시험 한 건에서 헤더를 단계별로 생략한 네 요청의 접속 키를 확인했다.

| 검증 | 결과 |
|---|---|
| [지정 Vitest 시험](round2-vitest.log) | 18개 파일 통과. 시험 160개 통과, 1개 건너뜀, 실패 0개 |
| [TypeScript 전체 검사](round2-tsc.log) | 오류 0개, 종료 코드 0 |
| [프런트 정적 감사](round2-frontend-audit.log) | 위반 0건, 경로 누락 0건 |
| [reconciles the complete](round2-route-coverage.log) | 지정 시험 1개 통과 |

[정적 감사](../frontend-audit-runner-port-v2-2026-07-11/static-audit.json)를 재생성하고 [브라우저 감사 이력](../frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json)의 마지막 항목을 갱신했다. 현재 지문 `1ff17aa8cf896d9a106ff2e983db80c3325a0cba665e64a626e59af673c9fde8`과 일치하는 항목은 한 건이다. 전체 경로 브라우저 보고서는 기존 실행 기준이다.
