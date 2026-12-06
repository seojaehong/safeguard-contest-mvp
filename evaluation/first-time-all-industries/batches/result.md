# 전 업종 적합 판정 1단계 결과

2026-12-06, 기준 커밋 `8472565c`. KRAS 사본의 282개 소분류를 대분류 이름(`lclsf_nm`)으로 나눴다. 외부 독립 판정에 넘길 분량은 **225개 소분류, 16,641쌍, 13개 조각**이다.

| 순서 | 묶음 | 소분류 | 전체 공정×개념 쌍 | 판정 대기 쌍 | 조각 |
|---|---|---:|---:|---:|---:|
| 완료 | 서비스업 `service` | 57 | 1,716 | 0 | 0 |
| 1 | 제조업 `manufacturing` | 135 | 14,319 | 14,319 | 10 |
| 2 | 건설업 `construction` | 52 | 1,247 | 1,247 | 1 |
| 3 | 그 밖의 업종 `others` | 3 | 69 | 69 | 1 |
| 4 | 농림어광 `agri_mining` | 35 | 1,006 | 1,006 | 1 |
| **합계** | | **282** | **18,357** | **16,641** | **13** |

서비스업 1,716쌍에는 서비스업에서 직접 판정한 1,615쌍과 기존 음식점 판정을 재사용하는 101쌍이 들어 있다. ‘그 밖의 업종’에 속하는 사본 대분류는 전기·가스·증기및수도사업이다. 제조업은 1,500줄짜리 9개와 819줄짜리 1개로 나눴다. [묶음 정의](../fit-batches.json) · [대기열](../queue/) · [생성 기록](../batches-queue.log)

## 판정자에게 넘길 파일

- 제조업 첫 입력은 `manufacturing-01.jsonl`이다. [첫 조각](../queue/manufacturing-01.jsonl)
- 프롬프트의 `{{JUDGE}}`, `{{INPUT_CHUNK}}`, `{{OUTPUT_FILE}}`을 채운다. 두 모델에는 같은 입력과 서로 다른 출력 경로를 준다. 원문 파일에서 개념과 판 번호로 해당 위험 문장·대책·법 근거를 찾을 수 있다. [판정 프롬프트](../judge-prompt.md) · [원문 1,137개](../fit-sources.jsonl)
- 각 묶음의 비교 기준에는 소분류 코드, 공정 수, 음식점 판정 재사용분, 판정 대상 키·판 번호의 SHA-256이 들어 있다. 반영 도구는 이를 사용해 실행 직전과 직후의 대기 쌍, 검수 상태, 현장 확인 쌍, 구체 문장이 없는 공정 수를 묶음별로 출력한다. [비교 기준 5개](../fit-baselines/)

## 도구 실행

저장소 루트에서 실행한다. 아래 병합·반영 명령은 독립 판정 파일을 받은 뒤 사용하는 예시다.

```powershell
node scripts/first-time-fit-queue.mjs --snapshot D:/Users/iceam/dev/_reviews/261206_firsttime_all/kras_snapshot --batch manufacturing --chunk 1500
node scripts/first-time-fit-merge.mjs --astra astra-01.jsonl --sol sol-01.jsonl --out merged-01.jsonl --html review-01.html
node scripts/first-time-fit-apply.mjs --merged merged-01.jsonl --merged merged-02.jsonl --judged-at YYYY-MM-DD
```

`--html`은 선택 사항이다. 두 모델의 fit이 같고 모두 high이면 `agreed`, 그 외에는 `astra-only`로 기록한다. 반영할 fit과 대체문장은 아스트라에서 가져온다. 검수 HTML은 갈렸거나 low인 쌍을 보여 주고, 사람이 고른 결과를 별도 JSON으로 내려받는다.

코드 변경은 대기열·병합·반영 도구, 공통 입출력, 기존 재현 도구의 사본 읽기 및 서비스 보고서 집계, 회귀시험에 한정했다. [대기열](../../../scripts/first-time-fit-queue.mjs) · [병합](../../../scripts/first-time-fit-merge.mjs) · [반영](../../../scripts/first-time-fit-apply.mjs) · [공통 입출력](../../../scripts/first-time-fit-io.mjs) · [사본 읽기](../../../scripts/first-time-repro-all.mjs) · [서비스 보고서 집계](../../../scripts/first-time-result.mjs) · [시험](../../../tests/first-time-fit-batches.test.ts)

## RED → GREEN 및 재실행

| 검증 | 결과 |
|---|---|
| RED | 구현 전에 묶음 정의 부재, 판정일 인자 미지원, 병합 도구 부재로 새 시험 3건 실패. [실패 기록](../batches-red.log) |
| GREEN | 실제 사본을 연결해 관련 Vitest 13개 파일 105건 통과. 건설업 코드, 여러 조각 반영, 누락·중복·판 번호 오류, 실패 시 원본 보존을 포함한다. [시험 기록](../batches-green.log) |
| 서비스 재병합·반영 | 서비스 독립 판정 파일 두 개를 다시 병합한 결과가 보관된 1,615행과 필드별로 일치했다. 같은 날짜로 실제 적합표에 재반영해 전후 바이트가 일치했다. `agreed` 1,214쌍, `astra-only` 401쌍, 대기 0쌍. [반영 기록](../batches-service-replay.log) |
| 대기열 재생성 | 두 번째 생성본의 조각 13개, 비교 기준 5개, 원문 1개가 모두 바이트 단위로 일치했다. 조각 크기를 변경했을 때 이전 조각 6개도 정리됐다. [재생성 및 SHA-256](../batches-rebuild.log) |
| 눈검수 HTML | 오프라인 브라우저에서 401쌍 표시, 첫 쌍의 원문·대책·두 판정·초안 대조, 한 쌍 선택 후 내려받은 JSON 내용 일치. HTTP 요청 0건, 페이지 오류 0건. [브라우저 기록](../batches-html.log) |
| 정적 검사 | TypeScript 검사 통과. 화면 일관성 감사에서 경로 누락·초과 0건, 위반 0건. [typecheck](../batches-typecheck.log) · [화면 감사](../batches-frontend.log) |

서비스 재반영 전후 `industry-fit.json`의 SHA-256은 모두 `261d220426a26b70f861b25f88896a2d535c140c0d6a3e2c3e211d546138496b`다. [기존 서비스업 반영 결과](../result.md)
