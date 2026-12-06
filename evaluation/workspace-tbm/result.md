# 작업공간의 오늘 작업 전 점검(TBM)

2026-12-06 · `feat/workspace-tbm`. 기본 작업공간에서 만드는 문서는 **TBM 브리핑과 TBM 기록** 두 가지다. 별도 `--out` 경로가 전달되지 않아 이 폴더에 결과를 모았다.

## 화면 흐름

| 단계 | 현장에서 하는 일 |
|---|---|
| 오늘 작업 | 오늘 할 작업을 적고 필요하면 사진을 고른다. 랜딩에서 보낸 작업 설명이나 예시는 입력란에 이어진다. |
| 위험요인 확인 | 저장된 회차를 선택하면 그 회차의 위험요인과 감소대책이 사진 후보와 같은 목록에 나타난다. 오늘 다룰 항목을 체크하거나 직접 적어 추가한다. 사진 후보는 먼저 보이고, 근거 확인이 끝나면 선택할 수 있다. |
| TBM | 선택한 위험과 대책이 담긴 브리핑과 회의 기록 초안을 확인하고 고친다. 회의 시각·참석자·실제 조치는 현장에서 채운다. 문서별 텍스트 내려받기와 두 문서 공유를 제공한다. |

단계 표시는 확정된 `RiskFirstTimeFlow.module.css`의 막대와 버튼을 재사용했다. 모바일의 원장·사진 선택 화면과 데스크톱의 두 문서 화면을 실제 로컬 Next 개발 서버에서 캡처했다. [390px 위험요인 확인](workspace-390.png) · [1366px TBM 결과](workspace-1366.png)

## 생성과 복구

- 서버 페이지에서 `SAFECLAW_WORKSPACE_FULL_PACK=true`일 때만 기존 12종 작업공간을 연다. 미설정과 그 밖의 값에서는 TBM 흐름을 연다. 기본 흐름은 선택한 문장으로 브라우저에서 두 초안을 조립한다. 브라우저 시험에서 이 과정의 `/api/ask` 및 스트림 요청은 0건이었다. [작업공간 진입점](../../app/workspace/page.tsx) · [후보와 문서 조립](../../lib/workspace-tbm.ts)
- 사진 분석은 기존 `resizeHazardPhoto`의 긴 변 1600px 축소와 `runInputHazardPhotoAnalysis`의 후보·근거 순서를 사용한다. 로그인, 근거를 확인한 후보만 채택하는 조건, 요청 교체 시 이전 응답을 버리는 처리를 유지했다. [TBM 화면](../../components/DailyTbmWorkspace.tsx)
- 오늘 TBM은 기기의 공유 창 또는 클립보드로 전달한다. 수정한 기록도 내려받기·공유에 반영된다. 저장된 문서팩의 기존 전파 화면은 `/dispatch`에서 열 수 있다. 오늘 TBM 초안의 서버 보관·수신자별 전송 이력은 이번 조각에 포함하지 않았다. `/tbm`과 `/documents`는 기존 화면으로 가는 링크를 제공한다.

## 원장 불러오기

기존 원장 기능이 켜진 환경에서 로그인 세션의 Bearer 인증으로 다음 GET 경로를 호출한다. 새 API와 DB 변경은 없다.

| 경로 | 쓰임 |
|---|---|
| `/api/risk-v0/ledger/context` | 접근 가능한 조직과 사업장 조회 |
| `/api/risk-v0/ledger/cycles?organizationId=…&siteId=…` | 사업장별 회차 목록 조회. 로그인 전과 전체 회차가 비었을 때는 불러오기 버튼을 숨긴다. |
| `/api/risk-v0/ledger/assessments?organizationId=…&siteId=…&cycleId=…` | 선택한 회차만 읽는다. `fields.hazard`와 `fields.controlMeasure`를 사용하고 감소대책이 비면 `fields.currentControls`를 표시한다. 회차를 바꾸면 이전 회차의 선택은 해제되고 사진 선택은 유지된다. |

## 시험 변경

| 시험 | 처리 |
|---|---|
| `workspace-tbm.test.ts` | 기본 2종, 플래그 복구 12종, 원장 행 선택, 로그인·회차 조건, 사진 후보 합류와 근거 대기 후보 제외를 추가했다. |
| `workspace-tbm-browser.test.ts` | 비로그인·빈 회차·저장된 회차를 각각 조작한다. 선택·제외 결과, 감소대책, 내려받기와 공유 본문을 확인한다. 원장·사진·공유 대상을 모의 처리했다. |
| `workspace-generation-progress`, `workspace-share-simplification` | 12종 진행 수치와 핵심 3종·지원 9종 문구 단언을 플래그를 켠 기존 화면 조건으로 옮겼다. |
| `workspace-layout-regression`, `workspace-share-mobile-browser`, `workflow-share-capability-browser`, `north-star-document-ux` | 기존 문서 생성·편집·공유 브라우저 시험의 서버를 전체 문서팩 설정으로 띄운다. |
| `module-shell-design-regression`, `font-family-production-matrix`, `mixed-typography-production-matrix`, `ontology-typography-production-matrix`, `isolated-next-browser-harness` | 종전 작업공간의 레이아웃·서체·라우트 요소를 확인하는 시험에도 같은 플래그를 지정했다. |
| 지운 단언 | 0개 |

## 실행 결과

| 검증 | 결과 |
|---|---|
| RED → GREEN | 구현 전에 새 시험 5개가 실패했고, 구현 후 같은 5개가 통과했다. |
| 관련 Vitest | 13개 파일 137개 통과. 위 새 시험 5개를 포함한다. |
| 실제 Next + Chromium | 기본 흐름 3개 통과. 전체 문서팩은 12종 생성 전후, 편집·검토·공유 화면의 기존 회귀 4개를 선택해 통과했다. |
| 독립 Chromium 시험 | 같은 기본 흐름 3개를 서버 없이도 다시 실행해 통과했다. |
| 타입·정적 감사 | `npm.cmd run typecheck` 통과. `npm.cmd run audit:frontend-consistency` 통과, 경로 누락과 위반 각 0건. 정적 지문을 재생성하고 전체 경로 브라우저 매트릭스의 기존 측정 시점을 기록했다. |

실행별 출력은 [검증 로그](verification.txt)에 모았다. Windows에서 기본 임시 폴더와 의존성의 드라이브가 달라 격리 서버 빌드가 실패했고, 같은 드라이브에서도 임시 폴더 정리에 권한 오류가 있었다. 실제 화면 검증은 루프백 개발 서버에 Chromium을 연결해 마쳤다. 외부 글꼴 응답은 로컬 대체값을 사용했다. 운영 계정·모델 호출·실발송은 시험하지 않았다.

검증용 서버 두 개는 종료했다. 실행 환경의 파일 작업 정책이 임시 빌드 폴더 정리 명령을 차단해 `.next-browser-tests/safeclaw-next-workspace-layout-wP8766`과 `%TEMP%/safeclaw-next-daily-tbm-m0Xe84`가 남았다.

## 다음 조각

날짜와 사업장별로 TBM 기록을 다시 열 수 있도록 보관 단위를 정하고, 해당 기록을 회의 화면과 수신자별 공유 이력에 연결한다.
