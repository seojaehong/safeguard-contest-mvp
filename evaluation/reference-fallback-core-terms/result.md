# 근거 대체 검색 비교

## 바뀐 점

여러 낱말로 된 문구의 조회 결과가 비면 세 글자 이상 후보와 핵심 위험어를 먼저 조회한다. 이 묶음 안에서는 생략 전의 순서를 따른다. 두 글자 후보만 있는 질의에서는 전체 순서를 유지하고 마지막 핵심어까지 조회한다.
기존 최소 네 번 조회 규칙(후보가 적으면 후보 수)을 충족하고 필수 조회를 마친 뒤, 서로 다른 근거가 충분하면 남은 두 글자 후보를 생략한다. 기존 12개 후보 뒤의 핵심어도 조회한다.

**핵심 위험어** 추락·감전·충돌·화재·끼임·걸림·낙하·붕괴·협착·폭발·질식·중독·화상·전도·베임·절단

## 조회 횟수 영향

채널 `sif`에서 10개 질의 중 10개를 비교했다. 로컬 모의 응답은 모든 조회에 빈 목록을 반환한다.
비교를 마친 질의의 전체 문구 조회가 모두 비고 첫 종료 시점에 근거가 충분하다고 가정하면, 낱말 조회 합계는 생략 전 40회, 핵심어 판 76회다.
이번 실행에서 전체 문구 조회를 포함한 실제 호출 수는 생략 전 113회, 핵심어 판 113회였다.
운영 응답 시간과 상위 6건의 사고 사례 복원 여부는 운영 결과에서 확인해야 한다.

## 운영 비교 명령

```powershell
node scripts/reference-fallback-compare.mjs --channel direct --out evaluation/reference-fallback-core-terms/direct
node scripts/reference-fallback-compare.mjs --channel sif --out evaluation/reference-fallback-core-terms/sif
node scripts/reference-fallback-compare.mjs --channel supporting --out evaluation/reference-fallback-core-terms/supporting
```
