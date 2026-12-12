# SafeClaw 회원 평가표 마지막 단계 검증

기준 커밋 `607c9ec8`의 보호된 수락 시험 66건 중 구현 후 65건이 통과했다. 기존 판정표의 RED 34건 가운데 33건이 GREEN으로 바뀌었다. D16에서 검토안과 확정본의 실제 슬라이드 참석 정보만 남았다.

## 보호된 수락 시험

| 명세 | 기준 GREEN / RED | 구현 GREEN / RED |
|---|---:|---:|
| D1~D4 주 버튼, 남은 행, 용어, 자료 노출 | 0 / 6 | 6 / 0 |
| D5 상태와 진행 표시 | 0 / 8 | 8 / 0 |
| D6 확정 입력과 정책 | 0 / 4 | 4 / 0 |
| D7 기존 내려받기·기록·원본 안내 | 13 / 0 | 13 / 0 |
| D8~D9 화면 크기와 보호 경로 | 3 / 1 | 4 / 0 |
| D13 전파본 → 결과 공유 | 1 / 2 | 3 / 0 |
| D14 교안 → 교육 | 5 / 5 | 10 / 0 |
| D15 카드 → 작업 전 점검 기록 | 0 / 5 | 5 / 0 |
| D16 참석 역할·인원 재사용과 실제 슬라이드 | 0 / 1 | 0 / 1 |
| D17 발행·실제 파일·거절 사유 | 10 / 2 | 12 / 0 |

D16에서 한 번 입력한 역할과 인원이 참여 요청·저장 행에 보존됐고, 재전송 뒤에도 참여 기록은 한 건이었다. 로컬 엔진 `ca1c0791`으로 생성한 검토안과 확정본은 같은 슬라이드에 ‘합성 운전원’과 ‘7명’을 담지 못했다. D-1 병합 후 재검증할 단언은 두 개다. D17의 실제 내려받기 다섯 종류는 모두 통과했다. [수락 실행 결과](build-d-acceptance.json)

## 저장 동작

- 전파본·교안을 받은 뒤 실제 실시일과 대상을 확인해 기록한다. 같은 회차·자료·한국 날짜·대상의 재전송은 데이터베이스의 기존 기본키로 중복을 막고 최초 기록을 반환한다. 날짜나 대상이 다르면 별도 기록을 만든다.
- 교육일·종류·교육자 역할·대상·인원·교안을 검증한다. 다른 회차, 다른 종류, 존재하지 않는 교안은 거절한다. TBM·교육 기록만으로 결과 공유 누락 경고를 해제하지 않는다.
- 현재 탭에서 받은 TBM 카드는 실제 발행 응답의 작업일과 수록 행을 일지에 넘긴다. 카드 발행 당시의 작업명과 위험 문구를 보관하며, 이후 평가표에서 바뀐 행은 다시 발행할 때까지 선택할 수 없다. 이 탭의 자료 수령 내역은 계정·조직·사업장·회차별로 복원된다. 이전 세션의 카드에는 서버에 저장된 수록 행 목록이 없어 원본 카드를 직접 대조하도록 안내한다.
- 서버 변경은 원장 서비스·저장 어댑터·기록 입력 검증·품질점검 4개 모듈이다. DB 스키마, 회의 스냅숏 빌더, 엑셀·PPT 생성기는 변경하지 않았다.

## 화면·정적 검사

390×844에서 문서 폭은 390px, 1280×844에서 1280px였다. 휴대폰 첫 화면에서 엑셀과 진행 표시가 모두 보이고 첫 장 미리보기는 접혀 있다. TypeScript와 정적 화면 감사의 위반 수는 모두 0이다. [390px](build-d-390.png) · [1280px](build-d-1280.png) · [타입 검사 로그](build-d-tsc.log) · [화면 측정 로그](build-d-screens.log) · [모든 기록을 펼친 화면 측정](build-d-open-layout.log)

## 전체 시험과 회귀 대조

| 실행 | 결과 |
|---|---|
| 전체 Vitest 첫 실행 | 5,642건 중 통과 5,480, 실패 14, 건너뜀 138, 할 일 10 |
| 전체 Vitest 재실행 | 448개 파일, 5,644건 중 통과 5,572, 실패 26, 건너뜀 36, 할 일 10. 43분 45초 |
| 보호 시험만 다시 실행 | 66건 중 통과 65, 실패 1. D16의 검토안·확정본 참석 표기 |
| 기준 커밋 대조 | D16을 제외한 실패 파일 20개를 같은 조건으로 실행. 398건 중 통과 383, 실패 14, 건너뜀 1 |

전체 재실행의 실패 26건을 건별로 대조했다. 14건은 기준 커밋에서도 같은 단언이 실패했다. 이 중 KOSHA 오프라인 검사는 실행 시간 경계에 있어 같은 경로에서 두 커밋을 따로 실행했고, 둘 다 60초 안에 기록 파일을 만들지 못했다. 나머지 11건은 현재 코드에서 단독 실행해 통과했다. D16 외에 새로 생긴 실패는 발견되지 않았다. 전체 일괄 실행 결과에는 위 실패가 남아 있다.

브라우저 시험 파일 9개의 임시 디렉터리 정리 오류(Windows 권한 오류·EPERM)도 기준 커밋에서 재현했다. 전체 실행 도중 준비 시간 초과로 건너뛴 모듈 화면 시험 4건은 현재 코드에서 따로 모두 통과했다. 환경 파일을 여는 시험에는 파일 접근 차단을 유지했고 외부 연결도 차단했다. 시험은 로컬 합성 자료로 실행했다.

[실패별 대조 결과](build-d-regression.json) · [Vitest 실행별 집계 로그](build-d-gates.log). 상세 원본은 작업트리의 `evaluation/build-d-retry.log`, `evaluation/build-d-baseline.log`, `evaluation/build-d-acceptance.log`에 있다.

## 전달

원래 작업트리의 Git 인덱스는 외부 경로에 있고 쓰기 권한이 없어 별도 인덱스에서 커밋을 만들었다. 번들은 `607c9ec8`을 전제로 한다. 제품 커밋은 `6b27419a`(서버), `80bcd1cc`(화면), `81aef716`(문구·세션 복원 시험), `f35e18f6`(TBM 발행 문구 보존)이다. 기존 PR B 시험에서 새 버튼 이름을 반영했고 파일 바이트·재다운로드·만료 단언을 보존했다. 교육 시험의 임의 자료 ID도 로컬에서 실제로 발행한 교안 ID로 교체했다. [Git 번들](build-d.bundle)

## 변경 파일

| 범위 | 경로 |
|---|---|
| 마지막 단계·서식 | `components/RiskLedgerWorkspace.tsx`, `components/RiskLedgerWorkspace.module.css` |
| 실시 기록·수령 내역 | `components/risk-finish/SharingForm.tsx`, `components/risk-finish/useMaterialReceipts.ts` |
| 작업 전 점검·설문 | `components/RiskTbmJournal.tsx`, `components/RiskAfterDownload.tsx` |
| 서버 | `lib/risk-v0/ledger-service.ts`, `lib/risk-v0/ledger-store.ts`, `lib/risk-v0/legal-records.ts`, `lib/risk-v0/quality.ts` |
| 시험 | `tests/acceptance/launch-ux-b-download.acceptance.test.ts`, `tests/helpers/risk-ledger-fakes.ts`, `tests/risk-finish-session.test.ts`, `tests/risk-v0-ledger-lifecycle.test.ts`, `tests/risk-v0-tbm-export.test.ts` |
| 화면 지문 | `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json`, `evaluation/frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json` |
