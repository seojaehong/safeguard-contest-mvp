# 013 위험성평가 원장 — 운영 적용·쓰기 시험 절차서

작성 2026-11-23 KST. **이 절차서의 어떤 단계도 아직 운영에서 실행하지 않았다.** 감독자(재홍님 또는 리드)가 자리에 있을 때만 돌린다.

- 대상 파일: `supabase/migrations/013_risk_assessment_ledger.sql`(ra_ 표 11개 + 트리거 + RLS, 한 트랜잭션)
- 되돌리기: `supabase/rollback/013_risk_assessment_ledger.down.sql`
- 실행기: `scripts/risk-v0/ledger/prod-apply.mjs`(Supabase Management API + 개인 액세스 토큰). **Supabase MCP 는 쓰지 않는다.**
- 로컬 사전 시험: `bash scripts/risk-v0/ledger/local-test.sh`(Docker `pgvector/pgvector:pg16`, 001~012 적용 후 013). 운영 전에 반드시 `LOCAL_TEST_RESULT … fail=0` 을 다시 확인한다.

## 0. 지키는 것

1. 프로젝트 ref 는 `--ref` 로 직접 준다. 기본값이 없다. 셸의 `SUPABASE_URL` 은 다른 프로젝트(labor_money)를 가리킨 적이 있어서 실행기가 읽지 않는다.
2. 토큰은 환경변수 `SUPABASE_ACCESS_TOKEN` 또는 `~/.claude/.env` 의 같은 이름 줄에서 읽는다. 화면·로그에 값을 찍지 않는다.
3. 쓰는 단계(`apply`·`write-test`·`rollback`)는 `--yes` 가 없으면 파일 크기와 해시만 보여 주고 끝난다.
4. 한 DB 에 쓰는 작업은 한 번에 하나다. 대량 적재·벡터 작업과 같은 시간에 돌리지 않는다(2026-11-01 Micro 컴퓨트 장애).
5. 단계마다 `rc=0` 을 본 뒤에 다음 단계로 간다. 하나라도 `rc≠0` 이면 멈추고 보고한다. 재시도하지 않는다.
6. **실행기는 운영 API 에 한 번도 붙어 본 적이 없다.** 가정한 것 = `database/query` 가 마지막 SELECT 를 행 배열(JSON)로 돌려준다, SQL 오류는 2xx 가 아닌 응답의 본문에 메시지(`RA_WRITE_TEST_PASS` 등)를 싣는다, `begin … commit` 여러 문장을 한 번에 받는다. 1단계 `preflight` 가 이 가정의 첫 실제 확인이다 — 출력 모양이 다르면 거기서 멈추고 실행기를 고친다.
7. 운영 `server_version` = 17.6(2026-11-23 리드 preflight). 로컬 시험은 Postgres 16.16 과 17(`RA_TEST_IMAGE=pgvector/pgvector:pg17 bash scripts/risk-v0/ledger/local-test.sh`) 둘 다에서 돌린다.

## 1. 사전 점검(읽기만)

```bash
cd <safeclaw 작업본>
env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_ANON_KEY \
  node scripts/risk-v0/ledger/prod-apply.mjs health    --ref <REF>
env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_ANON_KEY \
  node scripts/risk-v0/ledger/prod-apply.mjs preflight --ref <REF>
```

`preflight.sql` 은 SELECT 한 줄이다. 확인할 값:

| 칸 | 기대값 | 다르면 |
|---|---|---|
| `has_organizations`·`has_sites` | true | 대상 프로젝트가 틀렸다. 멈춘다 |
| `has_auth_uid`·`has_authenticated_role` | true | Supabase 프로젝트가 아니다. 멈춘다 |
| `existing_ra_objects`·`existing_ra_functions` | 0 | 옛 013 이나 다른 ra_ 객체가 있다. 사람이 먼저 본다 |
| `sites_dup_pairs` | 0 | (id 가 기본키라 0 이어야 한다) |
| `ok` | true | 위 중 하나가 어긋났다 |

`server_version`·`sites_rows` 는 기록만 한다.

## 2. 적용

```bash
env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_ANON_KEY \
  node scripts/risk-v0/ledger/prod-apply.mjs apply --ref <REF>          # 미리보기(해시 기록)
env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_ANON_KEY \
  node scripts/risk-v0/ledger/prod-apply.mjs apply --ref <REF> --yes    # 실제 적용
```

- 실행기가 같은 실행 안에서 사전 점검을 한 번 더 돌리고 `ok=true` 일 때만 013 을 보낸다.
- 013 은 `begin … commit` 한 트랜잭션이고 `lock_timeout 5s`·`statement_timeout 60s` 를 건다. `sites` 에 고유 색인 하나를 만들 때 잠금을 못 얻으면 전체가 되돌려진다(부분 적용 없음).
- 평문 `create table` 이라 같은 이름의 표가 있으면 오류로 멈춘다(조용히 건너뛰지 않는다).

## 3. 적용 후 점검(읽기만)

```bash
env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_ANON_KEY \
  node scripts/risk-v0/ledger/prod-apply.mjs postcheck --ref <REF>
```

기대값 = `tables_present 11 · rls_enabled 11 · policies 11 · triggers 23 · non_restrict_fks 0 · site_fks 11 · sites_index true · authenticated_can_select true · ok true`(로컬 실측과 같다). `authenticated_can_select` 가 false 면 Supabase 기본 권한이 꺼진 프로젝트다 — RLS 는 막고 있지만 화면에서 읽을 수 없으니 권한 부여 여부를 사람이 정한다.

## 4. 합성 조직 쓰기 시험

```bash
env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_ANON_KEY \
  node scripts/risk-v0/ledger/prod-apply.mjs write-test --ref <REF> --yes
```

`write-test.sql` 은 DO 블록 하나다. 합성 조직 2개(`RA013_WRITE_TEST_합성 A/B`)·사업장 2개를 만들고 아래를 시험한 뒤 **끝에서 반드시 예외를 던진다.** 그래서 트랜잭션 전체가 되돌려지고 운영에 행이 남지 않는다. 확정 회차를 만들기 때문에, 커밋되면 보존 트리거 때문에 3년간 지울 수 없게 된다 — 이 방식을 바꾸지 않는다.

| 항목 | 기대 |
|---|---|
| P1 같은 조직 연결 | 성공 |
| X1 조직 A + 사업장 B 회차 | 23503 `ra_cycles_site_fk` |
| X2 A 평가 → B 위험요인 | 23503 `ra_assessments_hazard_fk` |
| X3 A 조치 → B 회차 | 23503 `ra_actions_*_fk` |
| R1 사용자 A(authenticated) 로 B 조회·쓰기 | 0행 / 42501 |
| C1 위험요인 id 빈 행이 있는 회차 확정 | RA003 |
| D1 초안 수정 | 성공 |
| F1~F4 확정 회차·평가 수정, 평가 추가, 조치 계획 칸 수정 | RA001 |
| A1 확정 뒤 실시 후 공유·발행 파일 기록 | 성공 |
| E1·E5·E6 확정 조치의 상태·증빙 직접 수정(상태 되돌리기·증빙 삭제 포함) | RA001 |
| E2·E4·E7 `ra_action_events` 추가로 상태 변경(진행 → 증빙 제출 → 효과 확인) | 성공, 조치 칸 갱신 |
| E3 이전 상태가 현재 상태와 다른 이력 | RA005 |
| A2 증빙 없는 「증빙 제출」 이력 | 23514 `ra_actions_evidence_ck` |
| A2b 확인자·확인일 없는 「효과 확인」 이력 | 23514 `ra_action_events_effect_ck` |
| E8·E9 조치 이력 수정 / 보존 기한 안 삭제 | RA001 / RA002 |
| A3 확정 회차 공유 기록 수정 | RA001 |
| K1·K2 보존 기한 안 조치·회차 삭제 | RA002 |
| K3 보존 기한 | 완료일 + 1일 + 3년(1096~1097일 뒤) |
| K4 완료일 4년 전 확정 회차 삭제(자식부터) | 성공 |
| N1 ra 행이 있는 사업장 삭제 | 23503(restrict) |
| N2 ra FK 중 restrict 아닌 것 | 0 |
| T1 TRUNCATE | RA004 |

판정: 출력에 `WRITE_TEST=PASS` 와 `rc=0`. `WRITE_TEST=FAIL` 이면 실패 항목이 메시지에 있다. `UNKNOWN` 은 시험 자체가 깨진 것이다.

## 5. 정리 확인(읽기만)

```bash
env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_ANON_KEY \
  node scripts/risk-v0/ledger/prod-apply.mjs leftover --ref <REF>
```

기대 = `synthetic_orgs 0 · synthetic_sites 0`(ra_ 행 수도 0 이어야 한다 — 실사용 전이므로). 0 이 아니면 쓰기 시험이 커밋된 것이다. 합성 조직 이름(`RA013_WRITE_TEST_%`)으로 찾아 사람이 지운다. 확정 회차가 남았으면 보존 트리거가 삭제를 막는다 — 이 경우는 되돌리기와 같이 사람이 결정한다.

## 6. 되돌리기

```bash
env -u SUPABASE_URL -u SUPABASE_SERVICE_ROLE_KEY -u SUPABASE_ANON_KEY \
  node scripts/risk-v0/ledger/prod-apply.mjs rollback --ref <REF> --yes
```

- ra_ 표 어디에든 행이 하나라도 있으면 `RA009 되돌리기 중단` 으로 아무것도 지우지 않는다. 확정 회차는 법정 보존 기록(시행규칙 제37조의4②)이라 행이 있는 되돌리기는 사람 결정이다.
- 지우는 것은 013 이 만든 것뿐이다: ra_ 표 11개(자식부터), ra_ 함수 6개, `sites` 의 `ra_sites_org_id_uidx` 색인. `organizations`·`sites` 의 행과 칸은 건드리지 않는다.
- 되돌린 뒤 `preflight` 를 다시 돌려 `existing_ra_objects 0` 을 확인한다.

## 7. 적용 뒤 바뀌는 기존 동작

- ra_ 행이 있는 사업장·조직은 삭제가 막힌다(`organizations → sites` 는 cascade 이지만 `sites → ra_*` 가 restrict). 조직 탈퇴·사업장 삭제 화면이 있으면 오류 문구를 정해야 한다.
- `lib/commercial-required-tables.ts` 에는 ra_ 표를 넣지 않았다. 운영 준비 점검에 넣을지는 적용 뒤 정한다.

## 근거(2026-11-23 법제처 API 원문 대조)

- 산업안전보건법 시행규칙(시행 2026-08-01) 제37조의2(참여 방법), 제37조의3(공유 내용: 실시 전 일정 / 실시 후 결과), 제37조의4(기록 항목, ② 3년 보존)
- 사업장 위험성평가에 관한 지침(고용노동부고시 제2026-73호, 2026-11-04 전부개정) 제6조①(참여 단계 4종), 제17조①(공유 방법 7종)·②(신규·변경 근로자), 제21조①(보존 기산 = 개선대책 수립을 완료한 다음 날)
