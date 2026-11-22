# 위험성평가 v0 (`lib/risk-v0/`)

위험성평가 「한 회차 왕복」(원본 엑셀 → 검수 → 회의 전 PPT → 결정 → 서식 출력 → 다음 회차) 중 **SafeClaw 쪽 순수 로직**이다.
문서를 열거나 만드는 일은 하지 않는다. xlsx·pptx 는 k-labor 원격 오피스 도구가 만들고 읽는다.

사양 요약 = `.ralph/spec-risk-v0.md`(ralph 작업본, 커밋 대상 아님).

## 모듈 지도

| 파일 | 하는 일 |
|---|---|
| `scale-registry.ts` | 척도 등록부 6개(`checklist_v1`·`three_level_v1`·`kosha_3x3_v1`·`safeclaw_5x5`·`kras_5x4`·`direct_v1`). `getScale`·`gradeOf`(등급 규칙이 확인된 척도만 등급을 낸다) |
| `row.ts` | v0 행 타입 `RiskV0Row`(식별·대상·파악·현재 조치·결정 공통·`raw`·대책·실행·근거)와 `fromGeneratedRow`(기존 5×5 생성 행 → v0 행) |
| `office-contract.ts` | k-labor 오피스 도구의 입출력 타입만(추출 결과·`XlsxSpec`·`MeetingSnapshot`) |
| `binding.ts` | `mapExtractedRows` — 엔진이 읽은 고객 엑셀 행을 열 바인딩으로 v0 행에 옮긴다. 결과 = 채택·제외·미확인(입력 행 수 = 셋의 합) |
| `compare.ts` | `compareRevisions` — 전·현 회차를 `hazardId` 로만 짝지어 비교한다 |
| `workbook-spec.ts` | `buildV0WorkbookSpec` — `make_xlsx_from_spec` 에 넘길 v0 표준 서식 사양(시트 8개 순서 고정) |
| `meeting-snapshot.ts` | `buildMeetingSnapshot` — `make_meeting_pptx` 에 넘길 회의 전/후 스냅숏 |
| `office-engine-client.ts` | `callOfficeTool` — k-labor 원격 도구 6개를 JSON-RPC `tools/call` 로 부르는 어댑터. 주민등록번호 모양·본문 60,000바이트 초과는 보내기 전에 막는다 |

원장 표 정의 = `supabase/migrations/013_risk_assessment_ledger.sql`(`ra_` 표 6개, RLS 켬, 정책 0개). **적용하지 않았다.**

## 척도 보존 원칙

- 방법별 원값은 `raw` 에 원문 그대로 둔다. 「높음 (6)」을 6 으로, 「상」을 3 으로 바꾸지 않는다.
- 허용 가능 여부 `acceptable`(`acceptable`·`unacceptable`·`unknown`)은 사람이 정한다. 점수에서 만들지 않는다 — `gradeOf` 결과에도 이 키가 없다.
- `kras_5x4` 는 `needsVerification: true` 이고 등급을 내지 않는다(관리기준 숫자 미검증).
- 회차 간 수치 증감은 **같은 `scaleId` 이고 양쪽 원값이 숫자일 때만** 낸다. 척도가 다르면 「척도 다름」으로 비교하지 않고 허용 여부 변화만 보인다.
- 고객 서식의 서명·도장 열은 바인딩에서 `'clear'` 로 묶어 어떤 결과에도 싣지 않는다.

## k-labor 계약

- 기준 커밋 = k-labor 오피스 엔진 `e32d4cc`(labor-law-guide 브랜치 `ralph/klabor-oa-p1`).
- `office-contract.ts` 의 타입은 그 커밋의 엔진 타입을 옮겨 적은 것이다. 엔진 계약이 바뀌면 이 파일을 같이 고친다.
- `lib/risk-v0/**` 에서 `exceljs`·`pptxgenjs`·`lib/xlsx-builder` 를 import 하지 않는다. `tests/risk-v0-no-local-office.test.ts` 가 막는다.

## 하지 않은 것

- 운영 DB 쓰기·Supabase 호출
- 013 마이그레이션 적용
- 쓰기 라우트(생성 봉인 포함)·`controlId` 교체
- 화면(TSX)
- RLS 정책 설계(사람 검토 대상)
- 실제 k-labor 엔진 연결 확인 — 시험의 `fetch` 는 전부 모의다. MCP `initialize`·세션 헤더 없이 `tools/call` 단발로 부르므로 원격 서버가 무상태인지 확인해야 한다

## 결정 필요(ralph 기록에서)

- 회차 간 `hazardId` 이월 규칙. `binding.ts` 의 `hazardId` 는 `파일sha12:시트:행` 이라 회차가 바뀌면 전부 신규·삭제로 나온다
- 혼합 척도 회차의 덱 비교 범위, 사람용 위험요인 표시번호, 회의 결정 입력 경로
- 고시 제6조(참여)·제13조(공유) 문구의 원문 대조
