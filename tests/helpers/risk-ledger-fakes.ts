// 원장 서비스 시험용 가짜 — 메모리 원장(범위 필터를 진짜처럼 건다) + 가짜 작업자.
// 가짜 「파일」 = JSON({sheets, extracts}). 작업자 fill 은 칸 값을 그 JSON 에 적어 새 「파일」로 올린다.
import { createHash, randomUUID } from "node:crypto";
import type { LedgerScopeReader } from "@/lib/risk-v0/ledger-scope";
import type { TbmSnapshot } from "@/lib/risk-v0/tbm-snapshot";
import type { RecordArtifact, ActionEventRow, ActionRow, ArtifactRow, AssessmentRow, BindingRow, CycleRow, DecisionRow, LedgerStore, ParticipationRow, ScaleRow, Scope, SharingRow, SourceFileRow } from "@/lib/risk-v0/ledger-store";
import { LedgerStoreError } from "@/lib/risk-v0/ledger-store";
import { TBM_LOG_LABEL } from "@/lib/risk-v0/legal-records";
import type { ExtractXlsxRowsResult, FillCell, FillRows, XlsxSheetInfo } from "@/lib/risk-v0/office-contract";
import type { MemoryRiskFileStore } from "@/lib/risk-v0/file-store";
import type { OfficeJobRequest, OfficeJobSuccess, OfficeJobWarning } from "@/lib/risk-v0/office-worker-client";

/** extractWarnings — 시트마다 작업자 xlsx.extract 가 돌려줄 경고(없으면 []) */
export type FakeWorkbook = { sheets: XlsxSheetInfo[]; extracts: Record<string, ExtractXlsxRowsResult>; extractWarnings?: Record<string, OfficeJobWarning[]> };

export function sheetInfo(name: string, dims: string, extra: Partial<XlsxSheetInfo> = {}): XlsxSheetInfo {
  return { name, dims, merges: [], formulaCells: 0, conditionalRules: 0, validations: [], images: 0, ...extra };
}

export function encodeWorkbook(book: FakeWorkbook): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(book));
}

function decode(bytes: Uint8Array): FakeWorkbook {
  return JSON.parse(new TextDecoder().decode(bytes)) as FakeWorkbook;
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function setCell(extract: ExtractXlsxRowsResult, address: string, value: unknown) {
  const match = /^([A-Z]+)(\d+)$/u.exec(address)!;
  const [, col, rowText] = match;
  const rowNumber = Number(rowText);
  if (!extract.headers.includes(col) && rowNumber > 1) extract.headers.push(col);
  let row = extract.rows.find((r) => r.rowNumber === rowNumber);
  if (!row) {
    row = { rowNumber, cells: {} };
    extract.rows.push(row);
    extract.rows.sort((a, b) => a.rowNumber - b.rowNumber);
  }
  const key = Object.keys(row.cells).find((k) => row!.cells[k].cell === address) ?? col;
  row.cells[key] = { cell: address, raw: value as never };
}

/** 가짜 작업자 — 서명 URL 을 메모리 저장소로 검사·읽기·쓰기 */
export function fakeWorker(mem: MemoryRiskFileStore, log: OfficeJobRequest[] = []) {
  return async function runJob<T>(request: OfficeJobRequest): Promise<OfficeJobSuccess<T>> {
    log.push(request);
    const meta = { op: request.op, engine: { name: "k-labor/office", version: "0.0.0-fake", commit: "fake", dirty: false } };
    const input = request.inputUrl ? mem.get(request.inputUrl) : null;
    const book = input ? decode(input) : null;
    const inputInfo = input ? { sha256: sha(input), bytes: input.length } : undefined;
    if (request.op === "xlsx.inspect") {
      return { ok: true, op: request.op, data: { sheets: book!.sheets, definedNames: [], inputCandidates: [] } as T, warnings: [], input: inputInfo, meta };
    }
    if (request.op === "xlsx.extract") {
      const sheet = String(request.args?.sheet);
      const extract = book!.extracts[sheet];
      return { ok: true, op: request.op, data: { sheet, headers: extract.headers, rows: extract.rows } as T, warnings: book!.extractWarnings?.[sheet] ?? [], input: inputInfo, meta };
    }
    if (request.op === "xlsx.fill") {
      const next: FakeWorkbook = JSON.parse(JSON.stringify(book));
      const cells = (request.args?.cells ?? []) as FillCell[];
      for (const cell of cells) setCell(next.extracts[cell.sheet], cell.cell, cell.value);
      const rows = request.args?.rows as FillRows | undefined;
      if (rows) {
        rows.data.forEach((record, index) => {
          for (const [col, key] of Object.entries(rows.columns)) if (record[key] !== undefined) setCell(next.extracts[rows.sheet], `${col}${rows.startRow + index}`, record[key]);
        });
      }
      const out = encodeWorkbook(next);
      mem.put(request.outputUrl!, out);
      return {
        ok: true,
        op: request.op,
        data: { changedCells: cells.map((c) => ({ sheet: c.sheet, cell: c.cell })), preserved: { allSame: !rows }, fullCalcOnLoad: true } as T,
        warnings: [],
        input: inputInfo,
        output: { sha256: sha(out), bytes: out.length, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
        meta
      };
    }
    if (request.op === "xlsx.make") {
      // 표준 서식 대신 받은 spec 을 그대로 올린다(시험이 내용을 읽을 수 있게)
      const out = new TextEncoder().encode(JSON.stringify({ spec: request.args?.spec }));
      mem.put(request.outputUrl!, out);
      return {
        ok: true,
        op: request.op,
        data: { sheets: [] } as T,
        warnings: [],
        output: { sha256: sha(out), bytes: out.length, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
        meta
      };
    }
    if (request.op === "pptx.meeting") {
      // 덱 대신 받은 스냅숏을 그대로 올린다(시험이 내용을 읽을 수 있게)
      const out = new TextEncoder().encode(JSON.stringify({ kind: request.args?.kind, snapshot: request.args?.snapshot }));
      mem.put(request.outputUrl!, out);
      return {
        ok: true,
        op: request.op,
        data: { slides: [{ no: 1, title: "표지", anchors: [] }], overflowEstimates: [] } as T,
        warnings: [],
        output: { sha256: sha(out), bytes: out.length, contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
        meta
      };
    }
    if (request.op === "pptx.education") {
      const out = new TextEncoder().encode(JSON.stringify({ snapshot: request.args?.snapshot }));
      mem.put(request.outputUrl!, out);
      return {
        ok: true,
        op: request.op,
        data: { slides: [{ no: 1, code: "E1", title: "표지" }], summary: {}, shown: [], omitted: [], overflowEstimates: [] } as T,
        warnings: [],
        output: { sha256: sha(out), bytes: out.length, contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
        meta
      };
    }
    if (request.op === "pptx.broadcast") {
      const out = new TextEncoder().encode(JSON.stringify({ snapshot: request.args?.snapshot }));
      mem.put(request.outputUrl!, out);
      return {
        ok: true,
        op: request.op,
        data: { slides: [{ no: 1, code: "B1", title: "요약" }], opinionResults: [], overflowEstimates: [] } as T,
        warnings: [],
        output: { sha256: sha(out), bytes: out.length, contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
        meta
      };
    }
    if (request.op === "pptx.tbm") {
      const snapshot = request.args?.snapshot as TbmSnapshot;
      const picks = snapshot.tasks.map(task => ({ taskId: task.id,
        shown: task.hazards.slice(0, 3).map(hazard => hazard.id), omitted: task.hazards.slice(3).map(hazard => hazard.id) }));
      // 덱 대신 받은 스냅숏을 그대로 올린다(시험이 내용을 읽을 수 있게)
      const out = new TextEncoder().encode(JSON.stringify({ snapshot: request.args?.snapshot }));
      mem.put(request.outputUrl!, out);
      return {
        ok: true,
        op: request.op,
        data: { slides: [{ no: 1, code: "T1", title: "작업", anchors: [] }], picks, overflowEstimates: [] } as T,
        warnings: [],
        output: { sha256: sha(out), bytes: out.length, contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
        meta
      };
    }
    throw new Error(`가짜 작업자가 모르는 op: ${request.op}`);
  };
}

type Org = { id: string; name: string; owner_id: string | null };
type Site = { id: string; organization_id: string; name: string };

/** 메모리 원장 — 진짜 저장소처럼 모든 조회에 (조직, 사업장)을 건다. FK 대신 같은 범위 검사만 한다. */
export function memoryLedger(orgs: Org[], sites: Site[]) {
  const cycles: CycleRow[] = [];
  const sources: (SourceFileRow & { created_by?: string })[] = [];
  const bindings: BindingRow[] = [];
  const assessments: AssessmentRow[] = [];
  const hazards: { id: string; organization_id: string; site_id: string }[] = [];
  const artifacts: (ArtifactRow & { template_id: string | null })[] = [];
  const scales: ScaleRow[] = [];
  const actions: ActionRow[] = [];
  const participation: ParticipationRow[] = [];
  const sharing: SharingRow[] = [];
  const actionEvents: (ActionEventRow & { organization_id: string; site_id: string })[] = [];
  const decisions: (DecisionRow & { organization_id: string; site_id: string })[] = [];
  /** 013 ra_guard_child('frozen') 흉내 — 확정 회차의 평가·결정 행은 추가·수정 불가 */
  const frozen = (cycleId: string) => cycles.some((c) => c.id === cycleId && c.status === "confirmed");
  const inScope = <T extends { organization_id: string; site_id: string }>(scope: Scope) => (row: T) => row.organization_id === scope.organizationId && row.site_id === scope.siteId;
  const now = () => new Date().toISOString();

  const reader: LedgerScopeReader = {
    async organizationOwner(id) {
      const org = orgs.find((o) => o.id === id);
      return org ? { ownerId: org.owner_id } : null;
    },
    async siteOrganization(id) {
      const site = sites.find((s) => s.id === id);
      return site ? { organizationId: site.organization_id } : null;
    }
  };

  const store: LedgerStore = {
    async organizationsOwnedBy(userId) {
      return orgs.filter((o) => o.owner_id === userId).map((o) => ({ id: o.id, name: o.name }));
    },
    async sitesOf(ids) {
      return sites.filter((s) => ids.includes(s.organization_id));
    },
    async renameOrganization(id, name) {
      const org = orgs.find((o) => o.id === id);
      if (org) org.name = name;
      return Boolean(org);
    },
    async renameSite(scope, name) {
      const site = sites.find((s) => s.id === scope.siteId && s.organization_id === scope.organizationId);
      if (site) site.name = name;
      return Boolean(site);
    },
    async siteInUse(scope) {
      return cycles.some(inScope(scope)) || hazards.some(inScope(scope)) ? "cycle" : null;
    },
    async deleteSite(scope) {
      if (cycles.some(inScope(scope))) throw new LedgerStoreError("23503", "ra_cycles_site_fk");
      const index = sites.findIndex((s) => s.id === scope.siteId && s.organization_id === scope.organizationId);
      if (index >= 0) sites.splice(index, 1);
    },
    async listCycles(scope) {
      return cycles.filter(inScope(scope));
    },
    async getCycle(scope, id) {
      return cycles.filter(inScope(scope)).find((c) => c.id === id) ?? null;
    },
    async insertCycle(scope, row) {
      if (row.id && cycles.some(c => c.id === row.id)) throw new LedgerStoreError("23505", "ra_cycles_pkey");
      // 013 ra_cycles_label_uq (site_id, cycle_label, revision_no) — 새 회차는 판 1
      if (cycles.some((c) => c.site_id === scope.siteId && c.cycle_label === row.cycle_label && c.revision_no === 1)) throw new LedgerStoreError("23505", "ra_cycles_label_uq");
      const cycle: CycleRow = {
        id: row.id ?? randomUUID(),
        created_by: row.created_by,
        organization_id: scope.organizationId,
        site_id: scope.siteId,
        cycle_label: row.cycle_label,
        assessment_type: row.assessment_type,
        revision_no: 1,
        previous_cycle_id: row.previous_cycle_id,
        status: "draft",
        conducted_from: null,
        conducted_to: null,
        person_in_charge: null,
        measures_completed_on: null,
        retention_until: null,
        confirmed_at: null,
        confirmed_by_name: null,
        created_at: now()
      };
      cycles.push(cycle);
      return cycle;
    },
    async confirmCycle(scope, id, patch) {
      const cycle = cycles.filter(inScope(scope)).find((c) => c.id === id);
      if (!cycle) throw new LedgerStoreError("PGRST116", "없음");
      if (cycle.status === "confirmed") throw new LedgerStoreError("RA001", "확정 회차");
      Object.assign(cycle, patch, { status: "confirmed", confirmed_at: now() });
      return cycle;
    },
    async updateCycle(scope, id, patch) {
      const cycle = cycles.filter(inScope(scope)).find((c) => c.id === id);
      if (!cycle) throw new LedgerStoreError("PGRST116", "없음");
      if (cycle.status === "confirmed") throw new LedgerStoreError("RA001", "확정 회차");
      Object.assign(cycle, patch);
      return cycle;
    },
    async listScales(scope, cycleId) {
      return scales.filter((s) => s.cycle_id === cycleId && inScope(scope)(s as unknown as { organization_id: string; site_id: string }));
    },
    async listActions(scope, cycleId) {
      return actions.filter(inScope(scope)).filter((a) => a.cycle_id === cycleId);
    },
    async deleteRecord(scope, cycleId, kind, id) {
      const rows = kind === "participation" ? participation : sharing;
      const index = rows.findIndex(row => inScope(scope)(row) && row.cycle_id === cycleId && row.id === id);
      if (index < 0) return false;
      const row = rows[index];
      if (kind === "sharing" && (row.method === "safety_education" ||
        (row.method === "periodic_meeting" && row.method_detail === TBM_LOG_LABEL))) return false;
      rows.splice(index, 1);
      return true;
    },
    async listParticipation(scope, cycleId) {
      return participation.filter(inScope(scope)).filter((p) => p.cycle_id === cycleId);
    },
    async listSharing(scope, cycleId) {
      return sharing.filter(inScope(scope)).filter((p) => p.cycle_id === cycleId);
    },
    async insertSourceFile(scope, row) {
      if (sources.some((s) => s.cycle_id === row.cycle_id && s.sha256 === row.sha256)) throw new LedgerStoreError("23505", "중복");
      const source = { ...row, organization_id: scope.organizationId, site_id: scope.siteId, received_at: now() } as SourceFileRow;
      sources.push(source);
      return source;
    },
    async getSourceFile(scope, id) {
      return sources.filter(inScope(scope)).find((s) => s.id === id) ?? null;
    },
    async listSourceFiles(scope, cycleId) {
      return sources.filter(inScope(scope)).filter((s) => s.cycle_id === cycleId);
    },
    async insertBinding(scope, row) {
      const binding = { ...row, id: randomUUID(), organization_id: scope.organizationId, site_id: scope.siteId, created_at: now() } as BindingRow;
      bindings.push(binding);
      return binding;
    },
    async listBindings(scope, cycleId) {
      return bindings.filter(inScope(scope)).filter((b) => b.cycle_id === cycleId);
    },
    async insertScale(scope, row) {
      const scale = { ...row, id: randomUUID(), organization_id: scope.organizationId, site_id: scope.siteId } as ScaleRow & { organization_id: string; site_id: string };
      scales.push(scale);
      return { id: scale.id };
    },
    async insertAssessments(scope, rows) {
      const out = rows.map((r) => ({ ...r, id: r.id ?? randomUUID(), updated_at: now(), organization_id: scope.organizationId, site_id: scope.siteId }) as AssessmentRow);
      for (const row of out) {
        if (assessments.some(a => a.id === row.id)) throw new LedgerStoreError("23505", "ra_assessments_pkey");
        if (frozen(row.cycle_id)) throw new LedgerStoreError("RA001", "확정 회차");
        if (row.hazard_id && !hazards.some((h) => h.id === row.hazard_id && inScope(scope)(h))) throw new LedgerStoreError("23503", "FK");
        if (row.hazard_id && [...assessments, ...out].some((a) => a !== row && a.cycle_id === row.cycle_id && a.hazard_id === row.hazard_id)) throw new LedgerStoreError("23505", "(cycle_id, hazard_id)");
      }
      assessments.push(...out);
      return out;
    },
    async listAssessments(scope, cycleId) {
      return assessments.filter(inScope(scope)).filter((a) => a.cycle_id === cycleId);
    },
    async getAssessment(scope, id) {
      return assessments.filter(inScope(scope)).find((a) => a.id === id) ?? null;
    },
    async updateAssessment(scope, id, patch, expectedAt) {
      const row = assessments.filter(inScope(scope)).find((a) => a.id === id);
      if (!row) throw new LedgerStoreError("PGRST116", "없음");
      if (frozen(row.cycle_id)) throw new LedgerStoreError("RA001", "확정 회차");
      if (expectedAt && row.updated_at !== expectedAt) throw new LedgerStoreError("STALE", "Version mismatch");
      Object.assign(row, patch, { updated_at: new Date(Math.max(Date.now(), Date.parse(row.updated_at!) + 1)).toISOString() });
      return row;
    },
    async knownHazardIds(scope, ids) {
      return new Set(hazards.filter(inScope(scope)).filter((h) => ids.includes(h.id)).map((h) => h.id));
    },
    async issueHazards(scope, _cycleId, count) {
      const ids = Array.from({ length: count }, () => randomUUID());
      hazards.push(...ids.map((id) => ({ id, organization_id: scope.organizationId, site_id: scope.siteId })));
      return ids;
    },
    async listRecordArtifacts(scope, cycleId) {
      return artifacts.filter(inScope(scope)).filter((a) => a.cycle_id === cycleId && ["tbm", "education", "broadcast"].includes(a.template_id ?? "")) as RecordArtifact[];
    },
    async findArtifact(scope, cycleId, sha256) {
      return artifacts.filter(inScope(scope)).find(a => a.cycle_id === cycleId && a.sha256 === sha256) ?? null;
    },
    async insertArtifact(scope, row) {
      if (artifacts.some(a => a.cycle_id === row.cycle_id && a.sha256 === row.sha256)) throw new LedgerStoreError("23505", "ra_artifacts_cycle_sha");
      const artifact = { ...row, organization_id: scope.organizationId, site_id: scope.siteId, issued_at: now() } as unknown as ArtifactRow & { template_id: string | null };
      artifacts.push(artifact);
      return artifact;
    },
    async listOrgScales(scope) {
      return scales.filter((s) => (s as unknown as { organization_id: string }).organization_id === scope.organizationId);
    },
    async setCycleScale(scope, cycleId, scaleId, method) {
      const rows = assessments.filter(inScope(scope)).filter((a) => a.cycle_id === cycleId);
      if (rows.length && cycles.find((c) => c.id === cycleId)?.status === "confirmed") throw new LedgerStoreError("RA001", "확정 회차");
      for (const row of rows) Object.assign(row, { scale_id: scaleId, method });
      return rows.length;
    },
    async updateScaleBoundary(scope, cycleId, id, boundary) {
      const row = (await this.listScales(scope, cycleId)).find((scale) => scale.id === id);
      if (!row) throw new Error("척도 없음");
      row.acceptable_boundary = boundary;
      return row;
    },
    async insertScaleRow(scope, row) {
      if (scales.some((s) => s.cycle_id === row.cycle_id && s.scale_key === row.scale_key)) throw new LedgerStoreError("23505", "중복");
      const scale = { ...row, id: randomUUID(), organization_id: scope.organizationId, site_id: scope.siteId } as ScaleRow & { organization_id: string; site_id: string };
      scales.push(scale);
      return { id: scale.id };
    },
    async insertAction(scope, row) {
      const action: ActionRow = {
        ...row,
        id: randomUUID(),
        organization_id: scope.organizationId,
        site_id: scope.siteId,
        status: "planned",
        started_on: null,
        evidence_refs: [],
        effect_checked_on: null,
        effect_checked_by: null,
        created_at: now()
      };
      actions.push(action);
      return action;
    },
    async getAction(scope, id) {
      return actions.filter(inScope(scope)).find((a) => a.id === id) ?? null;
    },
    async listActionEvents(scope, cycleId) {
      return actionEvents.filter(inScope(scope)).filter((e) => e.cycle_id === cycleId);
    },
    async insertActionEvent(scope, row) {
      // 013 ra_apply_action_event 흉내: 이전 상태 불일치 = RA005, 맞으면 조치 현재 칸 갱신
      const action = actions.filter(inScope(scope)).find((a) => a.id === row.action_id);
      if (!action) throw new LedgerStoreError("RA005", "조치 없음");
      if (action.status !== row.from_status) throw new LedgerStoreError("RA005", "이전 상태 불일치");
      const event = { ...row, id: randomUUID(), organization_id: scope.organizationId, site_id: scope.siteId, occurred_at: now() };
      actionEvents.push(event);
      action.status = row.to_status;
      action.evidence_refs = [...(action.evidence_refs as unknown[]), ...(row.evidence_refs as unknown[])] as never;
      if (row.to_status === "effect_verified") Object.assign(action, { effect_checked_on: row.checked_on, effect_checked_by: row.checked_by });
      return event;
    },
    async insertParticipation(scope, row) {
      const out = { ...row, id: randomUUID(), organization_id: scope.organizationId, site_id: scope.siteId, created_at: now() } as ParticipationRow;
      participation.push(out);
      return out;
    },
    async insertSharing(scope, row) {
      const out = { ...row, id: randomUUID(), organization_id: scope.organizationId, site_id: scope.siteId, created_at: now() } as SharingRow;
      sharing.push(out);
      return out;
    },
    async getRecordArtifact(scope, cycleId, id, template) {
      const artifact = artifacts.find(a => inScope(scope)(a) && a.cycle_id === cycleId && a.id === id && a.template_id === template);
      return artifact ? artifact as RecordArtifact : null;
    },
    async insertDecision(scope, row) {
      if (frozen(row.cycle_id)) throw new LedgerStoreError("RA001", "확정 회차");
      const out = { ...row, id: randomUUID(), organization_id: scope.organizationId, site_id: scope.siteId, decided_at: now() };
      decisions.push(out);
      return out;
    },
    async listDecisions(scope, cycleId) {
      return decisions.filter(inScope(scope)).filter((d) => d.cycle_id === cycleId);
    }
  };
  return { store, reader, tables: { cycles, sources, bindings, assessments, hazards, artifacts, scales, actions, actionEvents, participation, sharing, decisions } };
}
