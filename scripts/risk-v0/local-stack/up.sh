#!/usr/bin/env bash
# 로컬 E2E 스택(시험 전용, 운영과 무관) — Docker Postgres 16 + PostgREST + 마이그레이션 001~015 + 합성 시드.
# 게이트웨이(gateway.mjs)·작업자·next dev 는 따로 띄운다(README). 끝에 artifacts/risk-ledger-local/stack.env 를 쓴다.
# 사용: bash scripts/risk-v0/local-stack/up.sh   · 내리기: bash scripts/risk-v0/local-stack/down.sh
set -u
export MSYS_NO_PATHCONV=1
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
HERE="$ROOT/scripts/risk-v0/local-stack"
MIG="$ROOT/supabase/migrations"
STATE="$ROOT/artifacts/risk-ledger-local"
SECRET="local-only-jwt-secret-0123456789abcdef"
NET=ra-local-net
DB=ra-local-db
REST=ra-local-rest
mkdir -p "$STATE/storage"

docker network create "$NET" > /dev/null 2>&1
docker rm -f "$DB" "$REST" > /dev/null 2>&1
docker run -d --name "$DB" --network "$NET" -p 54329:5432 -e POSTGRES_PASSWORD=local-only pgvector/pgvector:pg16 > /dev/null || { echo "db 실패"; exit 2; }
psql_file() { docker exec -i "$DB" psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -q -t -A "$@"; }
for _ in $(seq 1 60); do docker exec "$DB" pg_isready -U postgres -q > /dev/null 2>&1 && psql_file -c "select 1" > /dev/null 2>&1 && break; sleep 1; done

psql_file < "$ROOT/supabase/tests/local/00_supabase_shim.sql" > /dev/null || { echo "shim 실패"; exit 2; }
for f in "$MIG"/0*.sql; do
  case "$(basename "$f")" in 013_*|014_*|015_*) continue ;; esac
  psql_file < "$f" > /dev/null 2>&1 || { echo "적용 실패 $(basename "$f")"; exit 2; }
done
psql_file < "$MIG/013_risk_assessment_ledger.sql" > /dev/null || { echo "013 실패"; exit 2; }
psql_file < "$MIG/014_risk_source_bindings.sql" > /dev/null || { echo "014 실패"; exit 2; }
psql_file < "$MIG/015_risk_cycle_lifecycle.sql" > /dev/null || { echo "015 실패"; exit 2; }
psql_file < "$HERE/seed.sql" > /dev/null || { echo "seed 실패"; exit 2; }

docker run -d --name "$REST" --network "$NET" -p 54330:3000 \
  -e PGRST_DB_URI="postgres://authenticator:local-only@$DB:5432/postgres" -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SECRET" postgrest/postgrest:v12.2.3 > /dev/null || { echo "postgrest 실패"; exit 2; }
for _ in $(seq 1 30); do curl -sf http://127.0.0.1:54330/ > /dev/null && break; sleep 1; done

{
  echo "JWT_SECRET=$SECRET"
  (cd "$HERE" && node keys.mjs "$SECRET")
} > "$STATE/stack.env"
echo "STACK_UP db=54329 rest=54330 env=$STATE/stack.env tables=$(psql_file -c "select count(*) from pg_class where relname like 'ra\_%' and relkind = 'r'")"
