# 처음 만들어요 업종 누수 1단계 검증

기준 커밋은 `c38280c100750bb4d17c6899e61004abe203b481`이다. 작업 시작 시 HEAD와 기준 커밋의 Git 트리 차이가 0건임을 확인하고, 수정 전후에 같은 KRAS 사본으로 재현했다.

## 변경

- 사업자번호 추천은 기존 음식점 분기, 산재 정확 일치, 산재 대체표, 고용 코드 대응표, 업종명 완전일치 순이다. 대응표에서 현재 선택 가능한 업종을 순서대로 최대 3개 반환한다. 산재 대체표는 21823 → 21902·21816, 50105 → 50107이다.
- `lib/risk-v0/first-time/ksic-map.json`은 제공 원본과 바이트 단위로 일치한다. 고용 코드 1145개, SHA-256 `810248a38dbe3572e549207bb7f187e05f3e2e658eaf6627fbd8f98ea9002e76`.
- `industry-borrow.ts`의 세 연결을 운영 DB 조회, KRAS 공정 조립, 위험 문장 적합 판정, 화면 목록의 질문 수에 적용했다. 선택한 업종의 이름과 초안의 업종 코드를 보존한다. 일 목록, 제안본, 질문과 초안은 같은 공정 정의를 사용한다.
- 재현 보고서에 빌려온 업종 코드를 기록한다. 12월 6일 전후 비교표에서는 당시 없었던 화물 공정 12개를 분리해 같은 모집단을 비교한다. 현재 전체 재현과 기준 커밋 대조에는 이 공정도 포함했다. KRAS 사본 5개의 해시가 전후에 모두 일치했다.

## 전체 재현

검수게이트의 입력 사본으로 restaurant → service → all 순서로 실행했다. 업종마다 고정 답안 3종을 독립된 메모리 사업장에서 각 2회 생성했다. 전체 282개 업종, 1,692회 생성에 성공했고 모든 반복 해시가 일치했다.

| 범위 | 재현 통과 | 기준 대비 변경 |
|---|---:|---|
| 음식점 | 3/3 | 없음 |
| 서비스업 | 57/57 | 50106, 50109 |
| 전체 | 282/282 | 10301, 50106, 50109 |

게이트 지정 기준본(sweep_master)과 이번 수정 전 재현 간 차이는 0건이다. 수정 전 재현과 수정 후 재현을 safeclaw-regress.mjs로 비교한 결과는 지정 기준본으로 직접 비교한 결과와 같다. 이 비교기는 차이가 하나라도 있으면 종료 코드 1을 반환한다. 변경 업종 집합이 요청한 세 코드와 정확히 일치함을 별도로 단언했다.

| 업종 | 공정 제공 업종 | 공정 수 전 → 후 | 질문 수 전 → 후 |
|---|---|---:|---:|
| 10301 석회석(백운석,대리석포함)광업 | 10309 쇄석채취업 | 6 → 6 | 23 → 22 |
| 50106 구역화물운수업 | 50107 기타화물운수업 | 0 → 6 | 0 → 23 |
| 50109 소형화물운수업 | 50107 기타화물운수업 | 0 → 6 | 0 → 23 |

### 답안별 원장 해시

검증 대상은 생성 요약과 원장 행의 내용 및 순서다. 매번 새로 생기는 식별자와 시각은 재현 스크립트 기준에 따라 제외한다.

| 업종 | 답안 | 행 수 전 → 후 | 기준 SHA-256 | 수정 SHA-256 |
|---|---|---:|---|---|
| 10301 | unknown | 29 → 32 | `98f3212aaccd238bcba8f889c6afcf302ffa52f441a8be12bd900a60de8cf375` | `d2e0f3415c2446ff7c1aac562c492c0a09ca31cafd43ec4a46812f306073e87b` |
| 10301 | yes | 29 → 32 | `400bacee4b3c7756a1e20658743426395be2a98803209a1743d9ce1857ccb6cb` | `eb9fee394f0076c7562d00c80f245e412074e922e59cd560a3fa126956c26457` |
| 10301 | mixed | 14 → 16 | `daf7e7e2bd54f25fb89c72f2ea40ebd73343c4756dba9374167b9c8a706cbcb2` | `b64f4b9d24e9a91bc30de22645dffe15144939ac484500a0425b7aa6aac8129c` |
| 50106 | unknown | 1 → 33 | `ac49938b97d31355f003ee516794ae3ff733280003a4e6d8202b02cba79a3ade` | `ce6ace304b4099254dfde3ece93f3a83e3e0c397286a3e6de7b08ee6effd1e1e` |
| 50106 | yes | 1 → 33 | `ac49938b97d31355f003ee516794ae3ff733280003a4e6d8202b02cba79a3ade` | `67997f85b3adf7d9118cfc06ddfb8e67df5dea86ac0e2bc5b65356d12f434e81` |
| 50106 | mixed | 1 → 21 | `ac49938b97d31355f003ee516794ae3ff733280003a4e6d8202b02cba79a3ade` | `84d596cbda5910f3030cdd26952a5128073ae95f4b5761fe6ea9063d4dbbf63a` |
| 50109 | unknown | 1 → 33 | `faff3d24730dfa3a7918f322437dfbcd0259fdd37e2c389a33fcfdec6baf1777` | `94483c9377bd74983f42811ac4b04a9ece71ef2494f508716c70ecdfdf832966` |
| 50109 | yes | 1 → 33 | `faff3d24730dfa3a7918f322437dfbcd0259fdd37e2c389a33fcfdec6baf1777` | `8928c235f805fa0e84534fb45550f41c1b6622f639c69fdd60d6355422fa3df2` |
| 50109 | mixed | 1 → 18 | `faff3d24730dfa3a7918f322437dfbcd0259fdd37e2c389a33fcfdec6baf1777` | `3b96b05e469f816a4e639a07197922144139ddddfe03a5fc738575bbc46271d4` |

전체 재현 JSON SHA-256

- 기준 `22d15a537b87eb0e9a75eac014a445df1b20b6f1e35977067e03ad12df92355a`
- 수정 `7689b38af5c1a2b8bb3f8ce7cfb0ce270a9422ae89f66d980269bf82d8c603de`

재현 원자료는 각각 `C:\Users\iceam\AppData\Local\Temp\safeclaw-261208-industry-gaps-c38280c1-run\repro-all.json`, `C:\Users\iceam\AppData\Local\Temp\safeclaw-261208-industry-gaps-after\repro-all.json`에 있다.

## 시험

| 범위 | 최종 결과 |
|---|---|
| TypeScript strict, noEmit, incremental false | 오류 0 |
| 지정 acceptance·추천·사업장 조회·UI 시험, maxWorkers=1 | 8개 파일 169/169 통과 |
| 검수게이트 unit-first-time, maxWorkers=1, 실제 사본 경로 지정 | 25개 파일 309/309 통과 |
| 프런트 정적 감사 및 지정 경로 지문 시험 | 위반 0, 경로 문제 0, 지문 시험 1건 통과 |
| 추천표·대체표·공정 연결을 임시 시험 설정에서 끈 경우 | 고용 코드 3건, 산재 대체 2건, 공정 연결 3건이 예상대로 실패 |

실제 사본 경로를 `FIRST_TIME_FIT_SNAPSHOT`에 지정했다. 고정 판정 배치의 재생성은 당시 KRAS 원본 공정을 읽는다. 빌린 공정의 검토 문장은 제공 업종에서 읽으므로 서비스업 배치의 기존 1,716쌍과 미판정 0쌍이 보존됐다. 별도 조회기 검사에서는 Supabase 요청 필터를 로컬 KRAS 사본에 적용했다. 세 업종의 조회 결과가 제공 업종의 공정 코드·순서와 각각 6/6 일치했다.

전체 브라우저 매트릭스는 기존 판이며, 새 정적 감사와 browser-evidence-lag.json 마지막 항목의 sourceIdentity는 `3209691a8ace41c4a3ef503e17815c687f65bb10adfd1b9c72d2cc92c26fc4e2`로 일치한다.

로그 파일은 `C:\Users\iceam\AppData\Local\Temp\safeclaw-261208-industry-gaps-` 뒤에 `requested.log`, `unit-final.log`, `typecheck.log`, `revert.log`, `reader.log`, `repro.log`를 붙인 경로다.

## 작업 트리

브랜치 생성은 아스트라 작업 환경 권한 문제로 Claude 가 이어 했다 — `feat/first-time-industry-gaps`(ccdaf563, 이후 3모델 검토 반영 커밋). 트리는 c38280c1 과 같았다.
