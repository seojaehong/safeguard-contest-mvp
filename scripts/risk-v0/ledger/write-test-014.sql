-- 014 ra_source_bindings 쓰기 시험(합성 조직 2개). 013 write-test.sql 과 같은 방식.
-- ★ 끝에서 반드시 예외를 던진다 → 트랜잭션 전체가 되돌려져 행이 남지 않는다.
--   통과 = RA0OK 「RA014_WRITE_TEST_PASS …」 · 실패 = RA0FL 「RA014_WRITE_TEST_FAIL …」

do $ra014$
declare
  user_a constant uuid := '00000000-0000-4000-8000-0000000000aa';
  user_b constant uuid := '00000000-0000-4000-8000-0000000000bb';
  marker constant text := 'RA014_WRITE_TEST_합성';
  org_a uuid; org_b uuid; site_a uuid; site_b uuid;
  cyc_a uuid; cyc_b uuid; src_a uuid; src_b uuid; haz_a uuid; bind_a uuid;
  passes text[] := '{}';
  fails text[] := '{}';
  st text; n bigint;
  cols constant jsonb := '[{"col":"D","header":"유해위험요인","target":"field:hazard"}]';
begin
  insert into organizations (name, owner_id) values (marker || ' A', user_a) returning id into org_a;
  insert into organizations (name, owner_id) values (marker || ' B', user_b) returning id into org_b;
  insert into sites (organization_id, name) values (org_a, marker || ' 사업장 A') returning id into site_a;
  insert into sites (organization_id, name) values (org_b, marker || ' 사업장 B') returning id into site_b;
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (org_a, site_a, '정기', 'regular') returning id into cyc_a;
  insert into ra_cycles (organization_id, site_id, cycle_label, assessment_type) values (org_b, site_b, '정기', 'regular') returning id into cyc_b;
  insert into ra_source_files (organization_id, site_id, cycle_id, sha256, file_name, storage_path, file_format, size_bytes)
    values (org_a, site_a, cyc_a, repeat('a', 64), 'a.xlsx', 'p/a', 'xlsx', 1) returning id into src_a;
  insert into ra_source_files (organization_id, site_id, cycle_id, sha256, file_name, storage_path, file_format, size_bytes)
    values (org_b, site_b, cyc_b, repeat('b', 64), 'b.xlsx', 'p/b', 'xlsx', 1) returning id into src_b;

  -- B1 양성: 같은 조직·회차·파일
  begin
    insert into ra_source_bindings (organization_id, site_id, cycle_id, source_file_id, sheet_name, header_rows, data_start_row, data_end_row, columns, sheet_decisions, row_classification)
      values (org_a, site_a, cyc_a, src_a, '시트', '{4,5}', 6, 29, cols, '[]', '{}') returning id into bind_a;
    passes := passes || 'B1'::text;
  exception when others then fails := fails || ('B1 ' || sqlerrm); end;

  -- B2 음성: 다른 조직의 원본 파일에 연결(복합 FK)
  begin
    insert into ra_source_bindings (organization_id, site_id, cycle_id, source_file_id, sheet_name, header_rows, data_start_row, data_end_row, columns, sheet_decisions, row_classification)
      values (org_a, site_a, cyc_a, src_b, '시트', '{4}', 5, 9, cols, '[]', '{}');
    fails := fails || 'B2 다른 조직 파일 연결이 통과함'::text;
  exception when foreign_key_violation then passes := passes || 'B2'::text; end;

  -- B3 음성: 같은 파일·같은 시트 두 번
  begin
    insert into ra_source_bindings (organization_id, site_id, cycle_id, source_file_id, sheet_name, header_rows, data_start_row, data_end_row, columns, sheet_decisions, row_classification)
      values (org_a, site_a, cyc_a, src_a, '시트', '{4}', 5, 9, cols, '[]', '{}');
    fails := fails || 'B3 같은 시트 두 번이 통과함'::text;
  exception when unique_violation then passes := passes || 'B3'::text; end;

  -- B4 음성: 열 목록이 비었음·자료 끝 < 시작
  begin
    insert into ra_source_bindings (organization_id, site_id, cycle_id, source_file_id, sheet_name, header_rows, data_start_row, data_end_row, columns, sheet_decisions, row_classification)
      values (org_a, site_a, cyc_a, src_a, '시트2', '{4}', 9, 5, '[]', '[]', '{}');
    fails := fails || 'B4 빈 열·뒤집힌 범위가 통과함'::text;
  exception when check_violation then passes := passes || 'B4'::text; end;

  -- 확정: 평가 행 1개 + 위험요인 발급
  insert into ra_hazards (organization_id, site_id, issued_in_cycle_id) values (org_a, site_a, cyc_a) returning id into haz_a;
  insert into ra_assessments (organization_id, site_id, cycle_id, hazard_id, source_file_id, anchor_sha256, anchor_sheet, anchor_row, hazard_text)
    values (org_a, site_a, cyc_a, haz_a, src_a, repeat('a', 64), '시트', 6, '합성 위험요인');
  update ra_cycles set status = 'confirmed', measures_completed_on = date '2026-11-23' where id = cyc_a;

  -- B5 음성: 확정 회차 바인딩 수정
  begin
    update ra_source_bindings set data_end_row = 30 where id = bind_a;
    fails := fails || 'B5 확정 회차 바인딩 수정이 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'B5'::text; else fails := fails || ('B5 ' || st || ' ' || sqlerrm); end if;
  end;

  -- B6 음성: 확정 회차에 바인딩 추가
  begin
    insert into ra_source_bindings (organization_id, site_id, cycle_id, source_file_id, sheet_name, header_rows, data_start_row, data_end_row, columns, sheet_decisions, row_classification)
      values (org_a, site_a, cyc_a, src_a, '다른 시트', '{1}', 2, 3, cols, '[]', '{}');
    fails := fails || 'B6 확정 회차 바인딩 추가가 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA001' then passes := passes || 'B6'::text; else fails := fails || ('B6 ' || st || ' ' || sqlerrm); end if;
  end;

  -- B7 음성: 보존 기한 전 삭제
  begin
    delete from ra_source_bindings where id = bind_a;
    fails := fails || 'B7 보존 기한 전 삭제가 통과함'::text;
  exception when others then
    get stacked diagnostics st = returned_sqlstate;
    if st = 'RA002' then passes := passes || 'B7'::text; else fails := fails || ('B7 ' || st || ' ' || sqlerrm); end if;
  end;

  -- B8 RLS: 다른 조직 소유자는 못 본다, 자기 조직 소유자는 본다
  perform set_config('request.jwt.claim.sub', user_b::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', user_b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from ra_source_bindings where id = bind_a;
  execute 'reset role';
  if n = 0 then passes := passes || 'B8a'::text; else fails := fails || 'B8a 다른 조직이 바인딩을 봄'::text; end if;
  perform set_config('request.jwt.claim.sub', user_a::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', user_a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from ra_source_bindings where id = bind_a;
  execute 'reset role';
  if n = 1 then passes := passes || 'B8b'::text; else fails := fails || 'B8b 자기 조직이 바인딩을 못 봄'::text; end if;

  if cardinality(fails) = 0 then
    raise exception using errcode = 'RA0OK', message = 'RA014_WRITE_TEST_PASS ' || array_to_string(passes, ',');
  end if;
  raise exception using errcode = 'RA0FL', message = 'RA014_WRITE_TEST_FAIL ' || array_to_string(fails, ' | ') || ' || pass=' || array_to_string(passes, ',');
end;
$ra014$;
