# D-1 2차 회의자료 검증

이 문서는 2차 시점의 기록이다. 현재 병합 범위와 엔진 배포 조건은 [D-1 3차 결과](d1v3.md)를 따른다.

비교 기준은 두 비평이 사용한 master `ee5c56f0`이다. `9ce755d9`의 변경을 작업 파일에서 복원한 뒤 master와 차이가 0건임을 확인하고 수정했다. 발행 요청, 메모리 원장, 모의 Supabase HTTP, 로컬 PPTX를 검증했다.

## 비평 항목별 결과

| 비평 항목 (Astra와 Neon) | 처리 | 확인 기준 |
|---|---|---|
| 일반 확정본·전파본에서 행 대책·판정·담당·기한 소실 | 반영 | master의 `finalLists`로 시작한다. 별도 기록 없는 두 발행본에서 행 목록과 앵커가 예상값과 같고 실물 PPTX 양쪽에 ‘덮개 설치’가 나온다. |
| 과거·무일자·동시 입력 결정 탈락, 회의일 역전, 기준일 대입 | 반영 | 날짜와 무관하게 final 결정을 모두 싣는다. 일자는 유효한 final 참석 한국 날짜와 final 결정일의 최댓값이며, 없으면 ‘미기재’다. 같은 시각의 DB 행은 id로 정렬한다. |
| 표의 번호에 UUID 노출, 보류·이월 앵커 단절 | 반영 | 대상 행의 첫 결정은 행 키를 쓴다. 같은 행의 추가 결정은 짧은 번호와 대상 행 키·앵커를 함께 받는다. 대상 행의 보류는 행 키로 모은다. 회차 전체 보류의 위험 칸은 ‘회차 전체’다. 짧은 번호가 충돌하는 시험을 포함했다. |
| 기각 상태 누락·공백 결정·화면과 다른 라벨 | 반영 | ‘채택’, ‘수정 채택’, ‘다음 회의로 미룸’, ‘기각’을 문장 앞에 붙인다. 공백 문장은 상태만 남긴다. 기준일과 목록은 필수 값으로 계산해 undefined 덮어쓰기를 없앴다. |
| 대상 행 조회 누락으로 500, 회차 전체 결정 누락 | 반영 | 원래 회차 결정과 대상 행을 조회하지 못한 결정·조치는 모두 대상 키 없이 보낸다. 누락 경위를 별도 출력하는 것은 261212 결정의 범위 밖이다. 두 발행 API에서 201과 문장 보존을 검사한다. |
| 결정과 조치의 날짜 범위가 다름 | 반영 | 자료의 단위는 회차다. 회차의 final 결정과 저장 조치를 보강한다. 행 키·대책·담당·기한이 같은 행 기반 조치를 중복 추가하지 않는다. 특정 회의 시점의 역사적 동결은 범위 밖이다. |
| 참여 방법·자유 문구·같은 날 단일 기록으로 참석 추정 | 반영 | 참여 POST에서 선택한 meetingKind만 쓴다. 기존 기록은 null이다. 날짜가 달라도 이 회차의 유효한 final 기록은 모두 합산한다. pre·미지정·다른 회차·잘못된 일시는 제외한다. POST의 잘못된 종류는 400이다. 입력 화면은 PR D 담당이다. |
| 여러 조의 기록 폐기, 기록 1건을 1명으로 출력 | 반영 | actual에 역할 합집합과 총 participantCount를 담은 한 항목을 보낸다. 4명과 2명을 기록한 시험의 합계는 6명이다. |
| 대표 참여 미확인을 예·아니오로 단정 | 스냅숏 반영, 렌더는 엔진 PR | 회의 단위 workerRepresentativeParticipated는 하나라도 true이면 true, 모든 기록이 false이면 false다. 나머지는 null이다. 참석 기록이 없으면 actual은 빈 배열이다. 미확인 스냅숏에 단정 문구가 없는지 검사한다. |
| 전파본 B4가 근로자 의견 없는 저장 결정을 출력하지 않음 | 스냅숏 반영, 렌더는 엔진 PR | 전파본 요청의 decisions에 대상 행과 회차 전체의 문장·근거를 담는다. B4의 독립 표시를 검사하는 실물 시험을 추가했다. |
| 검토안 질문 폭증·공백·내부 번호 노출·미분류 대책을 다른 장에 표시 | 반영 | master의 questions를 유지한다. 완료·미변경 행도 현재 위험 카드에서 measures.unclassified, owner, due를 받는다. 앞뒤 공백을 지우고 빈 필드는 생략한다. 현 엔진의 검토안 PPTX에서 ‘결정 필요 0건’을 확인했다. 새 카드 렌더는 엔진 PR 담당이다. |
| 잘못된 동작을 고정한 1차 시험, 불명확한 실물 검증 | 반영 | master의 행 기반 시험을 복원했다. 두 발행 경로, 역할·인원·대표 참여, 누락 행과 잘못된 날짜를 검사한다. 실물 시험의 실행 조건과 결과는 아래에 기록한다. |

## 엔진 계약과 마이그레이션

- `attendees.actual[].participantCount?: number`. 실제 참석 기록이 있으면 명시적 0도 유지한다.
- `attendees.workerRepresentativeParticipated?: boolean | null`. 미확인일 때 역할명으로 예·아니오를 추정하지 않는다.
- `hazards[].measures.unclassified?: string`, `hazards[].owner?: string`, `hazards[].due?: string`은 검토안의 이번 회차 카드에 전달한다.
- B4는 `decisions[].decision`, `reason`, `targetIds`를 읽는다. 회차 전체 결정은 대상 키가 없다.

```sql
alter table public.ra_participation
  add column meeting_kind text null
  constraint ra_participation_meeting_kind_ck check (meeting_kind in ('pre', 'final'));
```

026은 파일만 작성했다. 기존 행의 새 칸은 NULL이다. 013의 `ra_guard_child('append')`와 조직 소유권 RLS는 참여 컬럼 화이트리스트를 사용하지 않는다.

## 검증 기록

| 검사 | 결과 |
|---|---|
| TypeScript | `node node_modules/typescript/bin/tsc --noEmit --incremental false` 종료 코드 0. 로그 `evaluation/d1v2-tsc.log`. |
| 영향 Vitest | `scripts/affected_tests.mjs`로 선택한 27개 파일, 448건 통과, 3건 건너뜀, 10건 TODO. 로그 `evaluation/d1v2-affected.log`. |
| 로컬 PPTX 실물 | 엔진 `llg-meeting-displayid`에서 master와 수정본에 같은 합성 행을 넣어 PPTX를 생성했다. 행별 결정·조치·보류와 검토 질문 목록이 동일했다. F3·F4·F5·F7·P3·P9 각 장의 전체 텍스트가 동일했다. B3·B6는 머리말의 ‘회의 2026-11-20’이 ‘회의 미기재’로 바뀐 한 곳씩만 달랐다. 상세 비교는 `evaluation/d1v2-slide-parity.json`, 실행 로그는 `evaluation/d1v2-master-parity.log`와 `evaluation/d1v2-candidate-parity.log`에 있다. |
| 새 엔진 칸의 실물 | D-1의 엔진 연동 시험 중 1건을 건너뛰었다. 로컬 엔진에는 F2의 새 대표 참여·인원 처리, B4 독립 결정 표, 검토 카드의 새 칸이 없다. 엔진 PR 적용 뒤 `D1_ENGINE_ROOT`와 `D1_ENGINE_V2=1`을 설정하면 같은 시험이 문서를 생성해 검사한다. |

## 전체 Vitest 비교

두 비평의 master인 `ee5c56f0`과 수정본에 같은 명령 `node node_modules/vitest/vitest.mjs run --maxWorkers=4`를 실행했다. 두 작업본에서 .env 계열을 제외하고 서비스 접속용 환경변수를 비웠다. 사전 로드한 오프라인 검사로 Node의 외부 DNS·소켓 연결을 막고 로컬 루프백을 허용했다. 최초 예비 실행에서는 기존 하네스가 Supabase 호스트 DNS 조회에 실패해 중단했다. 아래 수치는 오프라인으로 끝까지 실행한 결과다.

| 작업본 | 파일 실패 / 통과 / 건너뜀 | 시험 실패 / 통과 / 건너뜀 / TODO | 시간 |
|---|---:|---:|---:|
| D-1 2차 | 24 / 409 / 12 | 23 / 5523 / 34 / 10 | 2108.03s |
| master ee5c56f0 | 25 / 408 / 12 | 23 / 5509 / 32 / 10 | 2108.07s |

로그는 `evaluation/d1v2-full.log`, `evaluation/d1v2-master-full.log`다. 실패 제목 단위로 공통 27개, 수정본 단독 7개, master 단독 7개였다. 시험 실행 전후의 훅 실패도 한 항목으로 센 값이다.

한쪽에만 나온 14개 제목을 골라 양쪽에서 같은 파일·제목 필터와 `--maxWorkers=1 --reporter=verbose`로 재실행했다. 각 파일의 훅을 검증하려고 해당 묶음의 시험도 실행했다. 원문 로그는 `evaluation/d1v2-candidate-retry.log`와 `evaluation/d1v2-master-retry.log`다.

| 시험 파일 · 실패한 시험 또는 훅 | 수정본 전체 | master 전체 | 수정본 재시험 | master 재시험 |
|---|---|---|---|---|
| `tests/acceptance/first-time-a2-row-answers.acceptance.test.ts` · 처음 만들어요 A2 행별 답 | 실패 기록 없음 | 훅 시간 초과 10000ms | 통과 | 통과 |
| `tests/distributed-admission-activation-preflight.test.ts` · creates an approval-ready packet without applying secrets or runtime mutations | 실패 기록 없음 | 시험 시간 초과 5000ms | 통과 | 통과 |
| `tests/distributed-admission-activation-preflight.test.ts` · fails closed when the remote Hermes ledger would be activated implicitly | 시험 시간 초과 5000ms | 실패 기록 없음 | 통과 | 통과 |
| `tests/distributed-admission-activation-preflight.test.ts` · renders the approval, behavioral-probe, rollback, and exact Share boundaries | 실패 기록 없음 | 시험 시간 초과 5000ms | 통과 | 통과 |
| `tests/documents-editor-layout.test.ts` · documents editor layout | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/documents-editor-layout.test.ts` · bounds the default documents route editor as a viewport-first cockpit | expected 813 to be less than 788 | 실패 기록 없음 | expected 670 to be less than 653 | expected 670 to be less than 653 |
| `tests/engine-runtime-readiness-policy.test.ts` · documents the complete local runtime contract without credential values | 제외한 .env.example 없음 | 제외한 .env.example 없음 | — | — |
| `tests/first-time-fit-batches.test.ts` · 서비스 1차 판정을 두 번 반영하면 파일 바이트가 같다 | 시험 시간 초과 5000ms | 시험 시간 초과 5000ms | — | — |
| `tests/first-time-fit-batches.test.ts` · 여러 건설업 조각을 함께 반영하고 실패한 입력은 원본을 보존한다 | 시험 시간 초과 5000ms | 실패 기록 없음 | 통과 | 통과 |
| `tests/first-time-industry-ui.test.ts` · 처음 만들어요 업종 선택 화면 | 훅 시간 초과 10000ms | 훅 시간 초과 10000ms | — | — |
| `tests/frontend-route-coverage.test.ts` · builds explicit Day and Night workspace audit routes | 시험 시간 초과 5000ms | 시험 시간 초과 5000ms | — | — |
| `tests/frontend-route-coverage.test.ts` · reconciles the complete route, theme, special-state, and generated-surface evidence | 시험 시간 초과 5000ms | 시험 시간 초과 5000ms | — | — |
| `tests/frontend-route-coverage.test.ts` · binds route-family body, card, control, V2, demo, and legacy geometry to exact selectors | 시험 시간 초과 5000ms | 시험 시간 초과 5000ms | — | — |
| `tests/isolated-next-browser-harness.test.ts` · cleans the unique temp dist dir when startup never becomes ready | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/isolated-next-browser-harness.test.ts` · retries with a new port when the probed port is claimed before Next starts | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/isolated-next-browser-harness.test.ts` · uses unique OS temp dist dirs, cleans them on stop, and releases the same port salt | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/knowledge-mobile-ia-browser.test.ts` · knowledge mobile information architecture | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/knowledge-review-inbox-browser.test.ts` · knowledge review inbox browser | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/kosha-exact-promotion-review-gate.test.ts` · fails closed when review input includes a row outside the packet candidate set | 시험 시간 초과 15000ms | 실패 기록 없음 | 통과 | 통과 |
| `tests/kosha-exact-promotion-review-gate.test.ts` · fails closed when reviewedAt has missing timezone | 실패 기록 없음 | 시험 시간 초과 15000ms | 통과 | 통과 |
| `tests/kosha-grounding-fail-closed.test.ts` · maps the exact trusted bundle to the public direct role without promoting general KOSHA | 실패 기록 없음 | 시험 시간 초과 5000ms | 통과 | 통과 |
| `tests/kosha-guide-corpus-audit.test.ts` · fails closed on an over-budget ZIP directory before provider or database work | 임시 audit.log 없음 | 임시 audit.log 없음 | — | — |
| `tests/module-shell-design-regression.test.ts` · module shell design regression | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/northstar-open-gate-audit.test.ts` · fails document publication isolation closed for each immutable or approval boundary independently | 시험 시간 초과 60000ms | 시험 시간 초과 60000ms | — | — |
| `tests/northstar-open-gate-audit.test.ts` · keeps the current repository rescan at notice and fails closed on overclaim or count drift | 시험 시간 초과 60000ms | 시험 시간 초과 60000ms | — | — |
| `tests/pdf-korean-font-integration.test.ts` · renders bounded subset PDF with extractable Korean text and a nonblank first page | 실패 기록 없음 | 시험 시간 초과 5000ms | 통과 | 통과 |
| `tests/product-module-shell.test.ts` · keeps the shared shell bounded and operable on desktop | 시험 시간 초과 240000ms | 시험 시간 초과 240000ms | — | — |
| `tests/product-module-shell.test.ts` · keeps the shared shell bounded and operable on mobile | 브라우저 대기 시간 초과 | 브라우저 대기 시간 초과 | — | — |
| `tests/reports-design-remediation.test.ts` · Reports Wave 1 browser design contract | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/reports-download-center.test.ts` · reports download center remount behavior | 훅 시간 초과 10000ms | 실패 기록 없음 | 통과 | 통과 |
| `tests/rls-llm-wiki-approval-preflight.test.ts` · prefers the current northstar open-gate packet over the legacy dated packet | 시험 시간 초과 5000ms | 실패 기록 없음 | 통과 | 통과 |
| `tests/share-exact-session-boundary-runner.test.ts` · keeps exact saved Share missing when no concrete URL is provided | 실패 기록 없음 | 시험 시간 초과 5000ms | 통과 | 통과 |
| `tests/share-exact-session-boundary-runner.test.ts` · rejects non-recipient share surfaces as exact saved session evidence | 시험 시간 초과 5000ms | 실패 기록 없음 | 통과 | 통과 |
| `tests/stream-cancel-catch-contract.test.ts` · 저장소 전체에 하나도 없다(그리고 실제로 훑었다) | 시험 시간 초과 5000ms | 시험 시간 초과 5000ms | — | — |
| `tests/upstream-integration-security.test.ts` · keeps raw failures server-side across every weather provider fallback | expected false to be true | expected false to be true | — | — |
| `tests/why-mobile-layout.test.ts` · why comparison layout | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/workflow-share-capability-browser.test.ts` · workflow share capability browser containment | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/workspace-layout-regression.test.ts` · workspace layout regression | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |
| `tests/workspace-layout-regression.test.ts` · keeps Day and Night workspace geometry identical while preserving distinct theme colors | 브라우저 대기 시간 초과 | 브라우저 대기 시간 초과 | — | — |
| `tests/workspace-layout-regression.test.ts` · keeps the mobile day composer action inside the first viewport | expected 25 to be +0 | expected 25 to be +0 | — | — |
| `tests/workspace-share-mobile-browser.test.ts` · workspace mobile share presentation | 임시 디렉터리 정리 EPERM | 임시 디렉터리 정리 EPERM | — | — |

전체 시험 게이트는 실패다. 전체 실행에서 양쪽 모두 실패한 항목은 위 표의 오류 기준으로 기록했다.

재시험은 양쪽 모두 10개 파일에서 시험 39건 통과·1건 실패였다. 차이가 났던 14개 제목 중 13개는 양쪽에서 통과했고, 문서 편집기 높이 단언은 양쪽 모두 실제 670, 요구값 653 미만으로 실패했다. 편집기 시험 뒤 임시 디렉터리 정리 훅도 양쪽에서 실패했다.

## 변경 파일 (1차 커밋 대비)

- `lib/risk-v0/ledger-store.ts`, `lib/risk-v0/legal-records.ts`, `lib/risk-v0/ledger-service.ts`
- `lib/risk-v0/meeting-export.ts`, `lib/risk-v0/meeting-snapshot.ts`, `lib/risk-v0/office-contract.ts`
- `supabase/migrations/026_ra_participation_meeting_kind.sql`
- `tests/helpers/risk-ledger-fakes.ts`, `tests/risk-v0-meeting-export.test.ts`, `tests/risk-v0-meeting-snapshot.test.ts`
- `AGENTS.md`, `evaluation/d1_engine_request.md`, `evaluation/d1v2-slide-parity.json`

참여 POST의 기존 라우터는 본문을 그대로 서비스에 전달한다. 종류 검증과 400 반환은 이 경로에서 검사했다. 원 작업트리의 Git 인덱스는 쓰기 거부되어 동일 부모의 격리 저장소에서 커밋하고 증분 번들로 전달한다.
