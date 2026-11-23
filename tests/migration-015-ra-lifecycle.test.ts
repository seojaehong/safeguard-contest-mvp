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

  it("추가형 — 칸·제약·색인·함수·트리거 추가만(지우기·형 바꾸기·기존 제약 손대기 없음)", () => {
    expect(sql).not.toMatch(/\bdrop\b/iu);
    expect(sql).not.toMatch(/alter\s+column/iu);
    const alters = Array.from(sql.matchAll(/alter table (\w+) (add (?:column|constraint) \w+)/giu), (m) => `${m[1]} ${m[2]}`);
    expect(alters).toEqual([
      "ra_cycles add column confirm_quality",
      "ra_cycles add column confirm_reason",
      "ra_assessments add constraint ra_assessments_site_scope_uq",
      "ra_assessments add column carried_from_assessment_id",
      "ra_assessments add constraint ra_assessments_carried_fk"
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
