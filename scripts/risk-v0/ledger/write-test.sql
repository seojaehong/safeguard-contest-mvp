-- 013 원장 쓰기 시험(합성 조직 2개). 로컬 하네스와 운영 런북이 같은 파일을 쓴다.
--
-- ★ 이 블록은 끝에서 반드시 예외를 던진다 → 트랜잭션 전체가 되돌려져 운영에 행이 남지 않는다.
--   통과 = 오류 코드 RA0OK, 메시지 「RA_WRITE_TEST_PASS …」
--   실패 = 오류 코드 RA0FL, 메시지 「RA_WRITE_TEST_FAIL …」(실패 항목 목록)
--   그 밖의 오류 = 시험 자체가 깨졌다(판정 불가).
-- 실행 주체: postgres(운영 Management API·로컬 psql). RLS 시험은 블록 안에서 authenticated 로 바꿔 돈다.

do $ra_write_test$
declare
  user_a constant uuid := '00000000-0000-4000-8000-0000000000aa';
  user_b constant uuid := '00000000-0000-4000-8000-0000000000bb';
  marker constant text := 'RA013_WRITE_TEST_합성';
  sha_a constant text := repeat('a', 64);
  sha_b constant text := repeat('b', 64);
  org_a uuid; org_b uuid; site_a uuid; site_b uuid;
  cyc_a uuid; cyc_b uuid; cyc_old uuid; cyc_draft uuid;
  haz_a uuid; haz_b uuid; haz_old uuid;
  asm_a uuid; asm_old uuid; act_a uuid;
  passes text[] := '{}';
  fails text[] := '{}';
  st text; cn text; n bigint;
begin
  -- ── 준비(postgres) ──
  insert into organizations (name, owner_id) values (marker || ' A', user_a) returning id into org_a;
  insert into organizations (name, owner_id) values (marker || ' B', user_b) returning id into org_b;
  insert into sites (organization_id, name) values (org_a, marker || ' 사업장 A') returning id into site_a;
  insert into sites (organization_id, name) values (org_b, marker || ' 사업장 B') returning id into site_b;

  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type)
    values (org_a, site_a, '2026 정기', 'regular') returning id into cyc_a;
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type)
    values (org_b, site_b, '2026 정기', 'regular') returning id into cyc_b;
  insert into ra_hazards (organization_id, site_id, display_no, issued_in_cycle_id)
    values (org_a, site_a, 'A-1', cyc_a) returning id into haz_a;
  insert into ra_hazards (organization_id, site_id, display_no, issued_in_cycle_id)
    values (org_b, site_b, 'B-1', cyc_b) returning id into haz_b;

  -- ── P1 양성: 같은 조직 연결은 된다 ──
  begin
    insert into ra_source_files (organization_id, site_id, cycle_id, sha256, file_name, storage_path, file_format, size_bytes)
      values (org_a, site_a, cyc_a, sha_a, '평가표.xlsx', 'test/a.xlsx', 'xlsx', 10);
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, anchor_sha256, anchor_sheet, anchor_row, hazard_text, raw_values)
      values (org_a, site_a, cyc_a, haz_a, sha_a, '평가표', 5, '사다리 작업 중 추락', '{"likelihood":"상"}')
      returning id into asm_a;
    insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure)
      values (org_a, site_a, cyc_a, asm_a, '이동식 비계로 대체') returning id into act_a;
    passes := passes || 'P1 같은 조직 연결'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = constraint_name;
    fails := fails || format('P1 같은 조직 연결 실패 %s %s', st, cn);
  end;

  -- ── X1 교차 조직: 조직 A + 사업장 B ──
  begin
    insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (org_a, site_b, '교차', 'regular');
    fails := fails || 'X1 조직A+사업장B 회차가 들어감'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = constraint_name;
    if st = '23503' and cn = 'ra_cycles_site_fk' then passes := passes || 'X1 조직A+사업장B 거부'::text;
    else fails := fails || format('X1 예상 23503/ra_cycles_site_fk, 실제 %s %s', st, cn); end if;
  end;

  -- ── X2 교차 조직: A 평가가 B 위험요인을 가리킴 ──
  begin
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text)
      values (org_a, site_a, cyc_a, haz_b, '남의 위험요인');
    fails := fails || 'X2 남의 위험요인 연결이 들어감'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = constraint_name;
    if st = '23503' and cn = 'ra_assessments_hazard_fk' then passes := passes || 'X2 남의 위험요인 거부'::text;
    else fails := fails || format('X2 예상 23503/ra_assessments_hazard_fk, 실제 %s %s', st, cn); end if;
  end;

  -- ── X3 교차 조직: A 조치가 B 회차를 가리킴 ──
  begin
    insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure)
      values (org_a, site_a, cyc_b, asm_a, '교차');
    fails := fails || 'X3 남의 회차 조치가 들어감'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = constraint_name;
    if st = '23503' and cn in ('ra_actions_cycle_fk','ra_actions_assessment_fk') then passes := passes || 'X3 남의 회차 조치 거부'::text;
    else fails := fails || format('X3 예상 23503/ra_actions_cycle_fk, 실제 %s %s', st, cn); end if;
  end;

  -- ── R1 RLS: 사용자 A 는 B 를 못 보고 못 쓴다 ──
  begin
    perform set_config('request.jwt.claim.sub', user_a::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', user_a, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into n from ra_cycles where organization_id = org_b;
    if n = 0 then passes := passes || 'R1a A가 B 회차 0행'::text; else fails := fails || format('R1a A가 B 회차 %s행을 봄', n); end if;
    select count(*) into n from ra_cycles where organization_id = org_a;
    if n = 1 then passes := passes || 'R1b A가 자기 회차 1행'::text; else fails := fails || format('R1b A 자기 회차 %s행', n); end if;
    begin
      insert into ra_participation (organization_id, site_id, cycle_id, stage, method, held_at, participant_count)
        values (org_b, site_b, cyc_b, 'hazard_identification', 'site_walkthrough', now(), 3);
      fails := fails || 'R1c A가 B에 씀'::text;
    exception when others then
      get stacked diagnostics st = returned_sqlstate;
      if st = '42501' then passes := passes || 'R1c A의 B 쓰기 42501'::text;
      else fails := fails || format('R1c 예상 42501, 실제 %s', st); end if;
    end;
    execute 'reset role';
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = message_text;
    fails := fails || format('R1 시험 오류 %s %s', st, cn);
    execute 'reset role';
  end;

  -- ── C1 확정 조건: hazard_id 빈 평가 행이 있으면 확정 거부 ──
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type, measures_completed_on)
    values (org_a, site_a, '2026 수시', 'ad_hoc', current_date) returning id into cyc_draft;
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_text) values (org_a, site_a, cyc_draft, '미연결 행');
  begin
    update ra_cycles set status = 'confirmed' where id = cyc_draft;
    fails := fails || 'C1 미연결 행 있는 확정이 됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA003' then passes := passes || 'C1 미연결 행 확정 거부'::text; else fails := fails || format('C1 예상 RA003, 실제 %s', st); end if;
  end;

  -- ── D1 양성: 초안 수정은 된다 ──
  begin
    update ra_assessments set hazard_text = '사다리 작업 중 추락(수정)' where id = asm_a;
    passes := passes || 'D1 초안 수정 됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    fails := fails || format('D1 초안 수정 실패 %s', st);
  end;

  -- 회차 A 확정(완료일 = 오늘 → 보존 기한 = 오늘+1일+3년)
  begin
    update ra_cycles set status = 'confirmed', measures_completed_on = current_date where id = cyc_a;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = message_text;
    raise exception using errcode = 'RA0FL',
      message = format('RA_WRITE_TEST_FAIL 준비(회차 A 확정) %s %s :: %s', st, cn, array_to_string(fails, ' | '));
  end;

  -- ── F1~F4 확정 후 수정 거부 ──
  begin
    update ra_cycles set person_in_charge = '바꿈' where id = cyc_a;
    fails := fails || 'F1 확정 회차 수정됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'F1 확정 회차 수정 거부'::text; else fails := fails || format('F1 예상 RA001, 실제 %s', st); end if;
  end;
  begin
    update ra_assessments set acceptable = 'acceptable' where id = asm_a;
    fails := fails || 'F2 확정 평가 수정됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'F2 확정 평가 수정 거부'::text; else fails := fails || format('F2 예상 RA001, 실제 %s', st); end if;
  end;
  begin
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_text) values (org_a, site_a, cyc_a, '확정 뒤 추가');
    fails := fails || 'F3 확정 회차에 평가 추가됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'F3 확정 회차 평가 추가 거부'::text; else fails := fails || format('F3 예상 RA001, 실제 %s', st); end if;
  end;
  begin
    update ra_actions set measure = '다른 대책' where id = act_a;
    fails := fails || 'F4 확정 조치 대책 문구 수정됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'F4 확정 조치 계획 칸 수정 거부'::text; else fails := fails || format('F4 예상 RA001, 실제 %s', st); end if;
  end;

  -- ── A1·A3 확정 뒤 허용되는 기록: 실시 후 공유·발행 파일(추가만) ──
  begin
    insert into ra_sharing (organization_id, site_id, cycle_id, timing, method, shared_at, audience)
      values (org_a, site_a, cyc_a, 'after', 'periodic_meeting', now(), '생산 1팀');
    insert into ra_artifacts (organization_id, site_id, cycle_id, kind, edition, sha256, storage_path)
      values (org_a, site_a, cyc_a, 'workbook', 'final', sha_b, 'test/out.xlsx');
    passes := passes || 'A1 확정 뒤 공유·발행 기록 됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = message_text;
    fails := fails || format('A1 확정 뒤 기록 실패 %s %s', st, cn);
  end;

  -- ── E1~E9 확정 회차 조치 = 이력(ra_action_events) 추가로만 상태 변경 ──
  begin
    update ra_actions set status = 'in_progress' where id = act_a;
    fails := fails || 'E1 확정 조치 상태 직접 수정됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'E1 확정 조치 상태 직접 수정 거부'::text; else fails := fails || format('E1 예상 RA001, 실제 %s', st); end if;
  end;
  begin
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status)
      values (org_a, site_a, cyc_a, act_a, 'planned', 'in_progress');
    select count(*) into n from ra_actions where id = act_a and status = 'in_progress' and started_on is not null;
    if n = 1 then passes := passes || 'E2 이력 추가로 상태 변경 됨(진행·착수일)'::text;
    else fails := fails || 'E2 이력은 들어갔지만 조치 상태가 안 바뀜'::text; end if;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = message_text;
    fails := fails || format('E2 이력으로 상태 변경 실패 %s %s', st, cn);
  end;
  begin
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status)
      values (org_a, site_a, cyc_a, act_a, 'planned', 'evidence_submitted');
    fails := fails || 'E3 낡은 이전 상태로 이력이 들어감'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA005' then passes := passes || 'E3 이전 상태 불일치 거부'::text; else fails := fails || format('E3 예상 RA005, 실제 %s', st); end if;
  end;
  begin
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status)
      values (org_a, site_a, cyc_a, act_a, 'in_progress', 'evidence_submitted');
    fails := fails || 'A2 증빙 없이 증빙 제출 상태가 됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = constraint_name;
    if st = '23514' and cn = 'ra_actions_evidence_ck' then passes := passes || 'A2 증빙 없는 증빙 제출 거부'::text;
    else fails := fails || format('A2 예상 23514/ra_actions_evidence_ck, 실제 %s %s', st, cn); end if;
  end;
  begin
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status, evidence_refs)
      values (org_a, site_a, cyc_a, act_a, 'in_progress', 'evidence_submitted', '["test/photo.jpg"]');
    passes := passes || 'E4 증빙 붙인 이력으로 증빙 제출 됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = message_text;
    fails := fails || format('E4 증빙 제출 이력 실패 %s %s', st, cn);
  end;
  begin
    update ra_actions set evidence_refs = '[]'::jsonb where id = act_a;
    fails := fails || 'E5 확정 조치 증빙 삭제됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'E5 증빙 삭제(직접 수정) 거부'::text; else fails := fails || format('E5 예상 RA001, 실제 %s', st); end if;
  end;
  begin
    update ra_actions set status = 'planned' where id = act_a;
    fails := fails || 'E6 확정 조치 상태 되돌리기(직접 수정)됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'E6 상태 되돌리기(직접 수정) 거부'::text; else fails := fails || format('E6 예상 RA001, 실제 %s', st); end if;
  end;
  begin
    -- 완료일 글자·증빙만으로는 효과 확인이 되지 않는다 — 확인자·확인일 필수
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status)
      values (org_a, site_a, cyc_a, act_a, 'evidence_submitted', 'effect_verified');
    fails := fails || 'A2b 확인자 없이 효과 확인됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = constraint_name;
    if st = '23514' and cn = 'ra_action_events_effect_ck' then passes := passes || 'A2b 확인자 없는 효과 확인 거부'::text;
    else fails := fails || format('A2b 예상 23514/ra_action_events_effect_ck, 실제 %s %s', st, cn); end if;
  end;
  begin
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status, checked_by, checked_on)
      values (org_a, site_a, cyc_a, act_a, 'evidence_submitted', 'effect_verified', '안전관리자', current_date);
    select count(*) into n from ra_actions
     where id = act_a and status = 'effect_verified' and effect_checked_by = '안전관리자'
       and evidence_refs = '["test/photo.jpg"]'::jsonb;
    if n = 1 then passes := passes || 'E7 확인자 있는 이력으로 효과 확인 됨(증빙 유지)'::text;
    else fails := fails || 'E7 효과 확인 이력 뒤 조치 칸이 기대와 다름'::text; end if;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = message_text;
    fails := fails || format('E7 효과 확인 이력 실패 %s %s', st, cn);
  end;
  begin
    update ra_action_events set note = '고침' where action_id = act_a;
    fails := fails || 'E8 조치 이력 수정됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'E8 조치 이력 수정 거부'::text; else fails := fails || format('E8 예상 RA001, 실제 %s', st); end if;
  end;
  begin
    delete from ra_action_events where action_id = act_a;
    fails := fails || 'E9 보존 기한 안 조치 이력 삭제됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA002' then passes := passes || 'E9 보존 기한 안 조치 이력 삭제 거부'::text; else fails := fails || format('E9 예상 RA002, 실제 %s', st); end if;
  end;
  begin
    update ra_sharing set audience = '바꿈' where cycle_id = cyc_a;
    fails := fails || 'A3 확정 회차 공유 기록 수정됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'A3 확정 회차 공유 수정 거부'::text; else fails := fails || format('A3 예상 RA001, 실제 %s', st); end if;
  end;

  -- ── K1~K3 보존 기한 안 삭제 거부 ──
  begin
    delete from ra_actions where id = act_a;
    fails := fails || 'K1 보존 기한 안 조치 삭제됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA002' then passes := passes || 'K1 보존 기한 안 조치 삭제 거부'::text; else fails := fails || format('K1 예상 RA002, 실제 %s', st); end if;
  end;
  begin
    delete from ra_cycles where id = cyc_a;
    fails := fails || 'K2 보존 기한 안 회차 삭제됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA002' then passes := passes || 'K2 보존 기한 안 회차 삭제 거부'::text; else fails := fails || format('K2 예상 RA002, 실제 %s', st); end if;
  end;
  begin
    select retention_until - current_date into n from ra_cycles where id = cyc_a;
    -- 오늘 + 1일 + 3년 = 1096 또는 1097일(윤년 포함 여부)
    if n between 1096 and 1097 then passes := passes || 'K3 보존 기한 = 완료일+1일+3년'::text;
    else fails := fails || format('K3 보존 기한까지 %s일', n); end if;
  end;

  -- ── K4 양성: 완료일이 4년 전인 확정 회차는 자식부터 지울 수 있다 ──
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type, measures_completed_on)
    values (org_a, site_a, '2022 정기', 'regular', (current_date - interval '4 years')::date) returning id into cyc_old;
  insert into ra_hazards (organization_id, site_id, display_no, issued_in_cycle_id)
    values (org_a, site_a, 'OLD-1', cyc_old) returning id into haz_old;
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text)
    values (org_a, site_a, cyc_old, haz_old, '옛 위험요인') returning id into asm_old;
  insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure)
    values (org_a, site_a, cyc_old, asm_old, '옛 대책') returning id into act_a;
  insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status)
    values (org_a, site_a, cyc_old, act_a, 'planned', 'in_progress');
  update ra_cycles set status = 'confirmed' where id = cyc_old;
  begin
    delete from ra_action_events where cycle_id = cyc_old;
    delete from ra_actions where cycle_id = cyc_old;
    delete from ra_assessments where id = asm_old;
    delete from ra_hazards where id = haz_old;
    delete from ra_cycles where id = cyc_old;
    passes := passes || 'K4 보존 기한 지난 회차 삭제 됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = message_text;
    fails := fails || format('K4 보존 기한 지난 삭제 실패 %s %s', st, cn);
  end;

  -- ── N1·N2 cascade 없음 ──
  begin
    delete from sites where id = site_b;
    fails := fails || 'N1 ra 행 있는 사업장이 지워짐(cascade)'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate, cn = constraint_name;
    if st = '23503' then passes := passes || format('N1 사업장 삭제 restrict(%s)', cn);
    else fails := fails || format('N1 예상 23503, 실제 %s %s', st, cn); end if;
  end;
  select count(*) into n
    from pg_constraint
   where contype = 'f' and conrelid::regclass::text like 'ra\_%' and confdeltype <> 'r';
  if n = 0 then passes := passes || 'N2 ra FK 전부 on delete restrict'::text;
  else fails := fails || format('N2 restrict 아닌 ra FK %s개', n); end if;

  -- ── T1 TRUNCATE 금지 ──
  begin
    truncate ra_decisions;
    fails := fails || 'T1 TRUNCATE 됨'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA004' then passes := passes || 'T1 TRUNCATE 거부'::text; else fails := fails || format('T1 예상 RA004, 실제 %s', st); end if;
  end;

  -- ── 판정: 어느 쪽이든 예외로 끝나 전부 되돌려진다 ──
  if coalesce(array_length(fails, 1), 0) > 0 then
    raise exception using errcode = 'RA0FL',
      message = format('RA_WRITE_TEST_FAIL fail=%s pass=%s :: %s', array_length(fails, 1), coalesce(array_length(passes, 1), 0), array_to_string(fails, ' | '));
  end if;
  raise exception using errcode = 'RA0OK',
    message = format('RA_WRITE_TEST_PASS pass=%s :: %s', array_length(passes, 1), array_to_string(passes, ' | '));
end;
$ra_write_test$;
