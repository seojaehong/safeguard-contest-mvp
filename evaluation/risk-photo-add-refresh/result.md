# 사진 후보를 저장하면 평가표와 조치 대상에 새 행이 표시된다

2026-12-06 · `fix/risk-photo-add-refresh` · 수정 전 기준 `27bdbb63` · 로컬 오프라인 검증

## 원인과 근거

수정 전에는 사진 후보의 저장이 성공해도 화면의 행 목록을 갱신하지 않았다. 저장 후 평가 행과 척도를 다시 조회해 **두 응답이 모두 성공해야** 새 행이 표시됐다. 합성 회차에서 평가 행 조회는 새 행을 포함한 17개를 반환하도록 하고 척도 조회만 실패시키자, 버튼은 ‘평가표에 넣었어요’로 바뀌었지만 제목과 대상 목록은 16에 머물렀다. 운영에서 어느 요청이 지연되거나 실패했는지는 당시 요청 기록 없이 특정할 수 없다.

| 확인 사항 | 수정 전 코드 근거 · 기준 `27bdbb63` |
|---|---|
| 저장과 화면 갱신 | `lib/risk-v0/ledger-service.ts:1143`은 저장한 ID만 반환했다. `components/RiskLedgerWorkspace.tsx:1207–1218`은 응답을 버리고, 재조회가 실패해도 최초 저장의 성공값을 사진 패널에 반환했다. |
| 재조회 의존성 | 같은 컴포넌트의 337–346행에서 평가 행·척도를 `Promise.all`로 기다린 뒤 `setAssessments`를 호출했다. 305–315행의 `run`은 매번 작업을 실행하며 예외를 오류 메시지로 바꾼다. |
| 두 표시의 데이터 | 같은 컴포넌트의 1068행은 `assessments.length`를, 1228–1231행은 같은 배열의 ID·순번·위험요인을 표시한다. |
| 다른 입력 경로 | `components/RiskHazardSuggestPanel.tsx:27–31`은 낱말 추천 조회 결과를 표시한다. 실제 행 수정 경로인 `components/RiskLedgerWorkspace.tsx:365–370`은 PATCH 응답의 행을 목록에 먼저 반영한 뒤 품질·조치 기록을 조회한다. |

## 수정

행 추가 API가 기존 `assessmentId`와 함께 저장소가 반환한 행을 내려준다. 추가와 목록 조회가 같은 변환 함수를 써서 서버가 정한 척도와 필드가 일치한다. 사진 저장이 성공하면 그 행을 화면 목록에 추가하고 행 수와 내려받기 상태를 갱신한다. 이어서 품질·조치 기록을 다시 읽는다. [행 응답 변환](../../lib/risk-v0/ledger-service.ts#L167) · [저장 응답](../../lib/risk-v0/ledger-service.ts#L1146) · [화면 반영](../../components/RiskLedgerWorkspace.tsx#L1208)

## RED → GREEN

| 검증 | 결과 | 로그 |
|---|---|---|
| RED · 수정 전 Chromium 및 서비스 | 척도 조회가 정상일 때는 통과했다. 척도 조회 실패 조건에서는 제목이 ‘평가표(16행)’, 마지막 선택지가 ‘16번 · 기존 행’이었고 새 ID가 없었다. 서비스 시험도 저장 응답에서 행 누락을 확인했다. | [red.log](red.log) |
| GREEN · 관련 Vitest | 21개 파일, 235개 통과. Chromium 두 조건 모두 회차를 다시 열지 않고 ‘평가표(17행)’과 ‘17번 · 추락 · 발판 가장자리가 열려 있습니다.’를 확인하고 저장한 ID를 선택했다. 기존 외부 오피스 엔진·실서식 조건부 시험 2개는 건너뛰었다. | [green.log](green.log) |
| 타입 검사 | `npm.cmd run typecheck` 종료 코드 0 | [typecheck.log](typecheck.log) |
| 화면 정적 감사 | 위반 0건. 전체 화면 브라우저 매트릭스의 검증 시점은 기존 기록으로 표시했다. | [static-audit.log](static-audit.log) |

브라우저 회귀 시험은 PowerShell에서 아래 두 줄로 재실행할 수 있다. 설치된 Chromium과 합성 응답을 사용해 사진 선택부터 조치 대상 선택까지 실행한다. [브라우저 시험](../../tests/risk-ledger-photo-browser.test.ts#L29) · [오프라인 화면 진입점](../../tests/helpers/risk-photo-workspace.ts) · [서비스 시험](../../tests/risk-v0-ledger-service.test.ts#L395)

```powershell
$env:RISK_PHOTO_BROWSER_OFFLINE = '1'
npm.cmd test -- tests/risk-ledger-photo-browser.test.ts tests/risk-v0-ledger-service.test.ts
```
