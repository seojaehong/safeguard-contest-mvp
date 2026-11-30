import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 015 글자 검사. 실제 적용·쓰기 시험·되돌리기·자기시험은 scripts/risk-v0/ledger/local-test.sh(Docker Postgres 16).
const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/gu, "\n").replace(/--[^\n]*/gu, "");
const sql = read("supabase/migrations/015_risk_cycle_lifecycle.sql");
const down = read("supabase/rollback/015_risk_cycle_lifecycle.down.sql");

describe("migration 015 — 이월 출처·확정 기록(운영 미적용)", () => {
  it("한 트랜잭션 + 잠금·문장 시간 상한", () => {
    expect(sql.trim().startsWith("begin;")).toBe(true);
    expect(sql.trim().endsWith("commit;")).toBe(true);
    expect(sql).toMatch(/set local lock_timeout/u);
    expect(sql).toMatch(/set local statement_timeout/u);
  });

  it("추가형 — 칸·제약·색인·함수·트리거 추가, 지우기는 상태 check 넓히기 셋뿐(형 바꾸기 없음)", () => {
    // 「보류」(on_hold) 상태를 넣으려고 상태 check 셋만 지우고 같은 이름으로 다시 만든다. 그 밖의 drop 은 없다
    const drops = Array.from(sql.matchAll(/^.*\bdrop\b.*$/gimu), (m) => m[0].trim());
    expect(drops).toEqual([
      "alter table ra_actions drop constraint ra_actions_status_check;",
      "alter table ra_action_events drop constraint ra_action_events_from_status_check;",
      "alter table ra_action_events drop constraint ra_action_events_to_status_check;"
    ]);
    for (const name of ["ra_actions_status_check", "ra_action_events_from_status_check", "ra_action_events_to_status_check"]) {
      expect(sql).toMatch(new RegExp(`add constraint ${name}\\s+check \\([^)]*'on_hold'`, "u"));
    }
    expect(sql).not.toMatch(/alter\s+column/iu);
    const alters = Array.from(sql.matchAll(/alter table (\w+) (add (?:column|constraint) \w+)/giu), (m) => `${m[1]} ${m[2]}`);
    expect(alters).toEqual([
      "ra_cycles add column confirm_quality",
      "ra_cycles add column confirm_reason",
      "ra_assessments add constraint ra_assessments_site_scope_uq",
      "ra_assessments add column carried_from_assessment_id",
      "ra_assessments add constraint ra_assessments_carried_fk",
      "ra_actions add constraint ra_actions_status_check",
      "ra_action_events add constraint ra_action_events_from_status_check",
      "ra_action_events add constraint ra_action_events_to_status_check"
    ]);
  });

  it("이월 출처는 같은 조직·사업장 복합 FK + restrict, cascade 없음", () => {
    expect(sql).toMatch(/foreign key \(organization_id, site_id, carried_from_assessment_id\)\s+references ra_assessments \(organization_id, site_id, id\) on delete restrict/u);
    expect(sql).not.toMatch(/cascade/iu);
  });

  it("되돌리기는 확정 기록·이월 행이 있으면 멈추고, 015 가 만든 것만 지운다", () => {
    expect(down).toMatch(/RA009/u);
    expect(down).toMatch(/confirm_quality is not null or confirm_reason is not null/u);
    expect(down).toMatch(/carried_from_assessment_id is not null/u);
    expect(down).not.toMatch(/drop table/iu);
  });
});
