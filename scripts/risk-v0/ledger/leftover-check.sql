-- 쓰기 시험 뒤 정리 확인(읽기 전용). 합성 조직·ra_ 행이 0 이어야 한다.
select
  (select count(*) from organizations where name like 'RA013_WRITE_TEST_%') as synthetic_orgs,
  (select count(*) from sites where name like 'RA013_WRITE_TEST_%') as synthetic_sites,
  (select count(*) from ra_cycles) as ra_cycles_rows,
  (select count(*) from ra_hazards) as ra_hazards_rows;
