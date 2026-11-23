import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 013 원장 마이그레이션의 글자 검사. 실제 적용 시험은 scripts/risk-v0/ledger/local-test.sh(Docker Postgres 16).
const ROOT = process.cwd();
const MIGRATION_PATH = join(ROOT, "supabase", "migrations", "013_risk_assessment_ledger.sql");
const ROLLBACK_PATH = join(ROOT, "supabase", "rollback", "013_risk_assessment_ledger.down.sql");

const RA_TABLES = [
  "ra_cycles",
  "ra_source_files",
  "ra_scales",
  "ra_hazards",
  "ra_assessments",
  "ra_actions",
  "ra_action_events",
  "ra_participation",
  "ra_sharing",
  "ra_artifacts",
  "ra_decisions"
] as const;

/** 주석(-- …)을 뺀 본문. 주석 속 낱말이 검사를 속이지 않게 한다. */
function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/gu, "");
}

/** 작업본이 CRLF 여도(core.autocrlf) 같은 결과가 나오게 줄바꿈을 맞춘다. */
function readSql(path: string): string {
  return readFileSync(path, "utf8").replace(/\r\n/gu, "\n");
}

const sql = stripComments(readSql(MIGRATION_PATH));

function tableBody(table: string): string {
  const match = new RegExp(`create table ${table} \\(([\\s\\S]*?)\\n\\);`, "iu").exec(sql);
  if (!match) throw new Error(`표 정의 없음: ${table}`);
  return match[1];
}

describe("migration 013 — 위험성평가 원장 재설계(운영 미적용)", () => {
  it("ra_ 표 11개를 평문 create table 로 만든다(옛 표가 남아 있으면 조용히 건너뛰지 않고 멈춘다)", () => {
    const created = Array.from(sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(\w+)/giu), (m) => m[1]);
    expect([...created].sort()).toEqual([...RA_TABLES].sort());
    expect(/create\s+table\s+if\s+not\s+exists/iu.test(sql)).toBe(false);
  });

  it("한 트랜잭션 + 잠금·문장 시간 상한", () => {
    expect(sql.trim().startsWith("begin;")).toBe(true);
    expect(sql.trim().endsWith("commit;")).toBe(true);
    expect(sql).toMatch(/set local lock_timeout = '5s';/u);
    expect(sql).toMatch(/set local statement_timeout = '60s';/u);
  });

  it("추가형 — drop·truncate·rename 없음, alter 는 ra_ 표 RLS 켜기뿐, 기존 표에는 ra_ 색인 하나만", () => {
    expect(/\bdrop\b|\brename\b/iu.test(sql)).toBe(false);
    expect(/\btruncate\s+(?:table\s+)?\w/iu.test(sql.replace(/before truncate/giu, ""))).toBe(false);
    const alters = Array.from(sql.matchAll(/alter\s+table\s+(\w+)\s+([^;]+);/giu), (m) => [m[1], m[2].trim()]);
    expect(alters).toHaveLength(RA_TABLES.length);
    for (const [target, action] of alters) {
      expect(target.startsWith("ra_")).toBe(true);
      expect(action).toBe("enable row level security");
    }
    const indexOnExisting = Array.from(sql.matchAll(/create\s+unique\s+index\s+if\s+not\s+exists\s+(\w+)\s+on\s+(\w+)/giu), (m) => [m[1], m[2]]);
    expect(indexOnExisting).toEqual([["ra_sites_org_id_uidx", "sites"]]);
  });

  it("cascade·set null 없음 — 모든 FK 가 on delete restrict", () => {
    expect(/on\s+delete\s+(cascade|set\s+null|set\s+default)/iu.test(sql)).toBe(false);
    const references = sql.match(/\breferences\b/giu) ?? [];
    const restricts = sql.match(/on delete restrict/giu) ?? [];
    expect(references.length).toBeGreaterThan(0);
    expect(restricts.length).toBe(references.length);
  });

  it("모든 ra_ 표가 (organization_id, site_id) → sites(organization_id, id) 복합 FK", () => {
    for (const table of RA_TABLES) {
      const body = tableBody(table);
      expect(body).toMatch(/organization_id uuid not null/u);
      expect(body).toMatch(/site_id uuid not null/u);
      expect(body).toContain(
        `constraint ${table}_site_fk foreign key (organization_id, site_id)\n    references sites (organization_id, id) on delete restrict`
      );
      // 단일 칸 FK(references organizations(id) 등)는 두지 않는다 — 교차 조직 연결을 못 막는다
      expect(body).not.toMatch(/uuid\s+(?:not null\s+)?references/u);
    }
  });

  it("ra_ 표끼리도 조직·사업장(·회차)을 포함한 복합 FK 로 잇는다", () => {
    expect(tableBody("ra_assessments")).toContain(
      "foreign key (organization_id, site_id, hazard_id)\n    references ra_hazards (organization_id, site_id, id)"
    );
    expect(tableBody("ra_assessments")).toContain(
      "foreign key (organization_id, site_id, cycle_id, scale_id)\n    references ra_scales (organization_id, site_id, cycle_id, id)"
    );
    expect(tableBody("ra_actions")).toContain(
      "foreign key (organization_id, site_id, cycle_id, assessment_id)\n    references ra_assessments (organization_id, site_id, cycle_id, id)"
    );
    for (const table of RA_TABLES.filter((t) => !["ra_cycles", "ra_hazards"].includes(t))) {
      expect(tableBody(table)).toContain("foreign key (organization_id, site_id, cycle_id)\n    references ra_cycles (organization_id, site_id, id)");
    }
  });

  it("위험요인 id = uuid, 원본 행 앵커는 별도 칸, row_payload 이중 저장 없음", () => {
    expect(tableBody("ra_hazards")).toMatch(/^\s*id uuid primary key default gen_random_uuid\(\)/u);
    const assessment = tableBody("ra_assessments");
    expect(assessment).toMatch(/\bhazard_id uuid,/u);
    for (const column of ["anchor_sha256 text", "anchor_sheet text", "anchor_row integer", "raw_values jsonb not null"]) {
      expect(assessment).toContain(column);
    }
    expect(sql).not.toMatch(/row_payload|source_anchor/u);
  });

  it("원본 파일은 unique(site_id, cycle_id, sha256) — 옛 unique(organization_id, sha256) 폐기", () => {
    expect(tableBody("ra_source_files")).toContain("unique (site_id, cycle_id, sha256)");
    expect(sql).not.toMatch(/unique \(organization_id, sha256\)/u);
  });

  it("척도는 회차 데이터 — 산식 곱/합/행렬, 구간, 등급 문자, 허용 경계", () => {
    const body = tableBody("ra_scales");
    expect(body).toContain("formula text check (formula in ('product','sum','matrix'))");
    for (const column of ["axes jsonb", "matrix jsonb", "bands jsonb", "grade_labels text[]", "acceptable_boundary jsonb", "cycle_id uuid not null"]) {
      expect(body).toContain(column);
    }
  });

  it("조치 상태 이력 — 추가만, 조치 복합 FK, 확정 조치는 이력 트리거 경로로만 상태 변경", () => {
    const body = tableBody("ra_action_events");
    expect(body).toContain(
      "foreign key (organization_id, site_id, cycle_id, action_id)\n    references ra_actions (organization_id, site_id, cycle_id, id) on delete restrict"
    );
    for (const column of ["from_status text not null", "to_status text not null", "evidence_refs jsonb not null", "checked_by text", "checked_on date", "occurred_at timestamptz not null", "note text not null"]) {
      expect(body).toContain(column);
    }
    expect(body).toContain("constraint ra_action_events_effect_ck");
    expect(sql).toMatch(/create trigger ra_action_events_guard before insert or update or delete on ra_action_events\s+for each row execute function ra_guard_child\('events'\);/u);
    expect(sql).toMatch(/create trigger ra_action_events_apply after insert on ra_action_events\s+for each row execute function ra_apply_action_event\(\);/u);
    // 직접 UPDATE 는 막고, 이력 트리거가 켠 표지 + 트리거 깊이로만 통과
    expect(sql).toContain("coalesce(current_setting('ra.action_event', true), '') <> 'on' or pg_trigger_depth() < 2");
    expect(sql).toContain("perform set_config('ra.action_event', 'on', true);");
    expect(sql).toContain("evidence_refs = a.evidence_refs || new.evidence_refs");
  });

  it("조치 상태 5종, 효과 확인에는 증빙·확인자·확인일 필수", () => {
    const body = tableBody("ra_actions");
    expect(body).toContain("check (status in ('planned','in_progress','evidence_submitted','effect_verified','redo'))");
    expect(body).toContain("constraint ra_actions_evidence_ck");
    expect(body).toContain("constraint ra_actions_effect_ck");
  });

  it("참여 = 고시 제6조① 4단계 + 규칙 제37조의2 방법, 근로자대표 요구·참여", () => {
    const body = tableBody("ra_participation");
    expect(body).toContain("check (stage in ('hazard_identification','risk_determination','control_planning','post_control_check'))");
    expect(body).toContain("check (method in ('site_walkthrough','survey','interview','other'))");
    for (const column of ["held_at timestamptz not null", "participant_count integer not null", "worker_rep_requested boolean", "worker_rep_participated boolean"]) {
      expect(body).toContain(column);
    }
  });

  it("공유 = 실시 전/후 + 고시 제17조① 방법 7종 + 신규·변경 근로자 표시", () => {
    const body = tableBody("ra_sharing");
    expect(body).toContain("check (timing in ('before','after'))");
    const methods = /method text not null check \(method in \(([^)]*)\)\)/u.exec(body)?.[1] ?? "";
    expect(methods.split(",").map((m) => m.trim().replace(/'/gu, ""))).toEqual([
      "safety_education",
      "briefing_session",
      "posting",
      "document",
      "periodic_meeting",
      "electronic",
      "other_explicit"
    ]);
    expect(body).toContain("for_new_or_changed_workers boolean not null");
  });

  it("발행 파일 = 해시·판·template·engine 판, 결정 = 상태·확인자·근거", () => {
    const artifact = tableBody("ra_artifacts");
    for (const column of ["sha256 text not null", "edition text not null", "template_id text", "template_version text", "engine_version text"]) {
      expect(artifact).toContain(column);
    }
    const decision = tableBody("ra_decisions");
    expect(decision).toContain("check (status in ('adopted','modified','deferred','rejected'))");
    expect(decision).toContain("confirmed_by_name text not null");
    expect(decision).toContain("basis text not null");
  });

  it("보존 기한 = 개선대책 수립 완료일 + 1일 + 3년(생성 칸), 확정에 완료일 필수", () => {
    const body = tableBody("ra_cycles");
    expect(body).toContain("retention_until date generated always as ((measures_completed_on + 1 + interval '3 years')::date) stored");
    expect(body).toContain("status = 'draft' or (measures_completed_on is not null and confirmed_at is not null)");
  });

  it("불변·보존 트리거가 11개 표 모두에 걸리고 TRUNCATE 도 막는다", () => {
    for (const table of RA_TABLES) {
      expect(sql).toMatch(new RegExp(`create trigger ${table}_no_truncate before truncate on ${table} `, "u"));
      if (table === "ra_hazards") continue;
      expect(sql).toMatch(new RegExp(`create trigger ${table}_guard before insert or update or delete on ${table}\\s`, "u"));
    }
    expect(sql).toMatch(/create trigger ra_hazards_guard before update on ra_hazards/u);
    for (const code of ["RA001", "RA002", "RA003", "RA004", "RA005"]) expect(sql).toContain(`errcode = '${code}'`);
    // 확정과 동시에 커밋되는 자식 쓰기가 초안으로 보고 통과하지 않게 회차 행을 잠그고 읽는다
    const childGuard = /function ra_guard_child\(\)[\s\S]*?\n\$\$;/u.exec(sql)?.[0] ?? "";
    const lookups = childGuard.match(/from ra_cycles where[^;]*;/gu) ?? [];
    expect(lookups.length).toBe(3);
    for (const lookup of lookups) expect(lookup).toMatch(/for share;$/u);
    // 트리거 함수는 RLS 에 가리지 않게 security definer + 고정 search_path
    for (const fn of ["ra_guard_cycle", "ra_guard_child", "ra_is_org_owner"]) {
      expect(sql).toMatch(new RegExp(`function ${fn}\\([^)]*\\)[^$]*security definer set search_path = public, pg_temp`, "u"));
    }
  });

  it("RLS — 11개 표 모두 켜고, 조직 소유자 정책 하나씩(authenticated 만)", () => {
    for (const table of RA_TABLES) {
      expect(sql).toContain(`alter table ${table} enable row level security;`);
      expect(sql).toContain(
        `create policy ${table}_org_owner on ${table} for all to authenticated\n  using (ra_is_org_owner(organization_id)) with check (ra_is_org_owner(organization_id));`
      );
    }
    expect(sql.match(/create policy/giu)).toHaveLength(RA_TABLES.length);
    expect(sql).toContain("o.owner_id = auth.uid()");
    expect(/\bgrant\b/iu.test(sql)).toBe(false);
  });

  it("되돌리기 SQL 은 migrations 밖에 있고, 행이 있으면 중단하며, 013 이 만든 것만 지운다", () => {
    expect(existsSync(ROLLBACK_PATH)).toBe(true);
    const down = stripComments(readSql(ROLLBACK_PATH));
    expect(down).toContain("errcode = 'RA009'");
    const dropped = Array.from(down.matchAll(/drop\s+table\s+if\s+exists\s+(\w+)/giu), (m) => m[1]);
    expect([...dropped].sort()).toEqual([...RA_TABLES].sort());
    // 자식 먼저: ra_cycles 는 맨 마지막
    expect(dropped[dropped.length - 1]).toBe("ra_cycles");
    const otherDrops = Array.from(down.matchAll(/drop\s+(?:function|index)\s+if\s+exists\s+(\w+)/giu), (m) => m[1]);
    for (const name of otherDrops) expect(name.startsWith("ra_")).toBe(true);
    expect(/\bcascade\b/iu.test(down)).toBe(false);
  });

  it("운영 준비 목록(commercial-required-tables)에는 넣지 않는다 — 미적용 표로 점검이 깨진다", async () => {
    const { COMMERCIAL_REQUIRED_TABLES } = await import("@/lib/commercial-required-tables");
    for (const table of RA_TABLES) expect(COMMERCIAL_REQUIRED_TABLES as readonly string[]).not.toContain(table);
  });
});
