# 처음 만들어요 · 업종 검색창에서 사업자번호 조회

## Builder 2바퀴 · 2026-12-08

타입 검사 오류 0건. 지정한 Vitest 3개 파일에서 40건 전부 통과했다. 보호 수락 시험 17건에는 다른 사업장 선택 시 추천이 바뀌는 E6과 비회원 Enter 요청 0건이 포함된다. 비보호 업종 UI 시험에 7건을 추가했다.

작업 브랜치는 `feat/first-time-biz-in-search`이며 실제 시작 HEAD는 `6dc16701`이다. 판정표 기준 `2978796b`와의 차이는 기존 `static-audit.json` 갱신 한 건이었다. 아래 줄 번호는 이번 작업본 기준이다.

| 판정표 행 | 변경 위치 | 동작 |
|---|---|---|
| B1 | `components/RiskFirstTimeFlow.tsx:154` | 선택한 사업장의 공단 업종으로 추천을 한 번 계산한다. 결과가 비면 기존 상태 안내 위치에 “가까운 업종을 찾지 못했어요. 직접 골라 주세요.”를 표시한다. |
| B2 | `components/RiskFirstTimeIndustryPicker.tsx:25`, `:40` | 화면에 표시하는 추천 목록으로 자주 쓰는 업종의 중복을 제외한다. 다른 번호를 입력하면 건물 관리 등 공통 항목이 다시 보인다. |
| B3 | `components/RiskFirstTimeFlow.tsx:135`, `:145`, `:149`, `:155` | 조회 실패 응답과 예외 모두 이전 추천을 비운다. 성공한 목록에서 새 사업장을 고르면 그 사업장의 추천으로 교체한다. |
| B4 | `components/RiskFirstTimeFlow.tsx:142` | API 호출 직전에 이전 사업장 목록을 비운다. 같은 번호를 재조회해도 적용된다. |
| B5 | `components/RiskFirstTimeFlow.tsx:101`, `:137`, `:156`, `:363` | 조회 실패·예외·추천 없음 문구를 조회 안내로 관리한다. 업종 검색어를 바꿀 때 조회 안내만 지워 비회원 일 상한 안내가 유지된다. |
| B6 | `components/RiskFirstTimeIndustryPicker.tsx:55`, `components/RiskFirstTimeFlow.tsx:329` | 비회원 로그인 안내에 `role="status"`를, 사업장 목록에 `aria-label="조회한 사업장"`을 부여했다. |
| B7 | `components/RiskFirstTimeIndustryPicker.tsx:52` | 회원 조회 버튼 바로 아래에 “근로복지공단 공개 정보로 찾아요. 번호는 저장하지 않아요.”를 표시한다. |
| B8 | `components/RiskFirstTimeIndustryPicker.tsx:43` | 회원이 조회 가능한 10자리 번호에서 Enter를 누르면 버튼과 같은 함수를 호출한다. |
| B9 | `components/RiskFirstTimeFlow.tsx:365`, `components/RiskFirstTimeIndustryPicker.tsx:10` | 업종 화면에 전달된 `onExit`가 있을 때만 이전 버튼을 그린다. |
| B10 | `tests/first-time-industry-ui.test.ts:168`, `tests/helpers/first-time-industry-page.ts:15` | 시험 도우미가 HTTP 오류의 서버 문구를 전달하게 했다. 400 응답 뒤 문구 표시, 지난 목록·추천 제거, 창고 검색을 확인한다. |
| B11 | `tests/first-time-industry-ui.test.ts:189` | 음식점판에서 조회 후 사업장 이름·주소·인원대와 공단 인원 안내를 확인하고, 비음식점 사업장 선택 후 음식점 화면과 안내 문구를 확인한다. |
| B13 | `evaluation/first-time-all-industries/long-questions/browser.mjs:106` | 회원 흐름의 ‘건너뛰기’ 클릭 한 줄을 삭제했다. 이 스크립트는 실행하지 않았다. |

### 추가한 시험

모두 `tests/first-time-industry-ui.test.ts`에 있다.

| 행 | 줄 | 시험 이름 |
|---|---:|---|
| B1 | 88 | 공단 업종과 가까운 업종이 없으면 직접 선택을 안내하고 검색하면 안내를 지운다 |
| B2 | 105 | 추천을 표시할 때만 자주 쓰는 업종에서 같은 업종을 뺀다 |
| B3 | 118 | 다른 번호 조회가 실패하면 검색창을 비워도 지난 사업장 추천이 되살아나지 않는다 |
| B5 | 133 | 비회원이 업종 검색어를 바꿔도 일 상한 안내가 남는다 |
| B8 | 149 | 회원 검색창의 Enter는 조회 가능한 번호로만 한 번 요청한다 |
| B10 | 168 | 400 BAD_INPUT이면 번호 확인 문구를 표시하고 업종 검색을 계속할 수 있다 |
| B11 | 189 | 음식점판에서 조회 결과와 인원 안내를 표시하고 비음식점 사업장을 고르면 안내한다 |

### 실행 명령과 결과

| 명령 | 결과 |
|---|---|
| `node node_modules/typescript/bin/tsc --noEmit --incremental false` | 종료 코드 0, 진단 출력 없음 |
| `node node_modules/vitest/vitest.mjs run tests/acceptance/first-time-biz-in-search.acceptance.test.ts tests/first-time-industry-ui.test.ts tests/first-time-guest-ui.test.ts --config $testConfig` | 종료 코드 0. 파일 3개, 시험 40건 전부 통과. 23.60초 |
| `git diff --exit-code HEAD -- tests/acceptance` · `git diff --check` | 각각 종료 코드 0 |

Vitest의 `$testConfig`는 저장소 설정을 그대로 가져와 `envDir: false`만 지정한 임시 파일이다. 환경 파일을 열지 않도록 적용했고 실행 후 삭제했다.

## Builder 1바퀴 기록 · 당시 결과

2026-12-08 · `feat/first-time-biz-in-search` · Builder 작업본

회원은 업종 화면으로 바로 들어간다. 검색창에서 하이픈과 공백을 제외한 반각 숫자가 10자리일 때만 조회 버튼이 나타난다. 버튼을 누르면 입력 원문을 기존 `POST workplace`로 보낸다. 비회원은 같은 입력에서 로그인 안내를 보며 브라우저 시험에서 사업장 조회 요청은 0건이었다.

타입 검사 오류 0건. 관련 Vitest 104건 중 101건 통과, 3건 실패. 세 실패는 모두 새 보호 수락 시험에서 발생했다. 아래에 최초 실패 지점과 별도 브라우저 확인 결과를 기록했다.

## 변경 파일

| 파일·줄 | 변경 내용 |
|---|---|
| `components/RiskFirstTimeFlow.tsx:92`, `:145`, `:317` | 회원 업종판의 첫 단계와 이전 버튼 목적지를 변경했다. 사업장 목록·공단 인원 안내를 두 화면에서 공유하고, 업종판에서 검색어 변경 또는 사업장 선택 시 이전 조회 결과를 비운다. 기존 조회 함수와 실패·인원대 문구를 재사용한다. |
| `components/RiskFirstTimeIndustryPicker.tsx:18` | 업종 검색어를 부모와 공유한다. 형식에 맞는 번호에는 회원 조회 버튼 또는 비회원 로그인 링크를 표시한다. 그 밖의 입력은 기존 검색과 더 보기를 사용한다. |
| `tests/first-time-industry-ui.test.ts:92` | 회원 진입 동작과 조회 입력만 수정했다. 기존 `expect(`가 있는 41줄은 HEAD와 내용·순서가 같다. |
| `AGENTS.md:11` | 회원 업종판의 번호 입력 위치, 비회원 로그인 안내, 이를 확인하는 수락 시험을 규칙표에 추가했다. |
| `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json:3`, `browser-evidence-lag.json:309` | 저장소 규칙에 따라 화면 지문을 재생성하고 전체 경로 브라우저 보고서가 이전 지문을 사용한다는 사유를 기록했다. |

## 고친 기존 시험

아래 줄은 모두 `tests/first-time-industry-ui.test.ts`의 시험 또는 공용 진입 함수 시작점이다.

| 시험·줄 | 바꾼 동작과 이유 |
|---|---|
| 질문과 직접 입력 후보가 없는 경우 · 92 | 회원 첫 화면에서 바로 한식 음식점을 고른다. 선택한 일만 생성하는지 계속 확인한다. |
| 여러 일의 같은 위험 · 112 | 건물 관리 선택 전의 건너뛰기 클릭을 제거했다. 행별 답과 이전 회차 평가 종류를 확인한다. |
| 묶음을 다시 여는 긴 질문 · 142 | 건너뛰기 없이 건물 관리를 고른다. 중복 항목과 보류 항목 수를 확인한다. |
| 390px 제안본 · 183 | 첫 화면에서 한식 음식점을 고른다. 행 복구와 수시 평가 요청을 확인한다. |
| 금융업 공용 진입 · 228 | 회원만 지나던 건너뛰기를 제거했다. 이 함수를 쓰는 답 보류(244), 짧은 질문(263), 뒤로 이동 후 재진입(282), 직접 적은 일(327) 시험이 같은 업종 검색창에서 시작한다. |
| 준비된 일 목록이 없는 두 업종 · 313 | 번호 단계를 생략하던 클릭을 제거했다. 두 업종 모두 직접 입력 화면과 기존 체크 상태를 확인한다. |
| 390px·1366px 조회부터 생성까지 · 354 | 업종 검색창에 번호를 넣고 ‘사업자번호로 찾기’를 누른다. 사업장 선택, 추천 묶음, 검색, 생성 요청, 고치기까지 기존 검증을 수행한다. |

## 검증

| 실행 | 결과 | 로컬 로그 |
|---|---|---|
| `npx.cmd tsc --noEmit -p .` | 종료 코드 0, 진단 출력 0건 | [typecheck.log](./typecheck.log) |
| Vitest 관련 파일 7개 | 104건 중 101건 통과. 새 수락 시험은 17건 중 14건 통과, 기존 업종 UI 시험은 14건 전부 통과 | [vitest.log](./vitest.log) |
| `node scripts/frontend_consistency_audit.mjs` | 경로 누락 0건, 위반 0건 | [static-audit.log](./static-audit.log) |
| Vitest `tests/frontend-route-coverage.test.ts` | 42건 통과 | [route-coverage.log](./route-coverage.log) |
| `node --input-type=module -` · 합성 API와 Chromium으로 별도 확인 | 두 번호 연속 조회 및 결과 교체, 실패 뒤 한식 음식점 선택, 검색 결과 6개→12개 확장과 추가 업종의 제안본 진입을 확인 | [browser-followup.log](./browser-followup.log) |
| `git diff --check`, `git diff --exit-code HEAD -- tests/acceptance` | 둘 다 종료 코드 0 | |

Vitest는 환경 파일을 읽지 않도록 `envDir: false`로 실행했다. 관련 파일 7개를 실행한 명령은 다음과 같다.

```powershell
node --input-type=module -e "import { startVitest } from 'vitest/node'; const ctx = await startVitest('test', process.argv.slice(1), { run: true, maxWorkers: 2, reporters: ['verbose'] }, { envDir: false }); await ctx.close();" tests/acceptance/first-time-biz-in-search.acceptance.test.ts tests/first-time-industry-ui.test.ts tests/first-time-guest-ui.test.ts tests/first-time-industry-search.test.ts tests/risk-v0-first-time-workplace.test.ts tests/acceptance/first-time-proposal.acceptance.test.ts tests/acceptance/first-time-guest.acceptance.test.ts
```

## 보호 수락 시험의 실패 3건과 명세 해석

| 시험 파일의 실패 줄 | 기대값과 관찰 결과 |
|---|---|
| `first-time-biz-in-search.acceptance.test.ts:312` | 건물 관리 추천을 정확히 3개 기대한다. 기존 규칙은 일치하는 업종을 최대 3개까지 표시한다. 명세 7과 종전 결과서에 따라 이 규칙을 유지했다. 연속 조회를 별도로 실행했을 때 건물 관리 1개에서 창고 1개로 교체됐고 두 번 모두 검색창이 비었다. [기존 추천 규칙](../first-time-industry-ui/result.md) |
| `first-time-biz-in-search.acceptance.test.ts:351` | ‘none’ 실패 문구, 자주 쓰는 업종 표시, ‘창고’ 재검색까지 통과한다. 이후 첫 업종인 한식 음식점을 누르고 가짜 작업 목록의 ‘합성 바닥 청소’가 단독으로 보이기를 기다린다. 한식은 기존 고정 일 목록으로 제안본에 바로 진입한다. 별도 확인에서 해당 제안본의 제목과 생성 전 미리보기 요청의 업종 코드 `korean`을 확인했다. |
| `first-time-biz-in-search.acceptance.test.ts:471` | ‘더 보기’로 선택지가 늘어난 뒤, 두 줄로 표시된 버튼의 `innerText`를 그대로 `hasText`에 넘긴 위치에서 클릭 대기가 끝났다. 같은 추가 항목을 목록의 위치로 선택하면 작업 조회와 미리보기 요청이 순서대로 발생하고 제안본이 열린다. 시험 자료의 일 1개는 종전의 바로 제안본 조건에도 해당한다. |

E1~E4와 E7은 보호 시험에서 통과했다. E8은 390px에서 첫 화면, 번호 입력, 긴 주소가 있는 결과 목록, 선택 뒤 추천 묶음까지 통과했다. E5·E6의 동작은 위 별도 브라우저 확인에서도 검증했다. 세 실패의 판정과 보호 파일은 그대로 보존했다.
