# Task 8 위험성평가 원장 입력 검증

2026-11-30 · `feat/risk-result-screen` · 기준 커밋 `5fe018e2`. 지정 작업본에 남아 있던 미커밋 구현과 묶음별 시험 로그를 대조하고 현재 소스로 전체 시험을 다시 실행했다. 아래 행 번호는 이 작업본 기준이다.

## B2 · ④에서 감소대책 단계 고르기

> “제안값으로 두고 사람이 확정” — 로드맵 204행. 점검 문항 1-2-3, RA-B6(117행).

- `components/RiskScaleInputs.tsx:382`에서 제거·대체, 공학적, 관리적, 보호구 중 한 단계를 직접 고른다. 단계 표시가 있는 원본 대책은 `lib/risk-v0/multi-value.ts:113`에서 분리한다. 제안을 누르면 초안에만 채우고, 사람이 ‘조치 추가’를 눌러야 저장한다(`components/RiskLedgerWorkspace.tsx:1124`, `:481`). 저장 위치는 013의 `ra_actions.control_stage`(196행), 서버 진입점은 `lib/risk-v0/ledger-service.ts:1074`다.
- `tests/risk-v0-task8-inputs.test.ts:8`에서 두 제안이 분리되고 기본 단계가 선택되지 않는지 검사한다. 기존 `tests/risk-v0-ledger-lifecycle.test.ts:386`은 사람이 저장한 보호구 단계가 RQ-R06 경고로 이어지는지 검사한다.
- [선행 실패](b2-red.log)에서 단계 입력 컴포넌트가 없어 1건 실패했다. [구현 후 시험](b2-green.log) 8건 통과. 요청한 입력 범위에서 남은 항목 없음.

## B4 · ②의 회차 기준과 ④의 허용 조건

> “화면 허용 여부에 「조건부 허용」 · 행별 조건 문구 칸 · **등급별 관리기준표**(등급 → 조치 기한·작업 가부·승인 역할)” — 로드맵 178행. 점검 문항 1-2-1, 1-2-2, RA-B5, GS-RA-3(115행).

- ②는 사용 중인 척도별로 허용 경계와 등급별 조치 기한·작업 가능 여부·승인 역할을 표시한다(`components/RiskLedgerWorkspace.tsx:922`, `components/RiskScaleInputs.tsx:421`). 서버가 등급과 회차를 검증해 013의 기존 `ra_scales.acceptable_boundary`(107행)에 저장한다(`lib/risk-v0/ledger-service.ts:634`, `lib/risk-v0/ledger-store.ts:448`).
- ④의 ‘조건부 허용’에서 조건을 적고 저장하면 허용 여부와 조건이 하나의 행 수정 요청으로 전달된다(`components/RiskLedgerWorkspace.tsx:338`, `:1013`). 020의 23행은 허용 여부 값만 추가했다. 조건 문구는 013의 `ra_assessments.raw_values`(151행) 안의 `extra.acceptanceCondition`에 보관한다(`lib/risk-v0/sheet-binding.ts:34`).
- `tests/risk-v0-risk-level-input.test.ts:275`는 기준 저장·재조회, 타 사용자 차단, 유효하지 않은 등급 거절, 다른 칸을 수정한 뒤의 조건 보존을 검사한다. `tests/risk-v0-task8-inputs.test.ts:19`는 확정 회차에서 기준과 조건이 읽기 전용으로 보이는지 검사한다. [선행 실패](b4-red.log)에서 기준 저장이 404, 조건 저장이 400이었다. [구현 후 시험](b4-green.log) 18건 통과. 요청한 입력 범위에서 남은 항목 없음.

## B7 · ⑤의 교육 실시·근로자 공유 기록

> “공유 입력의 신규·변경 근로자 체크 · 교육 실시 기록(교육일·회차·종류·대상 역할·인원·교육자 역할·사용 교안 파일 id)” — 로드맵 215행. 점검 문항 1-3-3, RA-A3, RA-C1(118행).

- ⑤에서 공유 방법으로 안전보건교육을 고르면 실시한 교육을 입력할 수 있다. 교육일·종류·대상 역할·인원·교육자 역할·사용 교안과 ‘신규 채용·작업 변경 근로자에게 공유함’을 현재 회차에 저장하고 목록에서 다시 확인한다(`components/RiskLedgerWorkspace.tsx:510`, `:1220`, `:1240`).
- 013의 `ra_sharing`(297~313행)을 재사용한다. 교육 종류는 `method_detail`, 교육자 역할은 `note`, 교안 식별값은 `evidence_refs`, 신규·변경 공유 여부는 `for_new_or_changed_workers`에 보관한다(`lib/risk-v0/legal-records.ts:165`). `lib/risk-v0/ledger-service.ts:266`과 `lib/risk-v0/quality.ts:329`가 해당 값을 RQ-S03 검사에 연결한다.
- `tests/risk-v0-ledger-lifecycle.test.ts:465`는 빈 교육자 역할 거절, 회차별 교육 내역 재조회와 RQ-S03 경고 해소를 검사한다. [선행 실패](b7-red.log)에서는 역할이 비어도 201로 저장됐다. [구현 후 시험](b7-green.log) 27건 통과. 요청한 입력 범위에서 남은 항목 없음.

## 전체 검증

| 검사 | 현재 작업본에서 확인한 결과 |
|---|---|
| `tsc --noEmit --incremental false` | 종료 0. [최종 타입 검사 로그](verified-current-tsc.log) |
| `vitest run tests/risk-v0 tests/frontend-route-coverage.test.ts --testTimeout=30000` | 48개 파일 전체 통과. 680건 통과, 실패 0건, 건너뜀 2건, TODO 10건. [최종 전체 시험 로그](verified-current-vitest.log) |
| `node scripts/frontend_consistency_audit.mjs` | 정식 산출물을 다시 생성해 위반 0건, 경로 누락 0건 확인. 최신 화면 지문은 `689ed604c48e853941c5113b6d4c219dbce1ab48d3dc18b057a73fb3f7913aae`. [최종 정적 감사 로그](final-static.log) |

기능 검증은 합성 입력, 컴포넌트 렌더, 메모리 저장소를 사용하는 원장 API 시험 기준이다. 운영 DB 연결이나 새 마이그레이션은 필요하지 않았다. 처음에는 브라우저 근거 지연 기록이 빠져 회귀 시험 1건이 실패했다. 최신 정적 감사와 지연 사유를 반영한 작업본으로 재실행해 통과했다. 브라우저 매트릭스는 이전 버전이다. 작업본 Git 메타데이터가 쓰기 허용 경로 밖에 있어 현재 변경은 미커밋 상태다.

## 작업본 파일

아래는 착수 시 이미 있던 Task 8 관련 변경이다. 앞선 작업과 같은 파일을 사용한 경우 그 차이도 작업본에 함께 있다.

- 화면 — `components/RiskLedgerWorkspace.tsx`, `components/RiskScaleInputs.tsx`
- 원장 — `lib/risk-v0/action-status.ts`, `lib/risk-v0/ledger-api.ts`, `lib/risk-v0/ledger-service.ts`, `lib/risk-v0/ledger-store.ts`, `lib/risk-v0/legal-records.ts`, `lib/risk-v0/result-view.ts`, `lib/risk-v0/scale-spec.ts`, `lib/risk-v0/sheet-binding.ts`, `lib/risk-v0/workbook-spec.ts`
- 시험 — `tests/helpers/risk-ledger-fakes.ts`, `tests/risk-v0-ledger-lifecycle.test.ts`, `tests/risk-v0-risk-level-input.test.ts`, `tests/risk-v0-task8-inputs.test.ts`
- 화면 감사 — `evaluation/frontend-audit-runner-port-v2-2026-07-11/static-audit.json`, `evaluation/frontend-audit-runner-port-v2-2026-07-11/browser-evidence-lag.json`
- 이번 검증 산출물 — `evaluation/task8-b2b4b7/task8_report.md`, `verify-tsc.log`, `verify-vitest.log`, `verify-static.log`, `verified-current-tsc.log`, `verified-current-vitest.log`, `final-static.log`(로그는 보고서와 같은 폴더)

판정: 끝
