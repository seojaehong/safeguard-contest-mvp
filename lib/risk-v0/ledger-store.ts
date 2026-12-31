// 원장(ra_ 표) 저장소 — service_role 경로. 모든 조회·쓰기에 (organization_id, site_id) 를 함께 건다(FR-11 앱 겹).
// 클라이언트가 보낸 회차·파일·평가 id 는 이 범위 안에서만 찾는다 — 범위 밖 id 는 「없음」(404)이 된다.
// DB 겹(복합 FK·RLS·불변 트리거)은 013·014 마이그레이션이 맡는다.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Json } from "@/lib/supabase-admin";
import { TBM_LOG_LABEL } from "@/lib/risk-v0/legal-records";

export type Scope = { organizationId: string; siteId: string };

export type CycleRow = {
  created_by?: string | null;
  id: string;
  organization_id: string;
  site_id: string;
  cycle_label: string;
  assessment_type: "initial" | "regular" | "ad_hoc" | "continuous";
  revision_no: number;
  previous_cycle_id: string | null;
  status: "draft" | "confirmed";
  conducted_from: string | null;
  conducted_to: string | null;
  person_in_charge: string | null;
  measures_completed_on: string | null;
  retention_until: string | null;
  confirmed_at: string | null;
  confirmed_by_name: string | null;
  created_at: string;
};

export type ScaleRow = {
  id: string;
  cycle_id: string;
  scale_key: string;
  name: string;
  method?: string;
  formula: "product" | "sum" | "matrix" | null;
  axes: Json;
  matrix?: Json | null;
  bands?: Json;
  grade_labels?: string[];
  acceptable_boundary?: Json | null;
  created_at?: string;
};

export type ActionRow = {
  id: string;
  organization_id: string;
  site_id: string;
  cycle_id: string;
  assessment_id: string;
  previous_action_id: string | null;
  measure: string;
  control_stage: "elimination" | "engineering" | "administrative" | "ppe" | null;
  owner: string;
  due_on: string | null;
  status: "planned" | "in_progress" | "evidence_submitted" | "effect_verified" | "redo" | "on_hold";
  started_on: string | null;
  evidence_refs: Json;
  effect_checked_on: string | null;
  effect_checked_by: string | null;
  note: string;
  created_at: string;
};

export type ParticipationRow = {
  id: string;
  organization_id: string;
  site_id: string;
  cycle_id: string;
  stage: "hazard_identification" | "risk_determination" | "control_planning" | "post_control_check";
  method: "site_walkthrough" | "survey" | "interview" | "other";
  method_detail: string;
  walkthrough_exception_reason: string | null;
  held_at: string;
  participant_count: number;
  participant_roles: string;
  /** 020 — 도급인·수급인 소속별 참여 인원(도급 공동평가, 고시 제5조②~④). 020 전 행에는 칸이 없다 */
  principal_worker_count?: number | null;
  contractor_worker_count?: number | null;
  worker_rep_requested: boolean | null;
  worker_rep_participated: boolean | null;
  note: string;
  created_at: string;
};

export type SharingRow = {
  id: string;
  organization_id: string;
  site_id: string;
  cycle_id: string;
  timing: "before" | "after";
  method: "safety_education" | "briefing_session" | "posting" | "document" | "periodic_meeting" | "electronic" | "other_explicit";
  method_detail: string;
  shared_at: string;
  audience: string;
  audience_count: number | null;
  for_new_or_changed_workers: boolean;
  evidence_refs: Json;
  note: string;
  created_at: string;
};

export type SourceFileRow = {
  id: string;
  organization_id: string;
  site_id: string;
  cycle_id: string;
  sha256: string;
  file_name: string;
  storage_path: string;
  file_format: string;
  size_bytes: number;
  received_at: string;
};

export type BindingRow = {
  id: string;
  organization_id: string;
  site_id: string;
  cycle_id: string;
  source_file_id: string;
  sheet_name: string;
  header_rows: number[];
  data_start_row: number;
  data_end_row: number;
  id_column: string | null;
  columns: Json;
  sheet_decisions: Json;
  row_classification: Json;
  engine: Json | null;
  created_at: string;
};

export type AssessmentRow = {
  updated_at?: string;
  id: string;
  organization_id: string;
  site_id: string;
  cycle_id: string;
  hazard_id: string | null;
  scale_id: string | null;
  source_file_id: string | null;
  anchor_sha256: string | null;
  anchor_sheet: string | null;
  anchor_row: number | null;
  anchor_cell: string | null;
  raw_values: Json;
  display_order: number | null;
  location: string;
  process: string;
  task: string;
  equipment: string;
  hazard_category: string;
  cause: string;
  accident_type: string;
  hazard_text: string;
  current_controls: string;
  method: string;
  /** conditional = 조건부 허용(020 — 운영 DB 에 020 을 적용하기 전에는 check 가 거부한다) */
  acceptable: "acceptable" | "unacceptable" | "conditional" | "unknown";
  residual_raw: Json | null;
  /** 015 — 이 행을 가져온 전 확정 회차의 평가 행 */
  carried_from_assessment_id?: string | null;
  created_at?: string;
};

export type ActionEventRow = {
  id: string;
  cycle_id: string;
  action_id: string;
  from_status: ActionRow["status"];
  to_status: ActionRow["status"];
  evidence_refs: Json;
  checked_by: string | null;
  checked_on: string | null;
  occurred_at: string;
  note: string;
  created_by: string | null;
};

export type DecisionRow = {
  id: string;
  cycle_id: string;
  assessment_id: string | null;
  meeting_kind: "pre" | "final" | null;
  meeting_on: string | null;
  status: "adopted" | "modified" | "deferred" | "rejected";
  decision: string;
  confirmed_by_name: string;
  basis: string;
  decided_at: string;
  created_by: string | null;
};

type CycleInsert<T> = Omit<T, "id" | "organization_id" | "site_id" | "created_at">;

export type ArtifactRow = {
  id: string;
  organization_id: string;
  site_id: string;
  cycle_id: string;
  kind: string;
  edition: string;
  sha256: string;
  storage_path: string;
  size_bytes: number | null;
  template_version: string | null;
  engine_version: string | null;
  issued_at: string;
};

type ScopedInsert<T> = Omit<T, "id" | "organization_id" | "site_id" | "created_at"> & { id?: string };

export type RecordArtifact = Pick<ArtifactRow, "id" | "edition" | "issued_at"> & {
  template_id: "tbm" | "education" | "broadcast";
  template_version: string | null;
};

export interface LedgerStore {
  listRecordArtifacts(scope: Scope, cycleId: string): Promise<RecordArtifact[]>;
  getRecordArtifact(scope: Scope, cycleId: string, id: string, template: RecordArtifact["template_id"]): Promise<RecordArtifact | null>;
  organizationsOwnedBy(userId: string): Promise<{ id: string; name: string }[]>;
  sitesOf(organizationIds: string[]): Promise<{ id: string; organization_id: string; name: string; created_at?: string }[]>;
  /** 바꾼 줄이 없으면 false — 그 사이 지워졌다 */
  renameOrganization(organizationId: string, name: string): Promise<boolean>;
  renameSite(scope: Scope, name: string): Promise<boolean>;
  /** 평가표나 다른 기록이 이 사업장에 이어져 있는가 */
  siteInUse(scope: Scope): Promise<"cycle" | "record" | null>;
  deleteSite(scope: Scope): Promise<void>;
  listCycles(scope: Scope): Promise<CycleRow[]>;
  getCycle(scope: Scope, cycleId: string): Promise<CycleRow | null>;
  insertCycle(scope: Scope, row: { id?: string; cycle_label: string; assessment_type: CycleRow["assessment_type"]; previous_cycle_id: string | null; created_by: string }): Promise<CycleRow>;
  /** status 를 confirmed 로 바꾸는 그 UPDATE 에 품질 점검 결과·사유를 싣는다(015, 확정 뒤에는 RA001) */
  confirmCycle(
    scope: Scope,
    cycleId: string,
    patch: { measures_completed_on: string; confirmed_by: string; confirmed_by_name: string; confirm_quality: Json; confirm_reason: string | null }
  ): Promise<CycleRow>;
  updateScaleBoundary(scope: Scope, cycleId: string, id: string, boundary: Json): Promise<ScaleRow>;
  insertScaleRow(scope: Scope, row: { cycle_id: string; scale_key: string; name: string; method: string; formula: ScaleRow["formula"]; axes: Json; matrix: Json | null; bands: Json; grade_labels: string[]; acceptable_boundary: Json | null }): Promise<{ id: string }>;
  insertAction(scope: Scope, row: CycleInsert<Pick<ActionRow, "id" | "organization_id" | "site_id" | "created_at" | "cycle_id" | "assessment_id" | "previous_action_id" | "measure" | "control_stage" | "owner" | "due_on" | "note">> & { created_by: string }): Promise<ActionRow>;
  getAction(scope: Scope, id: string): Promise<ActionRow | null>;
  listActionEvents(scope: Scope, cycleId: string): Promise<ActionEventRow[]>;
  insertActionEvent(scope: Scope, row: Omit<ActionEventRow, "id" | "occurred_at">): Promise<ActionEventRow>;
  insertParticipation(scope: Scope, row: CycleInsert<ParticipationRow> & { created_by: string }): Promise<ParticipationRow>;
  insertSharing(scope: Scope, row: CycleInsert<SharingRow> & { created_by: string }): Promise<SharingRow>;
  insertDecision(scope: Scope, row: Omit<DecisionRow, "id" | "decided_at">): Promise<DecisionRow>;
  listDecisions(scope: Scope, cycleId: string): Promise<DecisionRow[]>;
  /** 초안 회차의 기록 칸(실시 시기·담당자). 확정 회차는 DB 가 거부한다(RA001). */
  updateCycle(scope: Scope, cycleId: string, patch: Partial<Pick<CycleRow, "previous_cycle_id" | "assessment_type" | "conducted_from" | "conducted_to" | "person_in_charge">>): Promise<CycleRow>;
  listScales(scope: Scope, cycleId: string): Promise<ScaleRow[]>;
  /** 이 조직의 모든 회차 척도(사업장을 가리지 않는다 — 조직 소유자 확인 뒤에만 부른다) */
  listOrgScales(scope: Scope): Promise<ScaleRow[]>;
  /** 초안 회차의 모든 평가 행에 척도를 건다(원값은 건드리지 않는다) */
  setCycleScale(scope: Scope, cycleId: string, scaleId: string, method: string): Promise<number>;
  listActions(scope: Scope, cycleId: string): Promise<ActionRow[]>;
  listParticipation(scope: Scope, cycleId: string): Promise<ParticipationRow[]>;
  reportParticipation?(scope: Scope, cycleId: string): Promise<Map<string, { anonymous: boolean }>>;
  reportParticipantNames?(scope: Scope, cycleId: string): Promise<Map<string, string>>;
  listSharing(scope: Scope, cycleId: string): Promise<SharingRow[]>;
  deleteRecord(scope: Scope, cycleId: string, kind: "participation" | "sharing", id: string): Promise<boolean>;
  insertSourceFile(scope: Scope, row: Omit<SourceFileRow, "organization_id" | "site_id" | "received_at"> & { created_by: string }): Promise<SourceFileRow>;
  getSourceFile(scope: Scope, id: string): Promise<SourceFileRow | null>;
  listSourceFiles(scope: Scope, cycleId: string): Promise<SourceFileRow[]>;
  insertBinding(scope: Scope, row: ScopedInsert<BindingRow> & { created_by: string }): Promise<BindingRow>;
  listBindings(scope: Scope, cycleId: string): Promise<BindingRow[]>;
  insertScale(scope: Scope, row: { cycle_id: string; scale_key: string; name: string; method: string; formula: "product" | "sum" | "matrix" | null; axes: Json }): Promise<{ id: string }>;
  insertAssessments(scope: Scope, rows: ScopedInsert<AssessmentRow>[]): Promise<AssessmentRow[]>;
  listAssessments(scope: Scope, cycleId: string): Promise<AssessmentRow[]>;
  getAssessment(scope: Scope, id: string): Promise<AssessmentRow | null>;
  updateAssessment(scope: Scope, id: string, patch: Partial<Omit<AssessmentRow, "id" | "organization_id" | "site_id" | "cycle_id">>, expectedAt?: string): Promise<AssessmentRow>;
  /** 이 사업장의 ra_hazards 중 ids 에 있는 것만 */
  knownHazardIds(scope: Scope, ids: string[]): Promise<Set<string>>;
  issueHazards(scope: Scope, cycleId: string, count: number): Promise<string[]>;
  findArtifact(scope: Scope, cycleId: string, sha256: string): Promise<ArtifactRow | null>;
  insertArtifact(scope: Scope, row: Omit<ArtifactRow, "id" | "organization_id" | "site_id" | "issued_at"> & { issued_by: string; template_id: string | null }): Promise<ArtifactRow>;
}

/** 저장소 오류 → 서비스가 HTTP 로 바꿀 수 있게 코드만 남긴다(메시지에 값·경로를 싣지 않는다). */
export class LedgerStoreError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "LedgerStoreError";
    this.code = code;
  }
}

type PgError = { code?: string; message: string } | null;

function fail(what: string, error: PgError): never {
  throw new LedgerStoreError(error?.code ?? "UNKNOWN", `${what}: ${error?.message ?? "응답 없음"}`);
}

/** Supabase(service_role) 구현. ra_ 표는 WorkspaceDatabase 타입 밖이라 타입 없는 클라이언트로 부른다. */
// 사업장을 지우면 DB 가 site_id 만 비우는 표(002·003·007·010). 기록이 주인을 잃지 않게 먼저 확인한다
const SITE_RECORD_TABLES = ["workers", "workpacks", "education_records", "dispatch_logs", "daily_entries", "knowledge_events",
  "knowledge_regeneration_runs", "mcp_tokens", "workpack_share_sessions", "workpack_read_confirmations", "workpack_improvements",
  "workpack_improvement_photos"];

const ASSESSMENT_TABLES = ["ra_cycles", "ra_source_files", "ra_hazards"];

export function supabaseLedgerStore(typed: SupabaseClient): LedgerStore {
  const client = typed as unknown as SupabaseClient;
  const scoped = (table: string, scope: Scope) =>
    client.from(table).select("*").eq("organization_id", scope.organizationId).eq("site_id", scope.siteId);
  const withScope = <T extends object>(scope: Scope, row: T) => ({ ...row, organization_id: scope.organizationId, site_id: scope.siteId });

  async function pages<T>(label: string, query: { range(from: number, to: number): PromiseLike<{ data: unknown[] | null; error: PgError }> }) {
    const result: T[] = [];
    for (;;) {
      const { data, error } = await query.range(result.length, result.length + 999);
      if (error || !data) fail(label, error);
      result.push(...data as T[]);
      if (data.length < 1000) return result;
    }
  }

  return {
    async organizationsOwnedBy(userId) {
      return pages<{ id: string; name: string }>("조직 조회", client.from("organizations").select("id,name").eq("owner_id", userId).order("created_at").order("id"));
    },
    async sitesOf(organizationIds) {
      if (organizationIds.length === 0) return [];
      return pages<{ id: string; organization_id: string; name: string; created_at: string }>("사업장 조회", client.from("sites").select("id,organization_id,name,created_at").in("organization_id", organizationIds).order("created_at").order("id"));
    },
    async renameOrganization(organizationId, name) {
      const { data, error } = await client.from("organizations").update({ name }).eq("id", organizationId).select("id");
      if (error) fail("회사 이름 바꾸기", error);
      return Boolean(data?.length);
    },
    async renameSite(scope, name) {
      const { data, error } = await client.from("sites").update({ name }).eq("organization_id", scope.organizationId).eq("id", scope.siteId).select("id");
      if (error) fail("사업장 이름 바꾸기", error);
      return Boolean(data?.length);
    },
    async siteInUse(scope) {
      const used = await Promise.all([...ASSESSMENT_TABLES, ...SITE_RECORD_TABLES].map(async table => {
        const { data, error } = await client.from(table).select("site_id").eq("site_id", scope.siteId).limit(1);
        // 이 환경에 없는 표에는 기록도 없다
        if (error && error.code !== "42P01" && error.code !== "PGRST205") fail("사업장 기록 확인", error);
        return Boolean(data?.length);
      }));
      return used.slice(0, ASSESSMENT_TABLES.length).includes(true) ? "cycle" : used.includes(true) ? "record" : null;
    },
    async deleteSite(scope) {
      const { error } = await client.from("sites").delete().eq("organization_id", scope.organizationId).eq("id", scope.siteId);
      if (error) fail("사업장 삭제", error);
    },
    async listCycles(scope) {
      return pages<CycleRow>("회차 조회", scoped("ra_cycles", scope).order("created_at", { ascending: false }).order("id"));
    },
    async getCycle(scope, cycleId) {
      const { data, error } = await scoped("ra_cycles", scope).eq("id", cycleId).maybeSingle();
      if (error) fail("회차 조회", error);
      return (data ?? null) as CycleRow | null;
    },
    async insertCycle(scope, row) {
      const { data, error } = await client.from("ra_cycles").insert(withScope(scope, row)).select("*").single();
      if (error) fail("회차 만들기", error);
      return data as CycleRow;
    },
    async confirmCycle(scope, cycleId, patch) {
      const { data, error } = await client
        .from("ra_cycles")
        .update({ ...patch, status: "confirmed" })
        .eq("organization_id", scope.organizationId)
        .eq("site_id", scope.siteId)
        .eq("id", cycleId)
        .select("*")
        .single();
      if (error) fail("회차 확정", error);
      return data as CycleRow;
    },
    async updateCycle(scope, cycleId, patch) {
      const { data, error } = await client
        .from("ra_cycles")
        .update(patch)
        .eq("organization_id", scope.organizationId)
        .eq("site_id", scope.siteId)
        .eq("id", cycleId)
        .select("*")
        .single();
      if (error) fail("회차 수정", error);
      return data as CycleRow;
    },
    async listScales(scope, cycleId) {
      return pages<ScaleRow>("척도 조회", scoped("ra_scales", scope).eq("cycle_id", cycleId).order("created_at").order("id"));
    },
    async listOrgScales(scope) {
      return pages<ScaleRow>("척도 조회", client.from("ra_scales").select("*").eq("organization_id", scope.organizationId).order("created_at").order("id"));
    },
    async setCycleScale(scope, cycleId, scaleId, method) {
      const { count, error } = await client
        .from("ra_assessments")
        .update({ scale_id: scaleId, method, updated_at: new Date().toISOString() }, { count: "exact" })
        .eq("organization_id", scope.organizationId)
        .eq("site_id", scope.siteId)
        .eq("cycle_id", cycleId);
      if (error || count === null) fail("척도 걸기", error);
      return count;
    },
    async listActions(scope, cycleId) {
      return pages<ActionRow>("조치 조회", scoped("ra_actions", scope).eq("cycle_id", cycleId).order("created_at").order("id"));
    },
    async deleteRecord(scope, cycleId, kind, id) {
      const query = client.from(kind === "participation" ? "ra_participation" : "ra_sharing").delete()
        .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId).eq("cycle_id", cycleId).eq("id", id);
      if (kind === "sharing") {
        query.neq("method", "safety_education").or(`method.neq.periodic_meeting,method_detail.neq.${TBM_LOG_LABEL}`);
      }
      const { data, error } = await query.select("id");
      if (error) fail("기록 삭제", error);
      return data?.length === 1;
    },
    async reportParticipation(scope, cycleId) {
      // The event id is reserved before participation_id is linked. Keep partial retries protected too.
      const events = await pages<{ id: string; report_id: string }>("제보 참여 연결 조회",
        client.from("ra_worker_report_events").select("id,report_id")
          .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId)
          .eq("cycle_id", cycleId).in("event_kind", ["accepted", "worker_confirmed"]).order("id"));
      if (!events.length) return new Map();
      const reports = await pages<{ id: string; anonymous: boolean }>("제보 참여 구분 조회",
        client.from("ra_worker_reports").select("id,anonymous")
          .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId)
          .eq("cycle_id", cycleId).order("id"));
      const named = new Set(reports.filter(r => r.anonymous === false).map(r => r.id));
      return new Map(events.map(event => [event.id, { anonymous: !named.has(event.report_id) }]));
    },
    async reportParticipantNames(scope, cycleId) {
      const events = await pages<{ participation_id: string; report_id: string }>("제보 참여 기록 조회",
        client.from("ra_worker_report_events").select("participation_id,report_id")
          .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId)
          .eq("cycle_id", cycleId).not("participation_id", "is", null).order("id"));
      if (!events.length) return new Map();
      const reports = await pages<{ id: string; worker_name: string | null; anonymous: boolean }>("참여자 조회",
        client.from("ra_worker_reports").select("id,worker_name,anonymous")
          .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId)
          .eq("cycle_id", cycleId).order("id"));
      // The record keeps a name-hidden report apart from a named one.
      const byReport = new Map(reports.map(r => [r.id, r.anonymous ? "익명 참여" : r.worker_name]));
      const names = new Map<string, string>();
      for (const event of events) {
        const name = byReport.get(event.report_id);
        if (name) names.set(event.participation_id, name);
      }
      return names;
    },
    async listParticipation(scope, cycleId) {
      return pages<ParticipationRow>("참여 기록 조회", scoped("ra_participation", scope).eq("cycle_id", cycleId).order("held_at").order("id"));
    },
    async listSharing(scope, cycleId) {
      return pages<SharingRow>("공유 기록 조회", scoped("ra_sharing", scope).eq("cycle_id", cycleId).order("shared_at").order("id"));
    },
    async insertSourceFile(scope, row) {
      const { data, error } = await client.from("ra_source_files").insert(withScope(scope, row)).select("*").single();
      if (error) fail("원본 파일 등록", error);
      return data as SourceFileRow;
    },
    async getSourceFile(scope, id) {
      const { data, error } = await scoped("ra_source_files", scope).eq("id", id).maybeSingle();
      if (error) fail("원본 파일 조회", error);
      return (data ?? null) as SourceFileRow | null;
    },
    async listSourceFiles(scope, cycleId) {
      return pages<SourceFileRow>("원본 파일 조회", scoped("ra_source_files", scope).eq("cycle_id", cycleId).order("received_at").order("id"));
    },
    async insertBinding(scope, row) {
      const { data, error } = await client.from("ra_source_bindings").insert(withScope(scope, row)).select("*").single();
      if (error) fail("바인딩 저장", error);
      return data as BindingRow;
    },
    async listBindings(scope, cycleId) {
      return pages<BindingRow>("바인딩 조회", scoped("ra_source_bindings", scope).eq("cycle_id", cycleId).order("created_at").order("id"));
    },
    async insertScale(scope, row) {
      const { data, error } = await client.from("ra_scales").insert(withScope(scope, row)).select("id").single();
      if (error) fail("척도 저장", error);
      return data as { id: string };
    },
    async insertAssessments(scope, rows) {
      if (rows.length === 0) return [];
      // Keep one atomic write. A capped representation can omit committed rows.
      const input = rows.map(row => withScope(scope, { ...row, id: row.id ?? crypto.randomUUID() }));
      const { data, error } = await client.from("ra_assessments").insert(input).select("*");
      if (error) fail("평가 행 저장", error);
      const saved = new Map(((data ?? []) as AssessmentRow[]).map(row => [row.id, row]));
      const missing = input.map(row => row.id).filter(id => !saved.has(id));
      for (let i = 0; i < missing.length; i += 100) {
        const page = await scoped("ra_assessments", scope).in("id", missing.slice(i, i + 100));
        if (page.error) fail("평가 행 저장 확인", page.error);
        for (const row of page.data as AssessmentRow[]) saved.set(row.id, row);
      }
      return input.map(row => saved.get(row.id) ?? fail("평가 행 저장 확인", null));
    },
    async listAssessments(scope, cycleId) {
      // 마지막 고유 키(id) — 기본 엑셀 「번호」와 회의자료 PPT 번호가 따로 조회해도 같은 순서(PR C2)
      return pages<AssessmentRow>("평가 행 조회", scoped("ra_assessments", scope).eq("cycle_id", cycleId).order("display_order", { ascending: true, nullsFirst: false }).order("created_at").order("id"));
    },
    async getAssessment(scope, id) {
      const { data, error } = await scoped("ra_assessments", scope).eq("id", id).maybeSingle();
      if (error) fail("평가 행 조회", error);
      return (data ?? null) as AssessmentRow | null;
    },
    async updateAssessment(scope, id, patch, expectedAt) {
      const timestamp = expectedAt ? Math.max(Date.now(), Date.parse(expectedAt) + 1) : Date.now();
      const query = client
        .from("ra_assessments")
        .update({ ...patch, updated_at: new Date(timestamp).toISOString() })
        .eq("organization_id", scope.organizationId)
        .eq("site_id", scope.siteId)
        .eq("id", id);
      if (expectedAt) query.eq("updated_at", expectedAt);
      const { data, error } = await query.select("*").maybeSingle();
      if (error) fail("평가 행 수정", error);
      if (!data) throw new LedgerStoreError(expectedAt ? "STALE" : "PGRST116", "평가 행 수정");
      return data as AssessmentRow;
    },
    async knownHazardIds(scope, ids) {
      const known = new Set<string>();
      for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await client.from("ra_hazards").select("id")
          .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId)
          .in("id", ids.slice(i, i + 100));
        if (error) fail("위험요인 조회", error);
        for (const row of data ?? []) known.add(row.id);
      }
      return known;
    },
    async issueHazards(scope, cycleId, count) {
      if (count === 0) return [];
      const rows = Array.from({ length: count }, () => withScope(scope, { id: crypto.randomUUID(), issued_in_cycle_id: cycleId }));
      const { error } = await client.from("ra_hazards").insert(rows);
      if (error) fail("위험요인 발급", error);
      return rows.map(row => row.id);
    },
    async listRecordArtifacts(scope, cycleId) {
      const groups = await Promise.all((["tbm", "education", "broadcast"] as const).map(async template => {
        return pages<RecordArtifact>("발행 자료 조회", client.from("ra_artifacts").select("id,edition,issued_at,template_id,template_version")
          .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId)
          .eq("cycle_id", cycleId).eq("template_id", template).order("issued_at", { ascending: false }).order("id"));
      }));
      return groups.flat();
    },
    async findArtifact(scope, cycleId, sha256) {
      const { data, error } = await scoped("ra_artifacts", scope).eq("cycle_id", cycleId).eq("sha256", sha256).maybeSingle();
      if (error) fail("발행 파일 조회", error);
      return data as ArtifactRow | null;
    },
    async insertArtifact(scope, row) {
      const { data, error } = await client.from("ra_artifacts").insert(withScope(scope, row)).select("*").single();
      if (error) fail("발행 파일 기록", error);
      return data as ArtifactRow;
    },
    async updateScaleBoundary(scope, cycleId, id, boundary) {
      const { data, error } = await client.from("ra_scales").update({ acceptable_boundary: boundary })
        .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId).eq("cycle_id", cycleId).eq("id", id).select("*").single();
      if (error) fail("판단 기준 저장", error);
      return data as ScaleRow;
    },
    async insertScaleRow(scope, row) {
      const { data, error } = await client.from("ra_scales").insert(withScope(scope, row)).select("id").single();
      if (error) fail("척도 저장", error);
      return data as { id: string };
    },
    async insertAction(scope, row) {
      const { data, error } = await client.from("ra_actions").insert(withScope(scope, row)).select("*").single();
      if (error) fail("조치 저장", error);
      return data as ActionRow;
    },
    async getAction(scope, id) {
      const { data, error } = await scoped("ra_actions", scope).eq("id", id).maybeSingle();
      if (error) fail("조치 조회", error);
      return (data ?? null) as ActionRow | null;
    },
    async listActionEvents(scope, cycleId) {
      return pages<ActionEventRow>("조치 이력 조회", scoped("ra_action_events", scope).eq("cycle_id", cycleId).order("occurred_at").order("id"));
    },
    async insertActionEvent(scope, row) {
      const { data, error } = await client.from("ra_action_events").insert(withScope(scope, row)).select("*").single();
      if (error) fail("조치 이력 저장", error);
      return data as ActionEventRow;
    },
    async insertParticipation(scope, row) {
      const { data, error } = await client.from("ra_participation").insert(withScope(scope, row)).select("*").single();
      if (error) fail("참여 기록 저장", error);
      return data as ParticipationRow;
    },
    async insertSharing(scope, row) {
      const { data, error } = await client.from("ra_sharing").insert(withScope(scope, row)).select("*").single();
      if (error) fail("공유 기록 저장", error);
      return data as SharingRow;
    },
    async getRecordArtifact(scope, cycleId, id, template) {
      const { data, error } = await client.from("ra_artifacts").select("id,edition,issued_at,template_id,template_version")
        .eq("organization_id", scope.organizationId).eq("site_id", scope.siteId)
        .eq("cycle_id", cycleId).eq("template_id", template).eq("id", id).maybeSingle();
      if (error) fail("발행 자료 조회", error);
      return data as RecordArtifact | null;
    },
    async insertDecision(scope, row) {
      const { data, error } = await client.from("ra_decisions").insert(withScope(scope, row)).select("*").single();
      if (error) fail("결정 저장", error);
      return data as DecisionRow;
    },
    async listDecisions(scope, cycleId) {
      return pages<DecisionRow>("결정 조회", scoped("ra_decisions", scope).eq("cycle_id", cycleId).order("decided_at").order("id"));
    }
  };
}
