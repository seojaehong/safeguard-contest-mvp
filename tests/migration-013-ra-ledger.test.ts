import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATION_PATH = join(process.cwd(), "supabase", "migrations", "013_risk_assessment_ledger.sql");

const RA_TABLES = [
  "ra_source_documents",
  "ra_hazards",
  "ra_assessment_revisions",
  "ra_hazard_assessments",
  "ra_meetings",
  "ra_decisions"
] as const;

function loadSql(): string {
  return readFileSync(MIGRATION_PATH, "utf8");
}

/** 주석(-- …)을 뺀 본문. 주석 속 낱말이 검사를 속이지 않게 한다. */
function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/gu, "");
}

function tableBody(sql: string, table: string): string {
  const match = new RegExp(`create table if not exists ${table} \\(([\\s\\S]*?)\\n\\);`, "iu").exec(sql);
  if (!match) throw new Error(`표 정의 없음: ${table}`);
  return match[1];
}

describe("migration 013 — 위험성평가 원장(ra_ 표, 적용 안 함)", () => {
  it("ra_ 표 6개를 create table if not exists 로만 만든다", () => {
    const sql = stripComments(loadSql());
    const created = Array.from(sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(\w+)/giu), (m) => m[1]);
    expect([...created].sort()).toEqual([...RA_TABLES].sort());
    const plainCreates = Array.from(sql.matchAll(/create\s+table\s+(?!if\s+not\s+exists)/giu));
    expect(plainCreates).toHaveLength(0);
  });

  it("alter table·drop 은 ra_ 표 밖을 겨누지 않는다", () => {
    const sql = stripComments(loadSql());
    const alterTargets = Array.from(sql.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(\w+)/giu), (m) => m[1]);
    for (const target of alterTargets) expect(target.startsWith("ra_")).toBe(true);
    const dropTargets = Array.from(
      sql.matchAll(/drop\s+(?:table|index|function|policy|trigger|view|type|schema|extension)\s+(?:if\s+exists\s+)?(\w+)/giu),
      (m) => m[1]
    );
    for (const target of dropTargets) expect(target.startsWith("ra_")).toBe(true);
    // drop 은 아예 쓰지 않는다(사양 §5 — 기존 표 drop 금지, 새 표도 지울 일이 없다)
    expect(/\bdrop\b/iu.test(sql)).toBe(false);
    // 기존 표에 칼럼을 붙이거나 이름을 바꾸지 않는다
    expect(/\btruncate\b|\brename\b/iu.test(sql)).toBe(false);
  });

  it("6개 표 모두 RLS 를 켜고 정책은 0개다", () => {
    const sql = stripComments(loadSql());
    for (const table of RA_TABLES) {
      expect(sql).toMatch(new RegExp(`alter table ${table} enable row level security;`, "iu"));
    }
    expect(/create\s+policy/iu.test(sql)).toBe(false);
    expect(/\bgrant\b/iu.test(sql)).toBe(false);
  });

  it("ra_hazard_assessments 에 scale_id·acceptable·raw jsonb·source_anchor 가 있다", () => {
    const body = tableBody(stripComments(loadSql()), "ra_hazard_assessments");
    expect(body).toMatch(/\bscale_id text not null\b/u);
    expect(body).toMatch(/\bacceptable text not null default 'unknown' check \(acceptable in \('acceptable','unacceptable','unknown'\)\)/u);
    expect(body).toMatch(/\braw jsonb not null\b/u);
    expect(body).toMatch(/\bsource_anchor jsonb\b/u);
    expect(body).toMatch(/\brevision_id uuid not null references ra_assessment_revisions\(id\)/u);
    expect(body).toMatch(/\bhazard_id uuid not null references ra_hazards\(id\)/u);
    expect(body).toMatch(/\bmethod text not null\b/u);
  });

  it("조직·사업장 칸은 010 모양을 따른다", () => {
    const sql = stripComments(loadSql());
    for (const table of RA_TABLES) {
      const body = tableBody(sql, table);
      expect(body).toContain("organization_id uuid not null references organizations(id) on delete cascade");
    }
    // 원천 문서는 010 과 같이 사업장 선택(set null), 위험요인·회차는 사업장 필수
    expect(tableBody(sql, "ra_source_documents")).toContain("site_id uuid references sites(id) on delete set null");
    expect(tableBody(sql, "ra_hazards")).toContain("site_id uuid not null references sites(id) on delete cascade");
    expect(tableBody(sql, "ra_assessment_revisions")).toContain("site_id uuid not null references sites(id) on delete cascade");
  });

  it("회차는 상태 draft/confirmed 와 이전 revision 을 가리킨다", () => {
    const body = tableBody(stripComments(loadSql()), "ra_assessment_revisions");
    expect(body).toContain("check (status in ('draft','confirmed'))");
    expect(body).toContain("previous_revision_id uuid references ra_assessment_revisions(id) on delete set null");
    for (const column of ["cycle", "revision_no", "basis_at", "template_version", "engine_version"]) {
      expect(body).toMatch(new RegExp(`\\b${column}\\b`, "u"));
    }
  });

  it("원천 문서 칸은 사양 §5 를 따른다", () => {
    const body = tableBody(stripComments(loadSql()), "ra_source_documents");
    for (const column of ["sha256", "file_name", "storage_path", "file_format", "size_bytes", "created_at"]) {
      expect(body).toMatch(new RegExp(`\\b${column}\\b`, "u"));
    }
  });

  it("공유 파일·기존 목록은 건드리지 않는다 — 013 표가 운영 준비 목록에 없다", async () => {
    const { COMMERCIAL_REQUIRED_TABLES } = await import("@/lib/commercial-required-tables");
    for (const table of RA_TABLES) expect(COMMERCIAL_REQUIRED_TABLES as readonly string[]).not.toContain(table);
  });
});
