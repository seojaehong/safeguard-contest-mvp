-- SafeClaw 위험성평가 원장 — 조건부 허용 · 도급인·수급인 공동평가 칸. 2026-11-24. 운영 미적용(013·014·015 다음에 감독 하에).
-- 되돌리기 = 파일 끝 주석(별도 down 파일 없음)
--
-- 왜(천장크레인 견본 시험 tests/risk-v0-crane-cases.test.ts · docs/risk-v0/개정요건_대조_261124.md #17·#18)
--   · 조건부 허용: 판단 기준이 「8점 조건부 허용」처럼 조건부 등급을 두면, 사람이 그 행을 「조건부 허용」으로 정한다.
--     013 의 ra_assessments.acceptable check 가 acceptable·unacceptable·unknown 셋만 받는다 → conditional 을 더한다.
--     앱(lib/risk-v0/row.ts RISK_V0_ACCEPTABLE)은 이미 conditional 을 보낼 수 있다 — 이 파일을 적용하기 전에는 DB 가 23514 로 거부한다.
--   · 도급 공동평가(고시 제5조②~④): 회차에 실시 방식(공동·각각), 참여 기록에 소속별 인원(도급인·수급인). 이름은 받지 않는다.
--     앱(lib/risk-v0/legal-records.ts)은 소속별 인원을 보낸 때만 칸을 싣는다 — 적용 전 DB 에도 기존 입력은 그대로 들어간다.
--   · 확인주기(매일·작업 전 등)는 칸을 만들지 않는다 — 원장 칸 checkCycle 은 raw_values.extra(jsonb)에 둔다.
--
-- 원칙(013·015 와 같다): 칸·제약 추가가 기본 · 기존 제약은 acceptable check 하나만 바꾼다(값을 늘리기만, 기존 행은 그대로 통과).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ── 조건부 허용 ──
-- 013 의 이름 없는 check 는 PostgreSQL 기본 이름(<표>_<칸>_check)이다. if exists 를 쓰지 않는다 — 이름이 다르면 멈춘다.
alter table ra_assessments drop constraint ra_assessments_acceptable_check;
alter table ra_assessments add constraint ra_assessments_acceptable_check
  check (acceptable in ('acceptable','unacceptable','conditional','unknown'));

-- ── 도급인·수급인 실시 방식(회차) ──
-- null = 도급 관계 기록 안 함 · joint = 공동 실시 · separate = 각각 실시(도급인이 수급인 결과를 검토)
alter table ra_cycles add column contract_assessment_mode text
  constraint ra_cycles_contract_assessment_mode_ck check (contract_assessment_mode is null or contract_assessment_mode in ('joint','separate'));

-- ── 소속별 참여 인원(참여 기록) ──
alter table ra_participation add column principal_worker_count integer
  constraint ra_participation_principal_worker_count_ck check (principal_worker_count is null or principal_worker_count >= 0);
alter table ra_participation add column contractor_worker_count integer
  constraint ra_participation_contractor_worker_count_ck check (contractor_worker_count is null or contractor_worker_count >= 0);
alter table ra_participation add constraint ra_participation_affiliation_sum_ck
  check (coalesce(principal_worker_count, 0) + coalesce(contractor_worker_count, 0) <= participant_count);

commit;

-- 되돌리기(conditional 행이 없을 때만 — 있으면 acceptable check 복원이 실패한다):
-- begin;
-- alter table ra_participation drop constraint ra_participation_affiliation_sum_ck;
-- alter table ra_participation drop column contractor_worker_count;
-- alter table ra_participation drop column principal_worker_count;
-- alter table ra_cycles drop column contract_assessment_mode;
-- alter table ra_assessments drop constraint ra_assessments_acceptable_check;
-- alter table ra_assessments add constraint ra_assessments_acceptable_check check (acceptable in ('acceptable','unacceptable','unknown'));
-- commit;
