-- 015 이월 출처·확정 기록 쓰기 시험(합성 조직 2개). 013·014 write-test 와 같은 방식.
-- ★ 끝에서 반드시 예외를 던진다 → 트랜잭션 전체가 되돌려져 행이 남지 않는다.
--   통과 = RA0OK 「RA015_WRITE_TEST_PASS …」 · 실패 = RA0FL 「RA015_WRITE_TEST_FAIL …」

do $ra015$
declare
  user_a constant uuid := '00000000-0000-4000-8000-0000000000aa';
  user_b constant uuid := '00000000-0000-4000-8000-0000000000bb';
  marker constant text := 'RA015_WRITE_TEST_합성';
  org_a uuid; org_b uuid; site_a uuid; site_b uuid;
  cyc_a1 uuid; cyc_a2 uuid; cyc_a3 uuid; cyc_b uuid; haz_a uuid; haz_a2 uuid; haz_b uuid;
  asm_a1 uuid; asm_a1b uuid; asm_b uuid; asm_draft uuid; act_draft uuid; act_conf uuid;
  passes text[] := '{}';
  fails text[] := '{}';
  st text;
begin
  insert into organizations (name, owner_id) values (marker || ' A', user_a) returning id into org_a;
  insert into organizations (name, owner_id) values (marker || ' B', user_b) returning id into org_b;
  insert into sites (organization_id, name) values (org_a, marker || ' 사업장 A') returning id into site_a;
  insert into sites (organization_id, name) values (org_b, marker || ' 사업장 B') returning id into site_b;
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (org_a, site_a, '1회차', 'regular') returning id into cyc_a1;
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (org_b, site_b, '1회차', 'regular') returning id into cyc_b;

  insert into ra_hazards (organization_id, site_id, issued_in_cycle_id) values (org_a, site_a, cyc_a1) returning id into haz_a;
  insert into ra_hazards (organization_id, site_id, issued_in_cycle_id) values (org_a, site_a, cyc_a1) returning id into haz_a2;
  insert into ra_hazards (organization_id, site_id, issued_in_cycle_id) values (org_b, site_b, cyc_b) returning id into haz_b;
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text) values (org_a, site_a, cyc_a1, haz_a, '합성 위험요인') returning id into asm_a1;
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text) values (org_a, site_a, cyc_a1, haz_a2, '합성 위험요인 2') returning id into asm_a1b;
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text) values (org_b, site_b, cyc_b, haz_b, '합성 B') returning id into asm_b;

  -- C1 확정: 품질 점검 결과·사유를 status 를 바꾸는 같은 UPDATE 에
  begin
    update ra_cycles set status = 'confirmed', measures_completed_on = date '2026-11-23',
      confirm_quality = '{"policy":"reason","summary":{"required":1,"warning":2}}', confirm_reason = '합성: 실시 시기 확인 중'
     where id = cyc_a1;
    passes := passes || 'C1'::text;
  exception when others then fails := fails || ('C1 ' || sqlerrm); end;

  -- C2 음성: 확정 뒤 사유 고치기
  begin
    update ra_cycles set confirm_reason = '나중에 바꾼 사유' where id = cyc_a1;
    fails := fails || 'C2 확정 뒤 사유 수정이 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'C2'::text; else fails := fails || ('C2 ' || st || ' ' || sqlerrm); end if;
  end;

  -- C3 음성: 빈 사유·배열 점검 결과
  begin
    update ra_cycles set confirm_reason = '   ' where id = cyc_b;
    fails := fails || 'C3 빈 사유가 통과함'::text;
  exception when check_violation then passes := passes || 'C3'::text; end;
  begin
    update ra_cycles set confirm_quality = '[]' where id = cyc_b;
    fails := fails || 'C3b 배열 점검 결과가 통과함'::text;
  exception when check_violation then passes := passes || 'C3b'::text; end;

  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type, previous_cycle_id) values (org_a, site_a, '2회차', 'ad_hoc', cyc_a1) returning id into cyc_a2;

  -- L1 양성: 확정 회차 행을 새 초안 회차로 이월(같은 위험요인 id)
  begin
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text, carried_from_assessment_id)
      values (org_a, site_a, cyc_a2, haz_a, '합성 위험요인', asm_a1);
    passes := passes || 'L1'::text;
  exception when others then fails := fails || ('L1 ' || sqlerrm); end;

  -- L2 음성: 위험요인 id 가 출처와 다름
  begin
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text, carried_from_assessment_id)
      values (org_a, site_a, cyc_a2, haz_a2, '합성', asm_a1);
    fails := fails || 'L2 다른 위험요인 id 이월이 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA006' then passes := passes || 'L2'::text; else fails := fails || ('L2 ' || st || ' ' || sqlerrm); end if;
  end;

  -- L3 음성: 초안 회차 행에서 이월
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_text) values (org_a, site_a, cyc_a2, '초안 행') returning id into asm_draft;
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (org_a, site_a, '3회차', 'ad_hoc') returning id into cyc_a3;
  begin
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_text, carried_from_assessment_id)
      values (org_a, site_a, cyc_a3, '합성', asm_draft);
    fails := fails || 'L3 초안 행에서 이월이 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA006' then passes := passes || 'L3'::text; else fails := fails || ('L3 ' || st || ' ' || sqlerrm); end if;
  end;

  -- L4 음성: 같은 회차의 행에서 이월
  begin
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_text, carried_from_assessment_id)
      values (org_a, site_a, cyc_a2, '합성', asm_draft);
    fails := fails || 'L4 같은 회차 이월이 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA006' then passes := passes || 'L4'::text; else fails := fails || ('L4 ' || st || ' ' || sqlerrm); end if;
  end;

  -- L5 음성: 다른 조직의 행에서 이월(복합 FK)
  begin
    insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, hazard_text, carried_from_assessment_id)
      values (org_a, site_a, cyc_a2, haz_a2, '합성', asm_b);
    fails := fails || 'L5 다른 조직 행 이월이 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = '23503' then passes := passes || 'L5'::text; else fails := fails || ('L5 ' || st || ' ' || sqlerrm); end if;
  end;

  -- L6 음성: 이월 행의 위험요인 id 를 나중에 바꾸기
  begin
    update ra_assessments set hazard_id = haz_a2 where cycle_id = cyc_a2 and carried_from_assessment_id = asm_a1;
    fails := fails || 'L6 이월 행 위험요인 id 변경이 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA006' then passes := passes || 'L6'::text; else fails := fails || ('L6 ' || st || ' ' || sqlerrm); end if;
  end;

  -- L7 양성: 이월 행에 원본 파일 앵커·원값을 붙이기(재업로드 병합 경로)
  begin
    update ra_assessments set anchor_sha256 = repeat('c', 64), anchor_sheet = '시트', anchor_row = 6, raw_values = '{"extra":{}}'
     where cycle_id = cyc_a2 and carried_from_assessment_id = asm_a1;
    passes := passes || 'L7'::text;
  exception when others then fails := fails || ('L7 ' || sqlerrm); end;

  -- H1 양성: 초안 회차 조치 예정 → 보류(이력 한 줄 → 트리거가 현재 상태 갱신)
  begin
    insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure) values (org_a, site_a, cyc_a2, asm_draft, '합성 대책') returning id into act_draft;
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status) values (org_a, site_a, cyc_a2, act_draft, 'planned', 'on_hold');
    select status into st from ra_actions where id = act_draft;
    if st = 'on_hold' then passes := passes || 'H1'::text; else fails := fails || ('H1 상태 ' || st); end if;
  exception when others then fails := fails || ('H1 ' || sqlerrm); end;

  -- H2 양성: 보류 → 진행(착수일이 찍힌다)
  begin
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status) values (org_a, site_a, cyc_a2, act_draft, 'on_hold', 'in_progress');
    if (select status = 'in_progress' and started_on is not null from ra_actions where id = act_draft) then passes := passes || 'H2'::text; else fails := fails || 'H2 진행·착수일 아님'::text; end if;
  exception when others then fails := fails || ('H2 ' || sqlerrm); end;

  -- H3 양성: 확정 회차 조치도 이력으로 보류(직접 UPDATE 는 013 이 막는다)
  begin
    insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure) values (org_a, site_a, cyc_a1, asm_a1, '합성 확정 회차 대책') returning id into act_conf;
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status) values (org_a, site_a, cyc_a1, act_conf, 'planned', 'on_hold');
    if (select status from ra_actions where id = act_conf) = 'on_hold' then passes := passes || 'H3'::text; else fails := fails || 'H3 확정 회차 보류 안 됨'::text; end if;
  exception when others then fails := fails || ('H3 ' || sqlerrm); end;

  -- H4 음성: 모르는 상태(조치·이력 모두)
  begin
    insert into ra_actions (organization_id, site_id, cycle_id, assessment_id, measure, status) values (org_a, site_a, cyc_a2, asm_draft, '합성', 'paused');
    fails := fails || 'H4 모르는 조치 상태가 통과함'::text;
  exception when check_violation then passes := passes || 'H4'::text; end;
  begin
    insert into ra_action_events (organization_id, site_id, cycle_id, action_id, from_status, to_status) values (org_a, site_a, cyc_a2, act_draft, 'in_progress', 'paused');
    fails := fails || 'H4b 모르는 이력 상태가 통과함'::text;
  exception when check_violation then passes := passes || 'H4b'::text; end;

  if cardinality(fails) = 0 then
    raise exception using errcode = 'RA0OK', message = 'RA015_WRITE_TEST_PASS ' || array_to_string(passes, ',');
  end if;
  raise exception using errcode = 'RA0FL', message = 'RA015_WRITE_TEST_FAIL ' || array_to_string(fails, ' | ') || ' || pass=' || array_to_string(passes, ',');
end;
$ra015$;
