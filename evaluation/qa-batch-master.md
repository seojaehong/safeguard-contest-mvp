# 처음 만들어요 참고표 조회 수락 시험

기준 커밋 `5571ba13d28e33a7a1fb0a099a3bb9bf01a50e41`에서 실행했다. 시험 6개 중 G1·G3은 RED, G2·G4·G5·G6은 GREEN이다. 전체 실행 로그는 [qa-batch-master.log](./qa-batch-master.log)에 있다.

| 공정 수 | 업종 | preview SELECT | draft SELECT | 페이지 추가분 (각 요청) | 중복 SELECT (각 요청) |
|---:|---|---:|---:|---:|---:|
| 1 | 건물등의종합관리사업 일부 | 7 | 7 | 0 | 0 |
| 7 | 한식 음식점 | 29 | 29 | 0 | 0 |
| 23 | 건물등의종합관리사업 전체 | 95 | 95 | 0 | 0 |
| 40 | 음식및숙박업 앞 40개 | 163 | 163 | 0 | 4 |

- **G1 조회 상한**. 한 요청에 허용된 12회를 7·23·40공정에서 초과했다. 추가 페이지를 판정할 때는 스냅샷에서 해당 조건에 일치한 행 수와 직전 페이지, 표별 허용 추가분을 확인한다.
- **G2 바이트 동일성**. 건물 전체·일부·한 공정, 한식 7공정, 음식및숙박업 앞 40공정, 직접 입력한 ‘세척’과 유사 위험을 고른 사례를 실행했다. 공개 라우트 응답 본문 12개와 회원 경로의 원장 저장·엑셀 생성 입력 12개가 기준 파일과 바이트 단위로 일치했다. 회원 시험에서 메모리 저장소가 부여하는 ID와 업무 날짜를 고정했다.
- **G3 중복 조회**. 음식및숙박업에서 두 요청이 각각 `safeclaw_hazard_library`를 같은 조건으로 4회 중복 조회했다. 필터와 IN 값의 순서 차이는 동일한 조건으로 센다.
- **G4 실패 응답**. 23공정의 마지막 SELECT 한 번을 실패시키면 두 라우트 모두 HTTP 500, 코드 `INTERNAL`, 문구 “위험요인 참고표를 읽지 못했어요. 다시 시도해 주세요.”를 돌려줬다. 두 응답 모두 부분 행이 없었다.
- **G5 390×844 가로 넘침**. 한식 43행 초안에 104자 위험 문장을 넣었다. Chromium에서 전역 및 컴포넌트 CSS를 적용하고 글꼴 로딩 후 측정했다. 초안 영역의 scrollWidth/clientWidth는 324/324px, 문서는 390/390px였다.
- **G6 비회원 제한**. IP당 10분 60회, 동시 4개 설정 및 본문 32KiB·수신 10초·선택 40개를 확인했다. 성공·초과·시간 초과 응답의 Cache-Control은 `no-store`였다.

## 재현

저장소 루트에서 실행한다. 생성기는 지정 커밋의 제품 코드와 5개 표의 SHA-256을 확인하고, 24개 JSON과 오프라인 시험용 압축 스냅샷을 쓴다. 같은 입력으로 재생성한 25개 파일의 SHA-256이 모두 일치했다. 일반 시험은 커밋된 파일을 읽는다.

```powershell
node tests/acceptance/helpers/generate-batch-fixtures.mjs D:/Users/iceam/dev/_reviews/261206_firsttime_all/kras_snapshot
node node_modules/vitest/vitest.mjs run --config tests/acceptance/helpers/batch.config.ts tests/acceptance/first-time-batch-lookup.acceptance.test.ts --reporter verbose
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

TypeScript 검사 종료 코드는 0이다. 이번 master 표본에서는 추가 페이지가 발생하지 않았다.
