#!/usr/bin/env bash
# 013 원장 마이그레이션 로컬 시험 — Docker 의 일회용 Postgres 16(+pgvector)에서만 돈다. 운영 DB 에 붙지 않는다.
# 순서: shim → 기존 001~012 → 적용 전 점검 → 013 → 적용 후 점검 → 쓰기 시험 → 정리 확인
#       → 재적용 거부 → 되돌리기 가드(행 있음) → 되돌리기 → 다시 적용
# 사용: bash scripts/risk-v0/ledger/local-test.sh   (끝에 「LOCAL_TEST_RESULT pass=N fail=0」 이면 통과)
set -u
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$ROOT/scripts/risk-v0/ledger"
MIG="$ROOT/supabase/migrations"
IMAGE="${RA_TEST_IMAGE:-pgvector/pgvector:pg16}"
NAME="ra013-local-test-$$"
PASS=0
FAIL=0

ok() { PASS=$((PASS + 1)); echo "PASS $1"; }
ng() { FAIL=$((FAIL + 1)); echo "FAIL $1"; }
psql_file() { docker exec -i "$NAME" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -q -t -A "$@"; }
psql_cmd() { docker exec -i "$NAME" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -q -t -A -c "$1"; }
cleanup() { docker rm -f "$NAME" > /dev/null 2>&1; }
trap cleanup EXIT

docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=local-only "$IMAGE" > /dev/null || { echo "docker run 실패"; exit 2; }
for _ in $(seq 1 60); do
  docker exec "$NAME" pg_isready -U postgres -q > /dev/null 2>&1 && psql_cmd "select 1" > /dev/null 2>&1 && break
  sleep 1
done
echo "image=$IMAGE server=$(psql_cmd 'show server_version')"

psql_file < "$ROOT/supabase/tests/local/00_supabase_shim.sql" > /dev/null && ok "shim" || ng "shim"

for f in "$MIG"/0*.sql; do
  base="$(basename "$f")"
  case "$base" in 013_*|014_*|015_*) continue ;; esac # 013·014·015 는 아래에서 순서대로
  if out="$(psql_file < "$f" 2>&1)"; then ok "기존 $base 적용"; else ng "기존 $base 적용: $(echo "$out" | tail -2)"; fi
done

pre="$(psql_file -F '|' < "$HERE/preflight.sql" 2>&1)"
[ "${pre##*|}" = "t" ] && ok "적용 전 점검 ok=t ($pre)" || ng "적용 전 점검: $pre"

if out="$(psql_file < "$MIG/013_risk_assessment_ledger.sql" 2>&1)"; then ok "013 적용"; else ng "013 적용: $out"; fi

post="$(psql_file -F '|' < "$HERE/postcheck.sql" 2>&1)"
[ "${post##*|}" = "t" ] && ok "적용 후 점검 ok=t ($post)" || ng "적용 후 점검: $post"

wt="$(psql_file < "$HERE/write-test.sql" 2>&1)"
echo "$wt" | tr '|' '\n' | sed 's/^/    /'
echo "$wt" | grep -q "RA_WRITE_TEST_PASS" && ok "쓰기 시험(합성 조직 2개)" || ng "쓰기 시험"

left="$(psql_file -F '|' < "$HERE/leftover-check.sql" 2>&1)"
[ "$left" = "0|0|0|0" ] && ok "쓰기 시험 뒤 남은 행 0 ($left)" || ng "남은 행: $left"

again="$(psql_file < "$MIG/013_risk_assessment_ledger.sql" 2>&1)"
echo "$again" | grep -q "already exists" && ok "013 재적용은 오류로 멈춤(조용한 건너뜀 없음)" || ng "013 재적용: $again"

# 되돌리기 가드: 행이 있으면 중단
psql_cmd "insert into organizations (id, name) values ('00000000-0000-4000-8000-00000000c0de', 'RA013_ROLLBACK_GUARD');
          insert into sites (id, organization_id, name) values ('00000000-0000-4000-8000-00000000c0df', '00000000-0000-4000-8000-00000000c0de', 'RA013_ROLLBACK_GUARD');
          insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type)
            values ('00000000-0000-4000-8000-00000000c0de', '00000000-0000-4000-8000-00000000c0df', '가드', 'regular');" > /dev/null
guard="$(psql_file < "$ROOT/supabase/rollback/013_risk_assessment_ledger.down.sql" 2>&1)"
echo "$guard" | grep -q "되돌리기 중단" && ok "되돌리기 가드(행 있으면 중단)" || ng "되돌리기 가드: $guard"
[ "$(psql_cmd "select to_regclass('public.ra_cycles') is not null")" = "t" ] && ok "가드 뒤 표 유지" || ng "가드 뒤 표 사라짐"

psql_cmd "delete from ra_cycles where cycle_label = '가드';
          delete from sites where name = 'RA013_ROLLBACK_GUARD'; delete from organizations where name = 'RA013_ROLLBACK_GUARD';" > /dev/null
if out="$(psql_file < "$ROOT/supabase/rollback/013_risk_assessment_ledger.down.sql" 2>&1)"; then ok "되돌리기"; else ng "되돌리기: $out"; fi
gone="$(psql_cmd "select count(*) from pg_class where relname like 'ra\_%'")|$(psql_cmd "select count(*) from pg_proc where proname like 'ra\_%'")"
[ "$gone" = "0|0" ] && ok "되돌리기 뒤 ra_ 객체 0 ($gone)" || ng "되돌리기 뒤 남은 ra_ 객체: $gone"
[ "$(psql_cmd "select count(*) from sites")" -ge 0 ] 2>/dev/null && ok "기존 sites 표 유지" || ng "sites 표 이상"

if out="$(psql_file < "$MIG/013_risk_assessment_ledger.sql" 2>&1)"; then ok "되돌린 뒤 013 다시 적용"; else ng "다시 적용: $out"; fi
wt2="$(psql_file < "$HERE/write-test.sql" 2>&1)"
echo "$wt2" | grep -q "RA_WRITE_TEST_PASS" && ok "다시 적용 뒤 쓰기 시험" || ng "다시 적용 뒤 쓰기 시험: $wt2"

# 자기시험: 불변 트리거를 일부러 빼면 쓰기 시험이 해당 항목 실패로 잡아야 한다(시험이 실제로 가려내는지)
#   ① 조치 표 보호(ra_actions_guard)만 빼면 → E1·E5·E6(직접 수정 거부) 실패
#   ② 평가·조치 이력 보호까지 빼면 → F2·F3(확정 평가)·E8(이력 수정) 실패
self_test() {
  local label="$1"; shift
  local out
  out="$(psql_file < "$HERE/write-test.sql" 2>&1)"
  for item in "$@"; do
    if ! echo "$out" | grep -q "RA_WRITE_TEST_FAIL" || ! echo "$out" | grep -q "$item "; then
      ng "자기시험 $label: $item 이 실패로 잡히지 않음 :: $out"
      return
    fi
  done
  ok "자기시험 $label(잡음: $*)"
}
# ── 014 바인딩 표: 013 위에 적용 → 쓰기 시험 → 013 되돌리기는 014 가 있으면 멈춤 → 014 되돌리기 → 다시 적용 ──
if out="$(psql_file < "$MIG/014_risk_source_bindings.sql" 2>&1)"; then ok "014 적용"; else ng "014 적용: $out"; fi
b14="$(psql_cmd "select (select count(*) from pg_policies where tablename = 'ra_source_bindings')
  || '|' || (select count(*) from pg_constraint where contype = 'f' and conrelid = 'public.ra_source_bindings'::regclass and confdeltype = 'r')
  || '|' || (select relrowsecurity from pg_class where oid = 'public.ra_source_bindings'::regclass)")"
[ "$b14" = "1|3|true" ] && ok "014 점검 정책 1·restrict FK 3·RLS ($b14)" || ng "014 점검: $b14"
w14="$(psql_file < "$HERE/write-test-014.sql" 2>&1)"
echo "$w14" | grep -q "RA014_WRITE_TEST_PASS" && ok "014 쓰기 시험($(echo "$w14" | grep -o 'PASS [A-Z0-9a-z,]*'))" || ng "014 쓰기 시험: $w14"
d13="$(psql_file < "$ROOT/supabase/rollback/013_risk_assessment_ledger.down.sql" 2>&1)"
[ "$(psql_cmd "select to_regclass('public.ra_source_files') is not null")" = "t" ] && ok "014 가 있으면 013 되돌리기는 멈춘다" || ng "013 되돌리기가 014 를 두고 진행됨: $d13"
if out="$(psql_file < "$ROOT/supabase/rollback/014_risk_source_bindings.down.sql" 2>&1)"; then ok "014 되돌리기"; else ng "014 되돌리기: $out"; fi
if out="$(psql_file < "$MIG/014_risk_source_bindings.sql" 2>&1)"; then ok "014 다시 적용"; else ng "014 다시 적용: $out"; fi

# ── 015 이월 출처·확정 기록: 014 위에 적용 → 쓰기 시험 → 되돌리기 가드 → 되돌리기 → 다시 적용 → 자기시험 ──
if out="$(psql_file < "$MIG/015_risk_cycle_lifecycle.sql" 2>&1)"; then ok "015 적용"; else ng "015 적용: $out"; fi
c15="$(psql_cmd "select (select count(*) from information_schema.columns where table_name = 'ra_cycles' and column_name in ('confirm_quality','confirm_reason'))
  || '|' || (select count(*) from pg_constraint where conname = 'ra_assessments_carried_fk' and confdeltype = 'r')
  || '|' || (select count(*) from pg_trigger where tgname = 'ra_assessments_carry_check')
  || '|' || (select count(*) from pg_constraint where conname in ('ra_actions_status_check','ra_action_events_from_status_check','ra_action_events_to_status_check') and pg_get_constraintdef(oid) like '%on_hold%')")"
[ "$c15" = "2|1|1|3" ] && ok "015 점검 확정 칸 2·restrict FK 1·트리거 1·보류 상태 check 3 ($c15)" || ng "015 점검: $c15"
w15="$(psql_file < "$HERE/write-test-015.sql" 2>&1)"
echo "$w15" | grep -q "RA015_WRITE_TEST_PASS" && ok "015 쓰기 시험($(echo "$w15" | grep -o 'PASS [A-Z0-9a-z,]*'))" || ng "015 쓰기 시험: $w15"
w13again="$(psql_file < "$HERE/write-test.sql" 2>&1)"
echo "$w13again" | grep -q "RA_WRITE_TEST_PASS" && ok "015 위에서 013 쓰기 시험 그대로 통과" || ng "015 위 013 쓰기 시험: $w13again"
left15="$(psql_file -F '|' < "$HERE/leftover-check.sql" 2>&1)"
[ "$left15" = "0|0|0|0" ] && ok "015 쓰기 시험 뒤 남은 행 0 ($left15)" || ng "015 뒤 남은 행: $left15"
psql_cmd "insert into organizations (id, name) values ('00000000-0000-4000-8000-00000000c1de', 'RA015_ROLLBACK_GUARD');
          insert into sites (id, organization_id, name) values ('00000000-0000-4000-8000-00000000c1df', '00000000-0000-4000-8000-00000000c1de', 'RA015_ROLLBACK_GUARD');
          insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type, confirm_reason)
            values ('00000000-0000-4000-8000-00000000c1de', '00000000-0000-4000-8000-00000000c1df', '가드15', 'regular', '합성 사유');" > /dev/null
g15="$(psql_file < "$ROOT/supabase/rollback/015_risk_cycle_lifecycle.down.sql" 2>&1)"
echo "$g15" | grep -q "되돌리기 중단" && [ "$(psql_cmd "select count(*) from information_schema.columns where table_name = 'ra_cycles' and column_name = 'confirm_reason'")" = "1" ] \
  && ok "015 되돌리기 가드(확정 기록 있으면 중단, 칸 유지)" || ng "015 되돌리기 가드: $g15"
psql_cmd "delete from ra_cycles where cycle_label = '가드15';" > /dev/null
# 보류 조치가 있어도 되돌리기는 멈춘다(초안 회차 조치라 시험 뒤 지울 수 있다)
psql_cmd "insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type)
            values ('00000000-0000-4000-8000-00000000c1de', '00000000-0000-4000-8000-00000000c1df', '가드15보류', 'regular');
          insert into ra_assessments (organization_id, site_id, cycle_id, hazard_text)
            select organization_id, site_id, id, '합성' from ra_cycles where cycle_label = '가드15보류';
          insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure, status)
            select a.organization_id, a.site_id, a.cycle_id, a.id, '합성 대책', 'on_hold' from ra_assessments a join ra_cycles c on c.id = a.cycle_id where c.cycle_label = '가드15보류';" > /dev/null
g15h="$(psql_file < "$ROOT/supabase/rollback/015_risk_cycle_lifecycle.down.sql" 2>&1)"
echo "$g15h" | grep -q "보류(on_hold)" && [ "$(psql_cmd "select count(*) from ra_actions where status = 'on_hold'")" = "1" ] \
  && ok "015 되돌리기 가드(보류 조치 있으면 중단, 행 유지)" || ng "015 되돌리기 가드(보류): $g15h"
psql_cmd "delete from ra_actions where measure = '합성 대책' and status = 'on_hold';
          delete from ra_assessments where cycle_id in (select id from ra_cycles where cycle_label = '가드15보류');
          delete from ra_cycles where cycle_label = '가드15보류';
          delete from sites where name = 'RA015_ROLLBACK_GUARD'; delete from organizations where name = 'RA015_ROLLBACK_GUARD';" > /dev/null
if out="$(psql_file < "$ROOT/supabase/rollback/015_risk_cycle_lifecycle.down.sql" 2>&1)"; then ok "015 되돌리기"; else ng "015 되돌리기: $out"; fi
gone15="$(psql_cmd "select (select count(*) from information_schema.columns where column_name in ('confirm_quality','confirm_reason','carried_from_assessment_id'))
  || '|' || (select count(*) from pg_proc where proname = 'ra_check_carry') || '|' || (select count(*) from pg_constraint where conname = 'ra_assessments_site_scope_uq')
  || '|' || (select count(*) from pg_constraint where conname in ('ra_actions_status_check','ra_action_events_from_status_check','ra_action_events_to_status_check') and pg_get_constraintdef(oid) like '%on_hold%')
  || '|' || (select count(*) from pg_constraint where conname in ('ra_actions_status_check','ra_action_events_from_status_check','ra_action_events_to_status_check'))")"
[ "$gone15" = "0|0|0|0|3" ] && ok "015 되돌리기 뒤 015 객체 0·상태 check 5상태로 3개 ($gone15)" || ng "015 되돌리기 뒤 남음: $gone15"
# 되돌린 뒤에는 보류가 실제로 거부된다(013 check 로 복원됐는지 값으로 확인)
rej="$(psql_cmd "do \$\$ declare o uuid; s uuid; c uuid; a uuid; begin
  insert into organizations (name) values ('RA015_ONHOLD_REJECT') returning id into o;
  insert into sites (organization_id, name) values (o, 'RA015_ONHOLD_REJECT') returning id into s;
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (o, s, 'x', 'regular') returning id into c;
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_text) values (o, s, c, 'x') returning id into a;
  begin
    insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure, status) values (o, s, c, a, 'x', 'on_hold');
    raise exception using errcode = 'RA0FL', message = 'ONHOLD_ACCEPTED';
  exception when check_violation then null; end;
  raise exception using errcode = 'RA0OK', message = 'ONHOLD_REJECTED';
end \$\$;" 2>&1)"
echo "$rej" | grep -q "ONHOLD_REJECTED" && ok "되돌린 뒤 보류 상태는 거부" || ng "되돌린 뒤 보류: $rej"
if out="$(psql_file < "$MIG/015_risk_cycle_lifecycle.sql" 2>&1)"; then ok "015 다시 적용"; else ng "015 다시 적용: $out"; fi
self_test_015() {
  local out
  out="$(psql_file < "$HERE/write-test-015.sql" 2>&1)"
  for item in "$@"; do
    if ! echo "$out" | grep -q "RA015_WRITE_TEST_FAIL" || ! echo "$out" | grep -q "$item "; then
      ng "자기시험 015 이월 검사 제거: $item 이 실패로 잡히지 않음 :: $out"
      return
    fi
  done
  ok "자기시험 015 이월 검사 제거(잡음: $*)"
}
psql_cmd "drop trigger ra_assessments_carry_check on ra_assessments" > /dev/null
self_test_015 L2 L3 L4 L6
psql_cmd "create trigger ra_assessments_carry_check before insert or update on ra_assessments for each row execute function ra_check_carry()" > /dev/null

psql_cmd "drop trigger ra_actions_guard on ra_actions" > /dev/null
self_test "① 조치 보호 제거" E1 E5 E6
psql_cmd "drop trigger ra_assessments_guard on ra_assessments; drop trigger ra_action_events_guard on ra_action_events" > /dev/null
self_test "② 평가·이력 보호 제거" F2 F3 E8

echo "LOCAL_TEST_RESULT pass=$PASS fail=$FAIL"
[ "$FAIL" -eq 0 ]
