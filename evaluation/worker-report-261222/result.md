# 근로자 위험 알리기 첫 조각 검증

`feat/worker-report-slice1-261222`의 `9df08abd`에서 이어서 작업했다. 수락 시험은 `d460b0e2`와 동일하다. 모든 실험은 로컬과 합성 입력으로 진행했다. DB 적용, 배포, push는 하지 않았다.

## 화면 두 건

- 관리자는 단독 82.148초에 통과했다. 마지막 클릭은 14시 12분 23.525초 UTC에 끝났다. Playwright의 브라우저 종료가 그 직후부터 14시 13분 18.109초까지 54.583초를 썼다. `admin.log`와 `mobile-repeat.log`에서 링크 발급, 받은 위험, 채택과 별도 이행 결과 등록을 확인했다.
- 작업자는 90초에 첫 응답 대기가 끊겼다. 컴파일에만 97.1초가 걸린 실행도 있었다. 기본 임시 경로가 C 드라이브이면 D 드라이브의 Next 모듈을 찾지 못하는 이전 기록도 있어 브라우저 실험은 D 드라이브 임시 경로를 썼다. 외부 글꼴 재시도를 분리하기 위해 Next의 테스트용 글꼴 응답으로 로컬 글꼴을 사용했다. 실제 외부 글꼴은 미검증이다.
- 첫 응답을 끝까지 추적하니 컴파일 이후에도 문제가 있었다. Next의 동적 경로 처리 프로세스가 `process.execArgv`로 부모의 `node -e` 코드를 물려받아 같은 포트에 다시 서버를 열었다. 같은 요청에서 포트 충돌과 작업 프로세스 실패가 이어졌고 HTTP 500이 반환됐다.
- `tests/helpers/isolated-next-browser-harness.ts`에서 개발 서버 진입점을 격리 폴더의 `isolated-next-server.cjs`로 바꿨다. 테스트별 서버, 준비 조건, 시간 제한과 종료 절차는 유지했다. 제보 화면의 입력·요청 처리는 변경하지 않았다.

### 같은 진단 절차로 측정한 서버 로그

`cold-warm.log`와 `fixed.log`의 발췌다. 원본 로그와 `worker-diagnostic.png`는 이 보고서와 같은 로컬 폴더에 있다. 경로에서 합성 식별값은 생략했다.

```text
before
Compiled /participate/[token] in 84.6s (1552 modules)
Error: listen EADDRINUSE: address already in use 127.0.0.1:33122
Jest worker encountered 2 child process exceptions, exceeding retry limit
GET /participate/fixture-test 500 in 185691ms

after
Compiled /participate/[token] in 127.9s (1552 modules)
GET /participate/fixture-test 200 in 166153ms
GET /participate/fixture-test 200 in 4703ms
GET /participate/fixture-test 200 in 3531ms
GET /participate/fixture-test 200 in 3805ms
PASS submission, receipt, reload, confirmation 33201 ms
```

수정 후 첫 응답 헤더까지 166.072초, 같은 경로의 두 번째 헤더까지 4.090초였다. 컴파일이 끝난 서버에서 Chromium으로 안내·실명·작업·설명 입력, 1회 제출, 같은 기기 새로고침, 제보자 이름 미표시, 조치 확인 요청과 확인 완료 표시를 검증했다. 빈 양식, 입력 뒤, 조치 결과 화면의 문서 폭은 모두 390px였다. 별도 진단은 API를 합성 응답으로 대체하고 화면 대기를 30초로 두었다. 원본 수락 시험의 통과 건수에는 더하지 않았다.

## 검증 범위

- `node scripts/affected_tests.mjs origin/master`의 최초 선택과 변경 후 선택은 Vitest 161개 파일과 연차 1개 파일로 같다. 선택 목록은 `selection-final.log`에 있다. Vitest는 `--maxWorkers=3`으로 나누어 실행했다.
- `npm.cmd run -s audit:frontend-consistency` 통과. 페이지 43개, 컴포넌트 53개, 누락·위반 0건이다. 지문은 `6395418b…` 그대로라 기존 브라우저 증빙 차이 기록을 유지했다. 전체 브라우저 매트릭스는 재생성하지 않았다.
- `npm.cmd run -s leave:test` 통과. 선택된 `leave-pr21` 43건이 포함됐다. 기존 일반 참여 API의 실명·명부 거절(`NAMES_NOT_ACCEPTED`)을 포함한 `risk-v0-ledger-lifecycle` 34건도 통과했다.
- `git diff --exit-code d460b0e2 -- tests/acceptance`로 보호 경로의 변경이 없음을 확인했다.

- 공용 서버 변경 뒤 `npm.cmd run -s typecheck`를 다시 실행했고 오류 없이 끝났다. `tsc-exit.log`와 `checks-resume.log`에 종료 코드를 기록했다.
- 신규 API 수락 22건과 처리방침·설계 문서 3건이 통과했다. 관리자 단독 통과까지 26건을 확인했다. 작업자 원본 시험은 첫 HTTP 응답 90초 제한에 걸렸다. 단독 진단과 원본 시험은 구분해 집계한다.
- 최초 일반 시험 132개 파일은 1,604건 통과, 62건 실패, 10건 건너뜀이다. 재검사와 브라우저 묶음을 포함한 집계는 로컬 `counts-resume.log`에서 파일별 최종 실행으로 구분한다. 전체 통과 판정은 보류한다.

## 남은 위험과 다음 조각

- 이전 실행이 남긴 미추적 `supabase/migrations/029_worker_hazard_reports.sql`은 이전 구현 번들의 해당 파일과 일치해 포함했다. 실제 DB에서 소유자별 접근, 동시 채택, 중간 저장 실패 후 재시도, 링크 폐기와 확인의 경합은 검증되지 않았다. 원격 문서 도구가 받는 참여 기록의 실명 처리 범위도 운영 전 확인해야 한다.
- 현재는 실명 필수다. 다음에는 이름 숨김을 선택한 제보를 참여 증빙과 구분하고, 평가표 반영 건은 회차 규칙에 따라, 미반영 건과 사진은 1년 뒤 삭제하도록 구현한다. 사진은 별도 비공개 저장과 관리자 요청 시 분석으로 나누고, 처리방침의 보유기간 표시와 위탁 항목도 함께 갱신한다.
