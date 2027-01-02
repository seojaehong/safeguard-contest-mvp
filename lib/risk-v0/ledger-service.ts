import { FIELD_GUIDE } from "./first-time/choices";
// 경로 A 수직 조각 — 올리기 → 추출·바인딩 검수 → 원장 저장 → 확정(위험요인 ID 발급) → 같은 서식 내려받기(ID 실음)
// → 그 파일 재업로드 시 ID 로 결정적 매칭. (PRD v1.1 §4 경로 A, FR-01·02·04·08·11·17)
//
// ★ 서버는 고객 파일을 열지 않는다. 파싱·채우기는 작업자(xlsx.inspect·extract·fill)가 서명 URL 로 한다.
// ★ 요청마다 assertLedgerScope(조직 소유자·사업장 소속) → 저장소는 모든 조회에 (조직, 사업장)을 건다.
//   클라이언트가 보낸 회차·파일·평가 id 가 범위 밖이면 「없음」(404)이다.
// ★ 저장 경로·sha256·크기는 서버(DB id)·작업자 응답에서만 온다. 브라우저 값은 쓰지 않는다.
// ★ 사이트 AI 호출 0. 바인딩 후보는 머리글 사전, 확정은 사람.
import { ACTION_TRANSITIONS, CONTROL_STAGES, transitionError } from "@/lib/risk-v0/action-status";
import { artifactPath, assertStoragePath, sourcePath, type RiskFileStore } from "@/lib/risk-v0/file-store";
import { matchHazardIds, type IdMatchResult } from "@/lib/risk-v0/id-match";
import {
  COURSE_LABEL, evidenceStrings, isResultSharingMethod, nameKeysIn, parseParticipation, parseSharing, parseTbmLog, TBM_LOG_LABEL,
  PARTICIPATION_STAGES, PARTICIPATION_METHODS, SHARING_METHODS
} from "@/lib/risk-v0/legal-records";
import { assertLedgerScope, LedgerScopeError, type LedgerScopeReader } from "@/lib/risk-v0/ledger-scope";
import { LedgerStoreError, type AssessmentRow, type BindingRow, type ActionRow, type CycleRow, type DecisionRow, type ParticipationRow, type SharingRow, type RecordArtifact, type LedgerStore, type ScaleRow, type Scope } from "@/lib/risk-v0/ledger-store";
import type { ExtractXlsxRowsResult, FillHiddenColumns, FillXlsxData, InspectXlsxData, XlsxRaw, XlsxSheetInfo } from "@/lib/risk-v0/office-contract";
import {
  buildV0WorkbookSpec, PARTICIPATION_STEPS, SHARING_ITEMS,
  PARTICIPATION_METHODS as PARTICIPATION_LABELS, SHARING_METHODS as SHARING_LABELS
} from "@/lib/risk-v0/workbook-spec";
import type { ReadFirstTimeIndustry } from "@/lib/risk-v0/first-time/industries";
import type { FirstTimeOrigin } from "@/lib/risk-v0/first-time/draft";
import { firstTimeDraft, firstTimeJobs, firstTimePreview, type FirstTimeInput } from "@/lib/risk-v0/first-time/assessment";
import { LedgerServiceError } from "@/lib/risk-v0/ledger-error";
import type { ReportKind } from "@/lib/risk-v0/report-kinds";

/** 처음 하는 소규모 사업장 기본 척도 — 3단계 판단(상·중·하). 결과 화면에서 바꿀 수 있다(연구 문서 6절 3번) */
export const FIRST_TIME_SCALE = "three_level_v1" as const;
/** 공정 코드 하나 → 라이브러리 제안(엔진 정렬 그대로). route 가 service role 조회기로 넣는다 */
export type { FirstTimeSuggest } from "@/lib/risk-v0/first-time/assessment";
import type { OfficeJobRequest, OfficeJobSuccess } from "@/lib/risk-v0/office-worker-client";
import {
  LEDGER_FIELDS,
  SCALE_AXES,
  TARGET_KEYS,
  bindingForHeaderRows,
  otherTables,
  shiftedTableRow,
  buildRowDrafts,
  lastRowOf,
  proposeSheetBinding,
  validateSheetBinding,
  type CellOriginal,
  type ColumnBinding,
  type LedgerField,
  type RowDraft,
  type ScaleAxis,
  type SheetBinding,
  type TargetKey
} from "@/lib/risk-v0/sheet-binding";
import { todayTasks } from "@/lib/risk-v0/today-task";
import { DEFAULT_QUALITY_POLICY, evaluateQuality, qualityGate, retentionProgress, summarize, type QualityFinding, type QualityInput, type QualityPolicy } from "@/lib/risk-v0/quality";
import type { ContentPreviousRow, ContentReference } from "@/lib/risk-v0/quality-content";
import { toExtractResult } from "@/lib/risk-v0/extract-mapping";
import { findRecordTraces, type RecordTrace } from "@/lib/risk-v0/trial-records";
import { BUILDING } from "./first-time/choices";
import { ASSESSMENT_TYPE_LABEL } from "./result-view";
import { V0_SHEET_NAMES } from "./sheet-binding";
import { decideSheets, isStandardWorkbook, readStandardCover, proposeFromExtract, type SheetDecision, type SheetProposal } from "@/lib/risk-v0/proposal";
import { planWriteback, writebackIntendedCells, type WritebackRow } from "@/lib/risk-v0/writeback";
import { ledgerRowToV0Row, meetingHead } from "@/lib/risk-v0/meeting-export";
import { buildMeetingSnapshot } from "@/lib/risk-v0/meeting-snapshot";
import { EDUCATION_MEASURE_FIT, TBM_MEASURE_FIT, buildTbmSnapshot, tbmTaskLabel } from "@/lib/risk-v0/tbm-snapshot";
import { RISK_V0_ACCEPTABLE, rowKey } from "@/lib/risk-v0/row";
import { SCALE_IDS, isScaleId } from "@/lib/risk-v0/scale-registry";
import { boundaryGrades, type GradeManagement, type ScaleBoundary, applyRiskInput, BUILTIN_SPECS, dominantScaleId, inheritedScale, shapeOf, specFromRow, validateCustomScale, viewOf, type CustomScaleInput, type ScaleSpec, type ScaleView } from "@/lib/risk-v0/scale-spec";
import type { Json } from "@/lib/supabase-admin";

export type RunOfficeJob = <T>(request: OfficeJobRequest) => Promise<OfficeJobSuccess<T>>;

export type LedgerServiceDeps = {
  store: LedgerStore;
  files: RiskFileStore;
  runJob: RunOfficeJob;
  scopeReader: LedgerScopeReader;
  workspace?: import("./ledger-workspace").WorkspaceWriter;
  newId: () => string;
  /** KST 오늘(YYYY-MM-DD). 기본 = 시스템 시각 + 9시간 */
  today?: () => string;
  /** 필수 누락 시 확정 정책(PRD §13-2 미결). 기본 reason */
  qualityPolicy?: QualityPolicy;
  /** 내용 점검(RQ-Q01·Q02) 참고 데이터 — 라이브러리 집계(content-reference, service role). 없거나 실패하면 그 두 규칙만 건너뛴다 */
  contentReference?: (query: ContentCodes) => Promise<ContentReference | null>;
};

/** 내용 점검 누락 후보(RQ-Q01)에 쓰는 업종(소분류)·공정 코드. 회차·사이트에 저장 칸이 없어(024 안) 점검 요청 인자로만 받는다 */
export type ContentCodes = { sclsfCd?: string; procCd?: string };

export function kstToday(now: number = Date.now()): string {
  return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;

const CARD_MANIFEST = "tbm-v1:";
type PrintedRisk = { id: string; task: string; hazard: string };

function cardDetails(card: RecordArtifact): Pick<RecordArtifact, "id" | "edition" | "issued_at"> & {
  workDate: string | null; shownRisks?: PrintedRisk[]; shownAssessmentIds?: string[];
} {
  const base = { id: card.id, edition: card.edition, issued_at: card.issued_at,
    workDate: / TBM 카드 (\d{4}-\d{2}-\d{2})$/u.exec(card.edition)?.[1] ?? null };
  if (!card.template_version?.startsWith(CARD_MANIFEST)) return base;
  const risks: unknown = JSON.parse(card.template_version.slice(CARD_MANIFEST.length));
  if (!Array.isArray(risks) || !risks.every((risk: Partial<PrintedRisk> | null) =>
    risk && typeof risk.id === "string" && typeof risk.task === "string" && typeof risk.hazard === "string")) {
    throw new LedgerServiceError(500, "BAD_CARD", "발행한 카드의 위험 목록을 확인할 수 없어요.");
  }
  const shownRisks: PrintedRisk[] = risks;
  return { ...base, shownRisks, shownAssessmentIds: shownRisks.map(risk => risk.id) };
}

function exportFileName(base: string, label: string, extension: "xlsx" | "pptx") {
  const name = extension === "xlsx" ? `${base}_SafeClaw_${label}.xlsx` : `${base}_${label}_SafeClaw.pptx`;
  return name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/gu, "_");
}

function educationFileLabel(course: keyof typeof COURSE_LABEL, date: string) {
  return `위험성평가교안_${COURSE_LABEL[course].replace(/ /g, "")}_${date}`;
}

function educationEdition(edition: string) {
  for (const [course, label] of Object.entries(COURSE_LABEL)) {
    const date = edition.slice(-10);
    if (ISO_DATE.test(date) && edition.endsWith(` 교안(${label}) ${date}`)) return { course: course as keyof typeof COURSE_LABEL, date };
  }
  return null;
}

export { LedgerServiceError } from "@/lib/risk-v0/ledger-error";

const DECISION_STATUS: readonly DecisionRow["status"][] = ["adopted", "modified", "deferred", "rejected"];

/** 013 의 roster_ref(명부 참조) 칸은 API 로 내보내지 않는다(실명 수용 여부 미결) */
function withoutRoster<T extends object>(row: T): T {
  const { roster_ref: _roster, ...rest } = row as T & { roster_ref?: unknown };
  return rest as T;
}

function workbookRecords(participation: readonly ParticipationRow[], sharing: readonly SharingRow[], artifacts: readonly RecordArtifact[], names?: ReadonlyMap<string, string>) {
  const references = new Map<string, string>();
  for (const { template_id, id } of artifacts) {
    const prefix = { broadcast: "사용 전파본 · ", education: "사용 교안 · ", tbm: "사용 카드 " }[template_id];
    references.set(prefix + id, prefix + "확인됨");
  }
  const yesNo = (value: boolean | null) => value === null ? "미기재" : value ? "예" : "아니오";
  const participants = participation.map(p => ({
    step: PARTICIPATION_STEPS[PARTICIPATION_STAGES.findIndex(s => s.key === p.stage)],
    date: kstToday(Date.parse(p.held_at)),
    participants: [
      `${p.participant_count}명`, p.participant_roles, names?.get(p.id),
      p.principal_worker_count != null && `도급인 ${p.principal_worker_count}명`,
      p.contractor_worker_count != null && `수급인 ${p.contractor_worker_count}명`
    ].filter(Boolean).join(" · "),
    how: PARTICIPATION_LABELS[PARTICIPATION_METHODS.findIndex(m => m.key === p.method)],
    workerRep: `요구 ${yesNo(p.worker_rep_requested)} · 참여 ${yesNo(p.worker_rep_participated)}`,
    note: [p.method_detail, p.walkthrough_exception_reason, p.note].filter(Boolean).join("\n")
  }));
  const shares = sharing.map(s => ({
    item: s.timing === "before" ? SHARING_ITEMS[0] : isResultSharingMethod(s) ? SHARING_ITEMS[1] : "결과 공유 확인 필요",
    date: kstToday(Date.parse(s.shared_at)),
    how: SHARING_LABELS[SHARING_METHODS.findIndex(m => m.key === s.method)],
    audience: s.audience_count == null ? s.audience : `${s.audience} · ${s.audience_count}명`,
    newWorkers: yesNo(s.for_new_or_changed_workers),
    note: [s.method_detail, s.note, ...evidenceStrings(s.evidence_refs).map(ref => references.get(ref) ?? ref)].filter(Boolean).join("\n")
  }));
  return { participation: participants, sharing: shares };
}

function refuseNames(body: Record<string, unknown>): void {
  const found = nameKeysIn(body);
  if (found.length) throw new LedgerServiceError(400, "NAMES_NOT_ACCEPTED", `근로자 실명·명부는 받지 않는다(역할·인원수만): ${found.join(", ")}`);
}

const MAX_SHEETS = 12;
const ASSESSMENT_TYPES = ["initial", "regular", "ad_hoc", "continuous"] as const;
const ACCEPTABLE: readonly AssessmentRow["acceptable"][] = RISK_V0_ACCEPTABLE;
/** ra_assessments 의 개별 칸으로 가는 원장 칸. 나머지는 raw_values.extra */
const DEDICATED: Partial<Record<LedgerField, keyof AssessmentRow>> = {
  location: "location",
  process: "process",
  task: "task",
  equipment: "equipment",
  hazardCategory: "hazard_category",
  cause: "cause",
  accidentType: "accident_type",
  hazard: "hazard_text",
  currentControls: "current_controls"
};

function notFound(what: string): never {
  throw new LedgerServiceError(404, "NOT_FOUND", `${what}이(가) 없거나 이 사업장의 것이 아니다`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function storeErrorToService(error: unknown): unknown {
  if (!(error instanceof LedgerStoreError)) return error;
  if (error.code === "23505") return new LedgerServiceError(409, "DUPLICATE", "이미 있는 항목이다(같은 회차에 같은 파일 등)");
  if (error.code === "RA001" || error.code === "RA002") return new LedgerServiceError(409, "CONFIRMED", "확정 회차는 고칠 수 없다(새 판으로)");
  if (error.code === "RA003") return new LedgerServiceError(422, "CONFIRM_CONDITION", error.message);
  if (error.code === "23503") return new LedgerServiceError(403, "CROSS_SCOPE", "다른 조직·사업장·회차의 항목에 연결할 수 없다");
  if (error.code === "RA005") return new LedgerServiceError(409, "STATUS_CHANGED", "조치의 현재 상태가 바뀌었다(다시 불러와서)");
  if (error.code === "23514") return new LedgerServiceError(422, "CHECK_FAILED", "저장 조건을 충족하지 않는다(증빙·확인자 등)");
  return error;
}

// ── 원장 행 ↔ 되쓰기 행 ─────────────────────────────────────

/** ops = 핵심요인 기술법(OPS) 행 입력 중 원장 칸에 없는 것(누가 위험한가·추가 개선 필요 여부) — 원값으로만 둔다 */
export type OpsRaw = { who?: string; needsImprovement?: "yes" | "no" | null };
/** origin = 처음 만들어요 초안 행의 재현 기록(답 코드·질문 목록 판·개념·라이브러리 판) 또는 행의 출처(사진·직접·근로자 제보). 행을 고쳐도 그대로 둔다 */
type FirstTimeResult = { cycleId: string; cycleLabel: string; assessmentType: CycleRow["assessment_type"]; rowCount: number; needsCheck: number; unreviewedCount: number; excluded: number; qsetVersion: string };
type RowOrigin = FirstTimeOrigin | ({ kind: "photo" | "manual" | "worker_report"; reportKind?: ReportKind } & Partial<Omit<FirstTimeOrigin, "kind">>);
type RawValues = { carriedFirstTime?: true; firstTimeResult?: FirstTimeResult; cells?: Record<string, CellOriginal>; extra?: Partial<Record<LedgerField, string>>; scale?: Partial<Record<ScaleAxis, XlsxRaw>>; ops?: OpsRaw; origin?: RowOrigin };

function rawValuesOf(row: AssessmentRow): RawValues {
  return isRecord(row.raw_values) ? (row.raw_values as RawValues) : {};
}

function withoutImplementationDates(extra: RawValues["extra"]): Partial<Record<LedgerField, string>> {
  const { completedDate: _c, verificationDate: _v, ...rest } = extra ?? {};
  return rest;
}

export function fieldsOf(row: AssessmentRow): Partial<Record<LedgerField, string>> {
  const raw = rawValuesOf(row);
  const out: Partial<Record<LedgerField, string>> = { ...raw.extra };
  for (const [field, column] of Object.entries(DEDICATED)) out[field as LedgerField] = String(row[column as keyof AssessmentRow] ?? "");
  if (raw.origin?.conceptId === "C-NO-QUESTION" &&
      out.hazard === out.process + " — 준비된 질문이 없어요. 이 일의 위험을 현장에서 확인해 적어 주세요") out.hazard = FIELD_GUIDE;
  return out;
}

function assessmentView(row: AssessmentRow) {
  const raw = rawValuesOf(row);
  return {
    id: row.id,
    hazardId: row.hazard_id,
    anchorRow: row.anchor_row,
    anchorSheet: row.anchor_sheet,
    scaleId: row.scale_id,
    acceptable: row.acceptable,
    carriedFrom: row.carried_from_assessment_id ?? null,
    fields: fieldsOf(row),
    scale: raw.scale ?? {},
    ops: raw.ops ?? {},
    firstTime: raw.origin?.kind === "first_time" || raw.carriedFirstTime === true,
    defaultAssignment: raw.origin?.defaultAssignment === true,
    manualAssignment: raw.origin?.defaultAssignment === false,
    recommended: raw.origin?.recommended ?? null,
    cells: Object.fromEntries(Object.entries(raw.cells ?? {}).map(([col, cell]) => [col, cell?.raw ?? null]))
  };
}

function toWritebackRow(row: AssessmentRow): WritebackRow {
  const raw = rawValuesOf(row);
  return { hazardId: row.hazard_id, anchorRow: row.anchor_row, cells: raw.cells ?? {}, fields: fieldsOf(row), scale: raw.scale ?? {}, acceptable: row.acceptable };
}

function assessmentColumns(
  fields: Partial<Record<LedgerField, string>>,
  scale: Partial<Record<ScaleAxis, XlsxRaw>>,
  cells: Record<string, CellOriginal>,
  ops?: OpsRaw,
  origin?: RowOrigin
) {
  const extra: Partial<Record<LedgerField, string>> = {};
  const dedicated: Record<string, string> = {};
  for (const field of LEDGER_FIELDS) {
    const value = fields[field];
    if (value === undefined) continue;
    const column = DEDICATED[field];
    if (column) dedicated[column] = value;
    else extra[field] = value;
  }
  // 개선 후 원값은 raw_values.scale 의 residual* 키가 정본이다. residual_raw 칸은 그 사본(013 칸 이름 그대로)
  const residual = { riskLevel: scale.residualRiskLevel, likelihood: scale.residualLikelihood, severity: scale.residualSeverity };
  const present = Object.fromEntries(Object.entries(residual).filter(([, v]) => v !== null && v !== undefined));
  return {
    ...dedicated,
    raw_values: { cells, extra, scale, ...(ops && Object.keys(ops).length ? { ops } : {}), ...(origin ? { origin } : {}) } as unknown as Json,
    residual_raw: Object.keys(present).length ? (present as Json) : null
  };
}

// ── 서비스 ──────────────────────────────────────────────────

// 시트 제안·시트 결정은 익명 경로와 함께 쓰는 proposal.ts 로 옮겼다(조각 2). 기존 import 경로는 그대로 둔다.
export type { SheetDecision, SheetProposal } from "@/lib/risk-v0/proposal";

export type ScaleInput = { scaleKey: string; name: string; formula: "product" | "sum" | "matrix" | null; axes?: Json };

export type SaveBindingInput = {
  sourceFileId: string;
  sheet: string;
  headerRows: number[];
  dataStartRow: number;
  dataEndRow: number;
  columns: { col: string; target: TargetKey }[];
  excludedRows?: number[];
  sheetDecisions: SheetDecision[];
  useCoverType?: boolean;
  /** 표가 둘 이상 있어 보인다는 물음에 사람이 「그대로 저장」을 눌렀다 */
  tablesConfirmed?: unknown;
  /** 화면에서 고른 평가 종류. 행을 모두 저장한 뒤 바꾼다 */
  assessmentType?: unknown;
  /** 옛 입력(이름만 등록 = 미등록 척도). scaleChoice 가 있으면 그것을 쓴다 */
  scale?: ScaleInput | null;
  scaleChoice?: unknown;
};

/** 척도 고르기 — 내장 · 이 조직에 등록된 척도(다른 회차 것이면 이 회차로 복사) · 새 자체 척도 · 고르지 않음 */
export type ScaleChoice = { kind: "none" } | { kind: "builtin"; id: string } | { kind: "registered"; scaleId: string } | { kind: "custom"; scale: CustomScaleInput };

function parseScaleChoice(raw: unknown): ScaleChoice {
  if (!isRecord(raw)) throw new LedgerServiceError(400, "BAD_SCALE", "척도 선택이 없다");
  if (raw.kind === "none") return { kind: "none" };
  if (raw.kind === "builtin" && isScaleId(raw.id)) return { kind: "builtin", id: raw.id };
  if (raw.kind === "registered" && typeof raw.scaleId === "string" && raw.scaleId) return { kind: "registered", scaleId: raw.scaleId };
  if (raw.kind === "custom" && isRecord(raw.scale)) return { kind: "custom", scale: raw.scale as CustomScaleInput };
  throw new LedgerServiceError(400, "BAD_SCALE", "척도 선택은 내장(id)·등록된 척도(scaleId)·새 자체 척도(scale) 중 하나");
}

/** OPS 행 입력(누가 위험한가·추가 개선 필요 여부) — 바뀐 것만 합친다 */
function opsInput(input: Record<string, unknown> | undefined, current: OpsRaw | undefined): OpsRaw | undefined {
  if (!input || Object.keys(input).length === 0) return current;
  const out: OpsRaw = { ...(current ?? {}) };
  for (const [key, value] of Object.entries(input)) {
    if (key === "who") {
      const who = String(value ?? "").trim();
      if (who.length > 200) throw new LedgerServiceError(400, "BAD_INPUT", "누가 위험한가는 200자 이하");
      out.who = who;
    } else if (key === "needsImprovement") {
      if (value !== null && value !== "yes" && value !== "no") throw new LedgerServiceError(400, "BAD_INPUT", "추가 개선 필요 여부는 yes·no·null");
      out.needsImprovement = value as OpsRaw["needsImprovement"];
    } else throw new LedgerServiceError(400, "BAD_INPUT", `모르는 OPS 칸: ${key}`);
  }
  return out;
}

function scaleView(row: ScaleRow): ScaleView {
  return viewOf(specFromRow(row));
}

const CLEANUP_TIMEOUT_MS = 2_000;

export function createLedgerService(deps: LedgerServiceDeps) {
  const { store, files, runJob, scopeReader } = deps;
  const today = deps.today ?? (() => kstToday());
  const qualityPolicy = deps.qualityPolicy ?? DEFAULT_QUALITY_POLICY;

  /** 파일을 내주기 전에 행에 적힌 경로가 그 회차 것인지 본다. 행은 회원이 쓸 수 있어 경로를 그대로 믿지 않는다 */
  function ownFile<T extends { cycle_id: string; storage_path: string }>(scope: Scope, row: T, kind: "sources" | "artifacts"): T {
    try {
      assertStoragePath(row.storage_path, { ...scope, cycleId: row.cycle_id, kind });
    } catch {
      throw new LedgerServiceError(403, "PATH_OUT_OF_SCOPE", "파일이 이 사업장의 회차 것이 아니에요.");
    }
    return row;
  }

  async function sourceFile(scope: Scope, id: string) {
    return ownFile(scope, (await store.getSourceFile(scope, id)) ?? notFound("원본 파일"), "sources");
  }

  /** 버려진 파일 정리. 실패하거나 늦어도 내려받기를 붙잡지 않는다. 저장소 응답 글은 로그에 남기지 않는다. */
  async function removeUnused(path: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<boolean>(resolve => { timer = setTimeout(resolve, CLEANUP_TIMEOUT_MS, false); });
    const removed = await Promise.race([files.remove(path).then(() => true, () => false), late]);
    clearTimeout(timer);
    if (!removed) console.warn("risk duplicate artifact cleanup did not finish");
  }

  async function recordArtifact(scope: Scope, row: Parameters<LedgerStore["insertArtifact"]>[1] & { id: string }) {
    try {
      return await store.insertArtifact(scope, row);
    } catch (error) {
      if (error instanceof LedgerStoreError && error.code === "23505") {
        const existing = await store.findArtifact(scope, row.cycle_id, row.sha256);
        if (existing) {
          const kept = ownFile(scope, existing, "artifacts");
          // 같은 내용을 다시 발행하면 방금 올린 새 파일은 어떤 기록도 가리키지 않는다. 지우지 못해도 내려받기는 막지 않는다
          if (kept.storage_path !== row.storage_path) {
            await removeUnused(row.storage_path);
          }
          return kept;
        }
      }
      throw storeErrorToService(error);
    }
  }

  async function signExport(path: string, base: string, label: string, extension: "xlsx" | "pptx") {
    const fileName = exportFileName(base, label, extension);
    const signed = await files.signDownload(path, { downloadName: fileName });
    return { ...signed, fileName };
  }

  /** 회차 원장 전체로 품질 점검(FR-12). 확정 때도 서버가 다시 계산한다(브라우저 결과를 믿지 않는다). */
  async function runQuality(scope: Scope, cycle: CycleRow, codes: ContentCodes = {}): Promise<QualityFinding[]> {
    return evaluateQuality(await qualityInput(scope, cycle, codes));
  }

  function reportParticipation(scope: Scope, cycleId: string, rows: readonly ParticipationRow[]) {
    return rows.some(p => p.method === "other" && ["근로자 제보", "제보자 조치 결과 확인"].includes(p.method_detail))
      ? store.reportParticipation?.(scope, cycleId) : undefined;
  }

  function qualityRecords(rows: readonly AssessmentRow[], actions: readonly ActionRow[], sharing: readonly SharingRow[]): Pick<QualityInput, "rows" | "actions" | "sharing"> {
    return {
      rows: rows.map(r => {
        const { origin, scale, ops } = rawValuesOf(r);
        return { id: r.id, hazardId: r.hazard_id, anchorRow: r.anchor_row, scaleId: r.scale_id, acceptable: r.acceptable,
          fields: fieldsOf(r), scale: scale ?? {}, needsFieldCheck: origin?.fieldCheck && origin.presence === "yes" ? "situation" : origin?.presence === "unknown",
          recommended: origin?.recommended ?? null, firstTime: origin?.kind === "first_time", ops: ops ? { needsImprovement: ops.needsImprovement ?? null } : undefined };
      }),
      actions: actions.map((a) => ({ id: a.id, assessmentId: a.assessment_id, measure: a.measure, controlStage: a.control_stage, owner: a.owner, dueOn: a.due_on, status: a.status })),
      sharing: sharing.map((s) => ({ timing: s.timing, resultSharingMethod: isResultSharingMethod(s), forNewOrChangedWorkers: s.for_new_or_changed_workers })),
    };
  }

  async function qualityInput(scope: Scope, cycle: CycleRow, codes: ContentCodes = {}): Promise<QualityInput> {
    const [rows, scales, actions, participation, sharing, previous, reference] = await Promise.all([
      store.listAssessments(scope, cycle.id),
      store.listScales(scope, cycle.id),
      store.listActions(scope, cycle.id),
      store.listParticipation(scope, cycle.id),
      store.listSharing(scope, cycle.id),
      cycle.previous_cycle_id ? store.listAssessments(scope, cycle.previous_cycle_id) : Promise.resolve([] as AssessmentRow[]),
      // 참고 데이터는 보조 — 읽기 실패로 품질 점검·확정이 막히지 않게 한다
      deps.contentReference
        ? deps.contentReference(codes).catch((error) => {
            console.error("risk content reference failed", { message: (error as Error)?.message });
            return null;
          })
        : Promise.resolve(null)
    ]);
    const automatic = await reportParticipation(scope, cycle.id, participation);
    const previousRows = new Map<string, ContentPreviousRow>(previous.filter((r) => r.hazard_id).map((r) => [r.hazard_id!, { fields: fieldsOf(r), scale: rawValuesOf(r).scale ?? {} }]));
    return {
      checkTaskClassification: true,
      cycle: { conductedFrom: cycle.conducted_from, personInCharge: cycle.person_in_charge },
      scales: scales.map((s) => ({ id: s.id, formula: s.formula, axes: s.axes, scaleKey: s.scale_key, spec: specFromRow(s) })),
      ...qualityRecords(rows, actions, sharing),
      participation: participation.filter(p => !automatic?.get(p.id)?.anonymous).map((p) => ({ stage: p.stage, method: p.method, walkthroughExceptionReason: p.walkthrough_exception_reason, workerRepRequested: p.worker_rep_requested, workerRepParticipated: p.worker_rep_participated, participantCount: p.participant_count })),
      today: today(),
      content: { reference, previousRows }
    };
  }

  function workspaceWriter() {
    if (!deps.workspace) throw new LedgerServiceError(503, "UNCONFIGURED", "사업장 저장 연결을 확인해 주세요.");
    return deps.workspace;
  }

  function workspaceName(value: string, limit = 60) {
    const name = value.trim();
    if (!name || name.length > limit) throw new LedgerServiceError(400, "BAD_INPUT", `이름은 1~${limit}자로 적어 주세요.`);
    return name;
  }

  async function guard(userId: string, scope: Scope): Promise<void> {
    await assertLedgerScope(scopeReader, { userId, organizationId: scope.organizationId, siteId: scope.siteId });
  }

  async function cycleIn(scope: Scope, cycleId: string): Promise<CycleRow> {
    return (await store.getCycle(scope, cycleId)) ?? notFound("회차");
  }

  /** 실제로 평가한 회차 = 확정했거나 행이 있는 회차(실패로 남은 빈 초안은 빼고) */
  async function usedCycles(scope: Scope, cycles: CycleRow[]): Promise<CycleRow[]> {
    const out: CycleRow[] = [];
    for (const c of cycles) if (c.status === "confirmed" || (await store.listAssessments(scope, c.id)).length > 0) out.push(c);
    return out;
  }

  async function draftCycle(scope: Scope, cycleId: string): Promise<CycleRow> {
    const cycle = await cycleIn(scope, cycleId);
    if (cycle.status !== "draft") throw new LedgerServiceError(409, "CONFIRMED", "확정 회차에는 파일·행을 더할 수 없다(새 판으로)");
    return cycle;
  }

  /** 척도 선택 → 이 회차의 ra_scales 행(척도는 회차 데이터 — FR-03). 같은 scale_key 가 이미 있으면 그것을 쓴다 */
  async function resolveScale(scope: Scope, cycleId: string, choice: ScaleChoice): Promise<{ id: string; spec: ScaleSpec } | null> {
    if (choice.kind === "none") return null;
    const inCycle = await store.listScales(scope, cycleId);
    const ensure = async (key: string, spec: Omit<ScaleSpec, "key" | "id">) => {
      const existing = inCycle.find((s) => s.scale_key === key);
      if (existing) return { id: existing.id, spec: specFromRow(existing) };
      const { id } = await store
        .insertScaleRow(scope, {
          cycle_id: cycleId,
          scale_key: key,
          name: spec.name,
          method: spec.method,
          formula: spec.formula,
          axes: spec.axes as unknown as Json,
          matrix: (spec.matrix ?? null) as Json | null,
          bands: spec.bands as unknown as Json,
          grade_labels: spec.gradeLabels,
          acceptable_boundary: (spec.acceptableBoundary ?? null) as Json | null
        })
        .catch(async (error) => {
          if (error instanceof LedgerStoreError && error.code === "23505") {
            const existing = (await store.listScales(scope, cycleId)).find(s => s.scale_key === key);
            if (existing) return existing;
          }
          throw storeErrorToService(error);
        });
      return { id, spec: { ...spec, key, id } };
    };
    if (choice.kind === "builtin") return ensure(choice.id, BUILTIN_SPECS[choice.id as (typeof SCALE_IDS)[number]]);
    if (choice.kind === "registered") {
      const from = (await store.listOrgScales(scope)).find((s) => s.id === choice.scaleId) ?? notFound("척도");
      if (from.cycle_id === cycleId) return { id: from.id, spec: specFromRow(from) };
      const { id: _id, key, ...spec } = specFromRow(from);
      return ensure(key, spec);
    }
    const { spec, errors } = validateCustomScale(choice.scale);
    if (!spec) throw new LedgerServiceError(400, "BAD_SCALE", errors.join(" · "));
    return ensure(`custom-${deps.newId()}`, spec);
  }

  /** 행에 걸린 척도의 명세(없거나 이 회차에 없으면 null) */
  async function specOfRow(scope: Scope, row: AssessmentRow): Promise<ScaleSpec | null> {
    if (!row.scale_id) return null;
    const found = (await store.listScales(scope, row.cycle_id)).find((s) => s.id === row.scale_id);
    return found ? specFromRow(found) : null;
  }

  function riskInput(spec: ScaleSpec | null, input: Record<string, unknown>, current: Record<string, unknown>) {
    for (const key of Object.keys(input)) if (!SCALE_AXES.includes(key as ScaleAxis)) throw new LedgerServiceError(400, "BAD_INPUT", `모르는 척도 축: ${key}`);
    const { values, errors } = applyRiskInput(spec, input, current);
    if (errors.length) throw new LedgerServiceError(400, "OUT_OF_SCALE", errors.map((e) => e.message).join(" · "), { errors });
    return values as Partial<Record<ScaleAxis, XlsxRaw>>;
  }

  async function inspect(path: string) {
    const download = await files.signDownload(path);
    return runJob<InspectXlsxData>({ op: "xlsx.inspect", inputUrl: download.url });
  }

  async function extract(path: string, sheet: string) {
    const download = await files.signDownload(path);
    const result = await runJob<{ sheet: string; headers: string[]; rows: ExtractXlsxRowsResult["rows"] }>({
      op: "xlsx.extract",
      inputUrl: download.url,
      args: { sheet, headerRow: 1, maxRows: 10000 }
    });
    const { data, warnings } = toExtractResult(result);
    return { data, engine: result.meta.engine ?? null, warnings };
  }

  /** 우리 기본 서식을 다시 올린 연결인가 */
  function isStandardSource(bound: BindingRow): boolean {
    const names = Array.isArray(bound.sheet_decisions) ? (bound.sheet_decisions as unknown as SheetDecision[]).map(item => item.name) : [];
    return Array.isArray(bound.columns) && isStandardWorkbook(names, { sheet: bound.sheet_name, columns: bound.columns } as unknown as SheetBinding);
  }

  function sheetInfo(sheets: XlsxSheetInfo[], name: string): XlsxSheetInfo {
    return sheets.find((s) => s.name === name) ?? notFound(`시트 「${name}」`);
  }

  /** 이전 회차 바인딩이 같은 시트·같은 머리 경로면 사람이 확정했던 열 바인딩을 다시 쓴다 */
  function reusePrevious(proposal: SheetBinding & { score: number }, previous: BindingRow[]): (SheetBinding & { score: number }) | null {
    const prior = previous.find((b) => b.sheet_name === proposal.sheet);
    if (!prior || !Array.isArray(prior.columns)) return null;
    const priorCols = prior.columns as unknown as ColumnBinding[];
    if (JSON.stringify(prior.header_rows) !== JSON.stringify(proposal.headerRows)) return null;
    const byCol = new Map(priorCols.map((c) => [c.col, c]));
    const columns = proposal.columns.map((c) => {
      const before = byCol.get(c.col);
      if (c.target === "hazard_id") return c; // 이번 파일에 실린 ID 열
      return before && before.header === c.header ? { ...c, target: before.target } : c;
    });
    const sameHeaders = priorCols.every((c) => proposal.columns.find((p) => p.col === c.col)?.header === c.header);
    if (!sameHeaders) return null;
    return { ...proposal, columns, dataStartRow: prior.data_start_row };
  }

  function reviewedBinding(info: XlsxSheetInfo, data: ExtractXlsxRowsResult, input: Pick<SaveBindingInput, "headerRows" | "columns" | "dataStartRow" | "dataEndRow" | "excludedRows">) {
    const proposal = bindingForHeaderRows(info, data, input.headerRows);
    const targets = new Map((input.columns ?? []).map((c) => [c.col, c.target]));
    const columns = proposal.columns.map((c) => {
      const target = targets.get(c.col) ?? c.target;
      if (!TARGET_KEYS.includes(target)) throw new LedgerServiceError(400, "BAD_INPUT", `알 수 없는 평가표 칸: ${String(target)}`);
      return { ...c, target };
    });
    const binding = {
      score: proposal.score,
      sheet: info.name,
      headerRows: proposal.headerRows,
      dataStartRow: input.dataStartRow,
      dataEndRow: input.dataEndRow,
      columns,
      idColumn: columns.find((c) => c.target === "hazard_id")?.col ?? null
    };
    const errors = validateSheetBinding(binding);
    if (errors.length) throw new LedgerServiceError(400, "BAD_BINDING", errors.join(" · "));

    if (binding.dataEndRow > lastRowOf(info, data)) throw new LedgerServiceError(400, "BAD_BINDING", "자료 끝 행이 원본 범위를 넘습니다.");
    if (input.excludedRows !== undefined && (!Array.isArray(input.excludedRows) || input.excludedRows.some((row) => !Number.isInteger(row) || row < binding.dataStartRow || row > binding.dataEndRow))) {
      throw new LedgerServiceError(400, "BAD_BINDING", "제외 행은 자료 범위 안의 행 번호로 입력해 주세요.");
    }
    return binding;
  }

  async function workbookPlan(scope: Scope, cycleId: string) {
    const cycle = await cycleIn(scope, cycleId);
    const bindings = await store.listBindings(scope, cycleId);
    if (bindings.length !== 1) throw new LedgerServiceError(422, "ONE_BINDING", `P1 은 회차당 서식 1개·시트 1개다(지금 ${bindings.length}개)`);
    const bound = bindings[0];
    const source = await sourceFile(scope, bound.source_file_id);
    const inspected = await inspect(source.storage_path);
    if (inspected.input && inspected.input.sha256 !== source.sha256) throw new LedgerServiceError(409, "SOURCE_CHANGED", "저장된 원본의 해시가 접수 때와 다르다");
    const info = sheetInfo(inspected.data.sheets, bound.sheet_name);
    const binding: SheetBinding = {
      sheet: bound.sheet_name,
      headerRows: bound.header_rows,
      dataStartRow: bound.data_start_row,
      dataEndRow: bound.data_end_row,
      columns: bound.columns as unknown as ColumnBinding[],
      idColumn: bound.id_column
    };
    const classification = isRecord(bound.row_classification) ? (bound.row_classification as { adopted?: number[] }) : {};
    const rows = (await store.listAssessments(scope, cycleId)).filter((r) => r.source_file_id === source.id || r.anchor_row === null);
    const originals = rows.map(toWritebackRow);
    const plan = planWriteback({ binding, sheet: info, rows: originals, adoptedRows: classification.adopted ?? [] });

    const byRow = new Map(originals.map((row) => [row.anchorRow, row]));
    const changes = plan.cells.flatMap(({ cell, value }) => {
      const address = /^([A-Z]+)(\d+)$/u.exec(cell);
      if (!address || address[1] === plan.idColumn) return [];
      const before = byRow.get(Number(address[2]))?.cells[address[1]]?.raw ?? null;
      return [{ cell, before, after: value }];
    });
    if (plan.rows) {
      const { startRow, columns, data } = plan.rows;
      data.forEach((record, index) => {
        for (const [col, key] of Object.entries(columns)) {
          const after = record[key];
          if (after !== undefined && col !== plan.idColumn) changes.push({ cell: `${col}${startRow + index}`, before: null, after });
        }
      });
    }
    const review = { sheet: info.name, changes, conflicts: plan.conflicts, counts: plan.counts, idColumn: plan.idColumn };
    return { cycle, source, info, plan, review };
  }

  return {
    /** 로그인 사용자가 소유한 조직·사업장(이름으로 찾지 않고, 만들지 않는다) */
    async context(userId: string) {
      const organizations = await store.organizationsOwnedBy(userId);
      const sites = await store.sitesOf(organizations.map((o) => o.id));
      return {
        organizations: organizations.map((o) => ({ ...o, sites: sites.filter((s) => s.organization_id === o.id).map((s) => ({ id: s.id, name: s.name })) }))
      };
    },

    async addWorkspace(userId: string, body: Record<string, unknown>) {
      const { requestId, organizationId, companyName, siteName } = body;
      if (typeof requestId !== "string" || !UUID.test(requestId) || typeof siteName !== "string" ||
          (organizationId === undefined ? typeof companyName !== "string" : typeof organizationId !== "string" || !organizationId || companyName !== undefined)) {
        throw new LedgerServiceError(400, "BAD_INPUT", "회사와 사업장 정보를 확인해 주세요.");
      }
      const company = typeof companyName === "string" ? workspaceName(companyName, 100) : null;
      const site = workspaceName(siteName);
      const writer = workspaceWriter();
      if (!writer.requestKeys) throw new LedgerServiceError(503, "UNCONFIGURED", "사업장 저장 연결을 확인해 주세요.");
      const keys = writer.requestKeys(userId, requestId.toLowerCase(), site);
      const created = { organizationId: typeof organizationId === "string" ? organizationId : keys.organizationId, siteId: keys.siteId };
      const organizations = await store.organizationsOwnedBy(userId);
      const sites = await store.sitesOf(organizations.map(org => org.id));
      const started = organizations.find(org => org.id.startsWith(keys.organizationId.slice(0, 24)));
      const saved = sites.find(item => item.id === created.siteId);
      const changed = () => new LedgerServiceError(409, "WORKSPACE_CHANGED", "같은 요청의 회사나 사업장 이름이 달라요. 입력한 내용을 확인해 주세요.");
      if (started && (started.id !== keys.organizationId || started.name !== company)) throw changed();
      if (saved) {
        if (saved.organization_id !== created.organizationId || saved.name !== site || (company && !started)) throw changed();
        return { ...(await this.context(userId)), created };
      }
      if (!company && !organizations.some(org => org.id === organizationId)) {
        throw new LedgerServiceError(404, "NOT_FOUND", "회사를 찾을 수 없어요.");
      }
      if ((company && !started && organizations.some(org => org.name.trim() === company)) ||
          sites.some(item => item.organization_id === created.organizationId && item.name.trim() === site)) {
        throw new LedgerServiceError(409, "WORKSPACE_DUPLICATE", "같은 이름이 이미 있어요. 다른 이름을 입력해 주세요.");
      }
      const since = Date.now() - 60 * 60 * 1000;
      if (sites.filter(item => item.created_at && Date.parse(item.created_at) > since).length >= 30) {
        throw new LedgerServiceError(429, "RATE_LIMITED", "한 시간에 사업장을 30곳까지 추가할 수 있어요. 잠시 뒤 다시 시도해 주세요.");
      }
      if (company && !started) {
        await writer.createOrganization(userId, company, created.organizationId);
        const owned = await store.organizationsOwnedBy(userId);
        if (owned.find(org => org.id === created.organizationId)?.name !== company) throw changed();
      }
      await writer.createSite(created.organizationId, site, created.siteId);
      const current = await this.context(userId);
      const target = current.organizations.find(org => org.id === created.organizationId);
      if (target?.sites.find(item => item.id === created.siteId)?.name !== site) throw changed();
      return { ...current, created };
    },

    async renameWorkspace(userId: string, scope: Scope, companyName: unknown, siteName: unknown) {
      const given = [companyName, siteName].filter(name => name !== undefined);
      if (!given.length || given.some(name => typeof name !== "string")) throw new LedgerServiceError(400, "BAD_INPUT", "회사와 사업장 이름을 적어 주세요.");
      // 보내지 않은 이름은 그대로 둔다
      const company = typeof companyName === "string" ? workspaceName(companyName, 100) : undefined;
      const site = typeof siteName === "string" ? workspaceName(siteName) : undefined;
      const gone = () => new LedgerServiceError(409, "SITE_GONE", "다른 창에서 지운 사업장이에요. 새로고침해 주세요.");
      await guard(userId, scope).catch((error: unknown) => {
        throw error instanceof Error && "code" in error && error.code === "SITE_NOT_FOUND" ? gone() : error;
      });
      const { organizations } = await this.context(userId);
      const org = organizations.find(item => item.id === scope.organizationId);
      if (org?.sites.some(item => item.id !== scope.siteId && item.name.trim() === site)) {
        throw new LedgerServiceError(409, "DUPLICATE_SITE", "같은 이름의 사업장이 이미 있어요. 다른 이름을 적어 주세요.");
      }
      if (company !== undefined && company !== org?.name && organizations.some(item => item.id !== scope.organizationId && item.name.trim() === company)) {
        throw new LedgerServiceError(409, "DUPLICATE_COMPANY", "같은 이름의 회사가 이미 있어요. 다른 이름을 적어 주세요.");
      }
      const siteChanged = site !== undefined && org?.sites.find(item => item.id === scope.siteId)?.name !== site;
      if (siteChanged && !await store.renameSite(scope, site)) throw gone();
      try {
        if (company !== undefined && org?.name !== company && !await store.renameOrganization(scope.organizationId, company)) throw gone();
      } catch (error) {
        // 되돌리지 않는다. 그 사이 다른 창이 고친 이름을 덮어쓸 수 있다
        if (siteChanged) throw new LedgerServiceError(409, "NAME_PARTIAL", "사업장 이름만 바뀌고 회사 이름은 바꾸지 못했어요. 새로고침해 확인해 주세요.");
        throw error;
      }
      const next = await this.context(userId);
      if (!next.organizations.some(item => item.sites.some(entry => entry.id === scope.siteId))) {
        throw company === undefined ? gone() : new LedgerServiceError(409, "SITE_GONE", "회사 이름은 바뀌었지만 사업장은 다른 창에서 지워졌어요. 새로고침해 주세요.");
      }
      return next;
    },

    async deleteWorkspace(userId: string, scope: Scope) {
      await guard(userId, scope);
      const { organizations } = await this.context(userId);
      const last = () => new LedgerServiceError(409, "LAST_SITE", "하나 남은 사업장은 지울 수 없어요. 이름을 바꿔 쓰세요.");
      // 가장 먼저 만든 사업장은 지우지 않는다. 두 창에서 함께 지워도 사업장이 하나는 남는다
      const sites = await store.sitesOf(organizations.map(org => org.id));
      if (sites.length < 2) throw last();
      if (sites[0].id === scope.siteId) throw new LedgerServiceError(409, "FIRST_SITE", "처음 만든 사업장은 지울 수 없어요. 이름을 바꿔 쓰세요.");
      const inUse = () => new LedgerServiceError(409, "SITE_IN_USE", "평가표가 있는 사업장은 지울 수 없어요. 위험성평가 기록은 3년 동안 보관해야 해요.");
      const used = await store.siteInUse(scope);
      if (used === "cycle") throw inUse();
      if (used) throw new LedgerServiceError(409, "SITE_IN_USE", "작업 문서나 직원 기록이 있는 사업장은 지울 수 없어요.");
      try {
        await store.deleteSite(scope);
      } catch (error) {
        // 그 사이 평가표가 생기면 DB 가 삭제를 막는다(ra_ 표 on delete restrict)
        if (error instanceof LedgerStoreError && error.code === "23503") throw inUse();
        throw error;
      }
      return this.context(userId);
    },

    async startWorkspace(userId: string, companyName: string, siteName: string) {
      const site = workspaceName(siteName);
      const company = workspaceName(companyName, 100);
      let current = await this.context(userId);
      if (!current.organizations.length) {
        await workspaceWriter().createOrganization(userId, company);
        current = await this.context(userId);
      }
      const org = current.organizations.find(item => item.sites.length) ?? current.organizations[0];
      const resuming = org && !org.sites.length;
      if (resuming) {
        await workspaceWriter().createSite(org.id, site);
        current = await this.context(userId);
      }
      const saved = current.organizations.find(item => item.sites.length) ?? current.organizations[0];
      if (saved && ((!resuming && saved.name !== company) || (saved.sites.length && saved.sites[0].name !== site))) {
        throw new LedgerServiceError(409, "WORKSPACE_CHANGED", "이미 저장된 이름이 입력한 이름과 달라요. 저장된 회사와 사업장을 확인해 주세요.");
      }
      if (!saved?.sites.length) {
        throw new LedgerServiceError(409, "WORKSPACE_UNAVAILABLE", "사업장을 열지 못했어요. 다시 시도해 주세요.");
      }
      return current;
    },

    async listCycles(userId: string, scope: Scope) {
      await guard(userId, scope);
      return { cycles: await store.listCycles(scope) };
    },

    /** 시작 화면의 할 일. 평가표 안 점검과 같은 규칙으로 센다. 읽기만 한다 */
    async todayTasks(userId: string, scope: Scope, cycles: readonly CycleRow[], waiting?: number) {
      await guard(userId, scope);
      const day = today();
      // Only what the late-action and sharing rules read, so the list stays quick.
      const check = async (cycle: CycleRow, rows: readonly AssessmentRow[]) => {
        const [actions, sharing] = await Promise.all([store.listActions(scope, cycle.id), rows.length ? [] : store.listSharing(scope, cycle.id)]);
        return { cycle, findings: evaluateQuality({ cycle: { conductedFrom: cycle.conducted_from, personInCharge: cycle.person_in_charge },
          scales: [], participation: [], ...qualityRecords(rows, actions, sharing), today: day }) };
      };
      const drafts = cycles.filter(c => c.status === "draft");
      const openDraft = async () => {
        for (const cycle of drafts) {
          const rows = await store.listAssessments(scope, cycle.id);
          if (rows.length) return check(cycle, rows);
        }
      };
      const last = cycles.filter(c => c.status === "confirmed").sort((a, b) => (Date.parse(b.confirmed_at ?? "") || 0) - (Date.parse(a.confirmed_at ?? "") || 0))[0];
      const [draft, confirmed] = await Promise.all([openDraft(), last && check(last, [])]);
      return todayTasks({ waiting, draft, emptyDraft: drafts[0], confirmed });
    },

    async createCycle(userId: string, scope: Scope, input: { cycleLabel: string; assessmentType: string; previousCycleId?: string | null }) {
      await guard(userId, scope);
      const label = String(input.cycleLabel ?? "").trim();
      if (!label || label.length > 100) throw new LedgerServiceError(400, "BAD_INPUT", "회차 이름은 1~100자");
      if (!ASSESSMENT_TYPES.includes(input.assessmentType as (typeof ASSESSMENT_TYPES)[number])) throw new LedgerServiceError(400, "BAD_INPUT", "평가 종류가 올바르지 않다");
      if (input.assessmentType === "initial" && input.previousCycleId) throw new LedgerServiceError(400, "BAD_INPUT", "최초 평가에는 전 회차를 붙일 수 없어요. 전 회차 없이 만들어 주세요.");
      if (input.previousCycleId) await cycleIn(scope, input.previousCycleId);
      const cycle = await store.insertCycle(scope, {
        cycle_label: label,
        assessment_type: input.assessmentType as CycleRow["assessment_type"],
        previous_cycle_id: input.previousCycleId ?? null,
        created_by: userId
      });
      return { cycle };
    },

    async firstTimeJobs(userId: string, scope: Scope, code: string, readIndustry?: ReadFirstTimeIndustry, typeId?: unknown) {
      await guard(userId, scope);
      return firstTimeJobs(code, readIndustry, typeId);
    },

    /**
     * 처음 만들어요 Q6 미리보기 — 고른 업종·일로 초안 후보 행을 돌려준다(있음·없음·모르겠음을 물을 행).
     * 응답에는 우리 이름·021 문장·답 열쇠만 싣고 공정 코드는 싣지 않는다(021 원칙 ②).
     */
    async previewFirstTime(userId: string, scope: Scope, input: Parameters<typeof firstTimePreview>[0] & { requestId?: unknown }) {
      await guard(userId, scope);
      const preview = await firstTimePreview(input);
      const used = await usedCycles(scope, await store.listCycles(scope));
      const id = typeof input.requestId === "string" ? input.requestId.toLowerCase() : undefined;
      if (id && used.some(c => c.id === id && c.created_by === userId)) {
        const first = await store.getAssessment(scope, id);
        if (first?.cycle_id === id && rawValuesOf(first).firstTimeResult?.cycleId === id) {
          return { ...preview, hasEarlierCycles: false, resumedCycleId: id };
        }
      }
      const hasEarlierCycles = used.length > 0;
      return { ...preview, hasEarlierCycles };
    },

    /**
     * 처음 만들어요 — 답 → 초안 → 새 최초 회차. 범위 확인을 먼저 하고, 행은 한 번에 넣는다(반쪽 회차 방지).
     * 같은 이름의 빈 초안 회차(지난번 실패)가 있으면 그것을 다시 쓰고, 행이 있으면 「(2)」처럼 이름을 늘린다.
     * 행마다 raw_values.origin 에 답 코드·질문 목록 판·개념·라이브러리 판을 남긴다(재현 기록).
     */
    async createFirstTimeCycle(userId: string, scope: Scope, input: FirstTimeInput & { assessmentType?: unknown; hasPhotoCandidates?: boolean; requestId?: unknown; defaults?: unknown }) {
      await guard(userId, scope);
      if (input.requestId !== undefined && (typeof input.requestId !== "string" || !UUID.test(input.requestId))) {
        throw new LedgerServiceError(400, "BAD_INPUT", "요청 식별자가 올바르지 않습니다.");
      }
      const requestId = input.requestId?.toLowerCase();
      const conflict = () => new LedgerServiceError(409, "DUPLICATE", "이미 있는 항목입니다.");
      const existing = requestId ? await store.getCycle(scope, requestId) : null;
      const savedResult = async (id: string) => {
        const row = await store.getAssessment(scope, id);
        return row?.cycle_id === id ? rawValuesOf(row).firstTimeResult : undefined;
      };
      if (existing) {
        if (existing.created_by !== userId) throw conflict();
        const result = await savedResult(existing.id);
        if (result) return result;
        if (existing.status !== "draft") throw conflict();
        if ((await store.listAssessments(scope, existing.id)).length) {
          const winner = await savedResult(existing.id);
          if (winner) return winner;
          throw conflict();
        }
      }
      const defaults = input.defaults as Partial<Record<"owner" | "due" | "personInCharge" | "conductedFrom", unknown>> | undefined;
      const owner = String(defaults?.owner ?? "").trim();
      const person = String(defaults?.personInCharge ?? "").trim();
      const due = String(defaults?.due ?? "");
      const from = String(defaults?.conductedFrom ?? "");
      if (defaults !== undefined && (!ISO_DATE.test(from) || !ISO_DATE.test(due) || owner.length > 100 || person.length > 100)) {
        throw new LedgerServiceError(400, "BAD_INPUT", "맡을 사람과 날짜를 확인해 주세요.");
      }
      const draft = await firstTimeDraft(input);
      if (draft.rows.length === 0 && !input.hasPhotoCandidates) {
        throw new LedgerServiceError(
          400,
          "NO_ROWS",
          draft.excluded > 0 ? "모든 위험을 「없음」으로 답해 평가표에 넣을 행이 없어요. 답을 다시 확인해 주세요." : "고른 일에 맞는 위험요인이 없어요. 하는 일을 다시 골라 주세요."
        );
      }
      // 이미 평가한 회차(행이 있거나 확정)가 있으면 최초가 아니다 — 정기(기본)·수시(사용자 선택)로 만든다
      const cycles = await store.listCycles(scope);
      const used = await usedCycles(scope, cycles);
      const type: "initial" | "regular" | "ad_hoc" = used.length === 0 ? "initial" : input.assessmentType === "ad_hoc" ? "ad_hoc" : "regular";
      const title = draft.business === BUILDING.id ? BUILDING.label + " " : "";
      const base = `${title}${today().slice(0, 4)} ${type === "initial" ? "최초" : type === "regular" ? "정기" : "수시"} 위험성평가`;
      const previous = used.filter((c) => c.status === "confirmed").sort((a, b) => (b.confirmed_at ?? "").localeCompare(a.confirmed_at ?? ""))[0] ?? null;
      // 지난번 실패로 남은 같은 이름·종류의 빈 초안 회차는 다시 쓴다
      let cycle: CycleRow | null = requestId ? existing : cycles.find((c) => c.cycle_label === base && c.status === "draft" && c.assessment_type === type && !used.includes(c)) ?? null;
      if (!cycle) {
        const taken = new Set(cycles.map((c) => c.cycle_label));
        let label = base;
        for (let n = 2; taken.has(label); n += 1) label = `${base} (${n})`;
        cycle = await store.insertCycle(scope, { ...(requestId ? { id: requestId } : {}), cycle_label: label, assessment_type: type, previous_cycle_id: previous?.id ?? null, created_by: userId }).catch(async (error) => {
          if (requestId && error instanceof LedgerStoreError && error.code === "23505") {
            const concurrent = await store.getCycle(scope, requestId);
            if (concurrent?.created_by === userId) return concurrent;
            throw conflict();
          }
          throw storeErrorToService(error);
        });
      }
      if (defaults) await store.updateCycle(scope, cycle.id, { conducted_from: from, person_in_charge: person || null });
      const scale = await resolveScale(scope, cycle.id, { kind: "builtin", id: FIRST_TIME_SCALE });
      const method = scale ? scale.spec.method || scale.spec.name : "";
      const cycleId = cycle.id;
      const result = {
        cycleId,
        cycleLabel: cycle.cycle_label,
        assessmentType: cycle.assessment_type,
        rowCount: draft.rows.length,
        needsCheck: draft.rows.filter((r) => r.needsCheck).length,
        unreviewedCount: draft.rows.filter(r => r.pendingFit).length,
        excluded: draft.excluded,
        qsetVersion: draft.qsetVersion
      };
      // A fixed first-row primary key makes concurrent inserts of the entire draft mutually exclusive.
      const inserted = await store
        .insertAssessments(
          scope,
          draft.rows.map(
            (row, i) => {
              const assign = Boolean(defaults && row.fields.controlMeasure?.trim());
              const origin = assign ? { ...row.origin, defaultAssignment: true } : row.origin;
              const entry = {
                cycle_id: cycleId,
                hazard_id: null,
                scale_id: scale?.id ?? null,
                source_file_id: null,
                anchor_sha256: null,
                anchor_sheet: null,
                anchor_row: null,
                anchor_cell: null,
                display_order: i + 1,
                location: "",
                process: "",
                task: "",
                equipment: "",
                hazard_category: "",
                cause: "",
                accident_type: "",
                hazard_text: "",
                current_controls: "",
                method,
                // 261201 — 처음 만든 평가표는 라이브러리 중대성에서 추천 위험성·허용 가능 여부를 넣는다(안내값, 바꿀 수 있음)
                acceptable: row.recommended?.acceptable ?? "unknown",
                ...assessmentColumns(
                  assign ? { ...row.fields, owner, due } : row.fields,
                  row.recommended ? { riskLevel: row.recommended.riskLevel } : {},
                  {},
                  undefined,
                  row.recommended
                    ? { ...origin, recommended: { riskLevel: row.recommended.riskLevel, acceptable: row.recommended.acceptable, severity: row.recommended.severity } }
                    : origin
                )
              } as Omit<AssessmentRow, "id" | "organization_id" | "site_id">;
              if (!requestId || i !== 0) return entry;
              return { ...entry, id: requestId, raw_values: { ...entry.raw_values as RawValues, firstTimeResult: result } as unknown as Json };
            }
          )
        )
        .catch(async (error) => {
          if (requestId && error instanceof LedgerStoreError && error.code === "23505") {
            const winner = await savedResult(requestId);
            if (winner) return winner;
          }
          throw storeErrorToService(error);
        });
      return Array.isArray(inserted) ? result : inserted;
    },

    /** 초안 회차의 기록 칸 — 실시 시기·담당자(시행규칙 제37조의4제1항). 빈 글자 = 지움 */
    async updateCycle(userId: string, scope: Scope, input: { cycleId: string; assessmentType?: unknown; conductedFrom?: unknown; conductedTo?: unknown; personInCharge?: unknown }) {
      await guard(userId, scope);
      const current = await draftCycle(scope, input.cycleId);
      const patch: Partial<Pick<CycleRow, "previous_cycle_id" | "assessment_type" | "conducted_from" | "conducted_to" | "person_in_charge">> = {};
      if (input.assessmentType !== undefined) {
        const type = ASSESSMENT_TYPES.find((value) => value === input.assessmentType);
        if (!type) throw new LedgerServiceError(400, "BAD_INPUT", "평가 종류를 확인해 주세요.");
        if (type === "initial" && current.previous_cycle_id) {
          if ((await store.listAssessments(scope, input.cycleId)).length) throw new LedgerServiceError(400, "BAD_INPUT", "평가 행이 있는 이월 회차는 최초 평가로 바꿀 수 없습니다.");
          patch.previous_cycle_id = null;
        }
        patch.assessment_type = type;
      }
      for (const [key, column] of [["conductedFrom", "conducted_from"], ["conductedTo", "conducted_to"]] as const) {
        const value = input[key];
        if (value === undefined) continue;
        const text = String(value ?? "").trim();
        if (text && !ISO_DATE.test(text)) throw new LedgerServiceError(400, "BAD_INPUT", `${key} 는 YYYY-MM-DD`);
        patch[column] = text || null;
      }
      if (input.personInCharge !== undefined) {
        const name = String(input.personInCharge ?? "").trim();
        if (name.length > 100) throw new LedgerServiceError(400, "BAD_INPUT", "담당자는 100자 이내");
        // Null means never supplied. An empty string is a deliberate clear.
        patch.person_in_charge = name;
      }
      const from = patch.conducted_from !== undefined ? patch.conducted_from : current.conducted_from;
      const to = patch.conducted_to !== undefined ? patch.conducted_to : current.conducted_to;
      if ((patch.conducted_from || patch.conducted_to) && from && to && to < from) throw new LedgerServiceError(400, "BAD_INPUT", "실시 끝날이 시작날보다 앞이다");
      if (!Object.keys(patch).length) return { cycle: current };
      const cycle = await store.updateCycle(scope, input.cycleId, patch).catch((error) => {
        throw storeErrorToService(error);
      });
      return { cycle };
    },

    /**
     * 회차 이월(FR-04·FR-10) — 전 확정 회차의 평가 행을 새 초안 회차(정기·수시)로 가져온다.
     *   · 위험요인 id 는 그대로, 출처 행은 carried_from_assessment_id(015)로 남긴다. 전 회차는 건드리지 않는다(013 불변).
     *   · 원본 파일 앵커·원값 칸(cells)은 가져오지 않는다 — 앵커는 그 회차 파일에 묶여 있다(FK).
     *     이 회차에 내려받은 파일을 다시 올리면 saveBinding 이 같은 위험요인 id 의 이월 행에 앵커·값을 붙인다.
     *   · 척도는 회차 데이터라 같은 scale_key 로 이 회차에 복사한다(이미 있으면 그것을 쓴다).
     *   · 이미 이 회차에 있는 위험요인은 건너뛴다(재시도 가능).
     */
    async carryOver(userId: string, scope: Scope, input: { cycleId: string; fromCycleId?: string | null; hazardIds?: unknown }) {
      await guard(userId, scope);
      const target = await draftCycle(scope, input.cycleId);
      if (target.assessment_type === "initial") throw new LedgerServiceError(400, "BAD_INPUT", "최초 평가 회차에는 전 회차 행을 가져올 수 없어요.");
      const fromId = input.fromCycleId || target.previous_cycle_id;
      if (!fromId) throw new LedgerServiceError(400, "BAD_INPUT", "이월할 전 회차가 없다(fromCycleId 또는 회차의 전 회차)");
      if (fromId === target.id) throw new LedgerServiceError(400, "BAD_INPUT", "같은 회차에서 이월할 수 없다");
      const source = await cycleIn(scope, fromId);
      if (source.status !== "confirmed") throw new LedgerServiceError(409, "NOT_CONFIRMED", "확정된 회차에서만 이월한다");
      const wanted = Array.isArray(input.hazardIds) ? new Set(input.hazardIds.map(String)) : null;

      const [sourceRows, targetRows, sourceScales, targetScales] = await Promise.all([
        store.listAssessments(scope, source.id),
        store.listAssessments(scope, target.id),
        store.listScales(scope, source.id),
        store.listScales(scope, target.id)
      ]);
      const firstTime = sourceRows.some(row => assessmentView(row).firstTime);
      const present = new Set(targetRows.map((r) => r.hazard_id).filter((v): v is string => v !== null));
      const picked = sourceRows.filter((r) => r.hazard_id && (!wanted || wanted.has(r.hazard_id)));
      const unknown = wanted ? [...wanted].filter((id) => !sourceRows.some((r) => r.hazard_id === id)) : [];
      if (unknown.length) throw new LedgerServiceError(404, "NOT_FOUND", `전 회차에 없는 위험요인 id ${unknown.length}개`);
      const toCarry = picked.filter((r) => !present.has(r.hazard_id!));

      const scaleMap = new Map<string, string>();
      for (const scaleId of new Set(toCarry.map((r) => r.scale_id).filter((v): v is string => v !== null))) {
        const from = sourceScales.find((s) => s.id === scaleId) as (ScaleRow & Record<string, unknown>) | undefined;
        if (!from) continue;
        const existing = targetScales.find((s) => s.scale_key === from.scale_key);
        if (existing) {
          scaleMap.set(scaleId, existing.id);
          continue;
        }
        const copied = await store
          .insertScaleRow(scope, {
            cycle_id: target.id,
            scale_key: from.scale_key,
            name: from.name,
            method: String(from.method ?? ""),
            formula: from.formula,
            axes: from.axes,
            matrix: (from.matrix ?? null) as Json | null,
            bands: (from.bands ?? []) as Json,
            grade_labels: (from.grade_labels ?? []) as string[],
            acceptable_boundary: (from.acceptable_boundary ?? null) as Json | null
          })
          .catch((error) => {
            throw storeErrorToService(error);
          });
        scaleMap.set(scaleId, copied.id);
      }

      const inserted = await store
        .insertAssessments(
          scope,
          toCarry.map((r) => {
            const raw = rawValuesOf(r);
            return {
              cycle_id: target.id,
              hazard_id: r.hazard_id,
              scale_id: r.scale_id ? (scaleMap.get(r.scale_id) ?? null) : null,
              source_file_id: null,
              anchor_sha256: null,
              anchor_sheet: null,
              anchor_row: null,
              anchor_cell: null,
              // 이행 증거(완료일·확인일)는 그 회차의 것 — 새 회차로 넘기면 새 대책의 이행으로 잘못 읽힌다(안내서 53~55쪽 경고 해제)
              // Carry only the screen choice, not last cycle's answers, recommendations or assignment defaults.
              raw_values: { extra: withoutImplementationDates(raw.extra), scale: raw.scale ?? {}, ...(raw.ops ? { ops: raw.ops } : {}),
                ...(firstTime && { carriedFirstTime: true }) } as unknown as Json,
              display_order: r.display_order,
              location: r.location,
              process: r.process,
              task: r.task,
              equipment: r.equipment,
              hazard_category: r.hazard_category,
              cause: r.cause,
              accident_type: r.accident_type,
              hazard_text: fieldsOf(r).hazard ?? r.hazard_text,
              current_controls: r.current_controls,
              method: r.method,
              acceptable: r.acceptable,
              residual_raw: r.residual_raw,
              carried_from_assessment_id: r.id
            };
          })
        )
        .catch((error) => {
          throw storeErrorToService(error);
        });
      return { fromCycleId: source.id, carried: inserted.length, skipped: picked.length - toCarry.length, scalesCopied: [...scaleMap.values()].filter((id) => !targetScales.some((s) => s.id === id)).length };
    },

    /** 품질 점검 결과(확정 전 화면용). 확정 때는 서버가 다시 계산한다. */
    async quality(userId: string, scope: Scope, cycleId: string, codes: ContentCodes = {}) {
      await guard(userId, scope);
      const cycle = await cycleIn(scope, cycleId);
      const input = await qualityInput(scope, cycle, codes);
      const findings = evaluateQuality(input);
      return { policy: qualityPolicy, summary: summarize(findings), findings, retention: retentionProgress(input) };
    },

    /** 척도 고르기 목록 — 내장 6종 · 이 조직에 등록된 자체 척도(scale_key 로 하나씩) · 이 회차 척도 · 제안값(행에 가장 많이 걸린 척도) */
    async listScaleOptions(userId: string, scope: Scope, cycleId: string) {
      await guard(userId, scope);
      await cycleIn(scope, cycleId);
      const [org, inCycle, rows] = await Promise.all([store.listOrgScales(scope), store.listScales(scope, cycleId), store.listAssessments(scope, cycleId)]);
      const registered = new Map<string, ScaleView>();
      for (const s of [...org].reverse()) {
        if (isScaleId(s.scale_key) || registered.has(s.scale_key)) continue;
        const view = scaleView(s);
        if (view.shape !== "unregistered") registered.set(s.scale_key, view);
      }
      return {
        builtins: SCALE_IDS.map((id) => viewOf(BUILTIN_SPECS[id])),
        registered: [...registered.values()],
        cycle: inCycle.map(scaleView),
        suggestedScaleId: dominantScaleId(rows)
      };
    },

    /** 회차 척도 정하기 — 이 회차의 모든 행에 건다. 원값은 그대로 두고, 새 척도 범위 밖 원값은 품질 점검(RQ-R05)이 알린다 */
    async updateScaleBoundary(userId: string, scope: Scope, cycleId: string, id: string, input: unknown) {
      await guard(userId, scope);
      await draftCycle(scope, cycleId);
      const row = (await store.listScales(scope, cycleId)).find((item) => item.id === id) ?? notFound("척도");
      const spec = specFromRow(row);
      const validGrades = new Set(boundaryGrades(spec));
      const invalid = () => new LedgerServiceError(400, "BAD_SCALE", "척도의 등급과 관리기준 입력을 확인해 주세요.");
      if (!isRecord(input)) throw invalid();
      const boundary: ScaleBoundary = {};
      for (const key of ["acceptableGrades", "conditionalGrades"] as const) {
        const grades = input[key];
        if (grades === undefined) continue;
        if (!Array.isArray(grades) || !grades.every((grade) => typeof grade === "string" && validGrades.has(grade))) throw invalid();
        boundary[key] = [...new Set<string>(grades)];
      }
      if (boundary.acceptableGrades?.some((grade) => boundary.conditionalGrades?.includes(grade))) throw invalid();
      if (input.maxAcceptableScore !== undefined) {
        if (typeof input.maxAcceptableScore !== "number" || !Number.isFinite(input.maxAcceptableScore) ||
          (spec.formula !== "sum" && spec.formula !== "product") || boundary.acceptableGrades?.length) throw invalid();
        boundary.maxAcceptableScore = input.maxAcceptableScore;
      }
      if (input.management !== undefined) {
        if (!Array.isArray(input.management) || input.management.length > validGrades.size) throw invalid();
        const seen = new Set<string>();
        boundary.management = input.management.map((entry: unknown): GradeManagement => {
          if (!isRecord(entry) || typeof entry.grade !== "string" || !validGrades.has(entry.grade) || seen.has(entry.grade)) throw invalid();
          const { deadline, work, approver } = entry;
          if (typeof deadline !== "string" || typeof work !== "string" || typeof approver !== "string") throw invalid();
          seen.add(entry.grade);
          return { grade: entry.grade, deadline: deadline.trim(), work: work.trim(), approver: approver.trim() };
        });
      }
      return { scale: scaleView(await store.updateScaleBoundary(scope, cycleId, id, boundary).catch((error) => { throw storeErrorToService(error); })) };
    },

    async setCycleScale(userId: string, scope: Scope, input: { cycleId: string; choice: unknown }) {
      await guard(userId, scope);
      await draftCycle(scope, input.cycleId);
      const resolved = await resolveScale(scope, input.cycleId, parseScaleChoice(input.choice));
      if (!resolved) throw new LedgerServiceError(400, "BAD_SCALE", "척도를 골라야 한다");
      const updated = await store.setCycleScale(scope, input.cycleId, resolved.id, resolved.spec.method || resolved.spec.name).catch((error) => {
        throw storeErrorToService(error);
      });
      return { scale: viewOf({ ...resolved.spec, id: resolved.id }), updated };
    },

    /** 브라우저가 직접 올릴 서명 URL. 경로는 서버가 정한다. */
    async createUpload(userId: string, scope: Scope, input: { cycleId: string; fileName: string }) {
      await guard(userId, scope);
      await draftCycle(scope, input.cycleId);
      if (!/\.xlsx$/iu.test(String(input.fileName ?? ""))) throw new LedgerServiceError(415, "UNSUPPORTED_FORMAT", "P1 은 .xlsx 만 받는다(.xls 는 변환 사본 — 다음 단계)");
      const path = sourcePath(scope, input.cycleId, deps.newId(), "xlsx");
      const upload = await files.signUpload(path);
      return { path, upload };
    },

    /** 올린 파일 접수 — 작업자가 검사(sha256·크기)하고 시트마다 바인딩 제안을 만든다 */
    async registerSource(userId: string, scope: Scope, input: { cycleId: string; path: string; fileName: string }) {
      await guard(userId, scope);
      const cycle = await draftCycle(scope, input.cycleId);
      try {
        assertStoragePath(input.path, { ...scope, cycleId: input.cycleId, kind: "sources" });
      } catch {
        throw new LedgerServiceError(403, "PATH_OUT_OF_SCOPE", "올린 파일 경로가 이 조직·사업장·회차 밖이다");
      }
      const fileName = String(input.fileName ?? "").slice(0, 200) || "원본.xlsx";
      const inspected = await inspect(input.path);
      if (!inspected.input) throw new LedgerServiceError(502, "WORKER_NO_INPUT", "작업자가 입력 해시를 주지 않았다");
      const fileId = input.path.split("/").pop()!.replace(/\.xlsx$/u, "");
      const source = await store
        .insertSourceFile(scope, {
          id: fileId,
          cycle_id: input.cycleId,
          sha256: inspected.input.sha256,
          file_name: fileName,
          storage_path: input.path,
          file_format: "xlsx",
          size_bytes: inspected.input.bytes,
          created_by: userId
        })
        .catch(async (error) => {
          if (error instanceof LedgerStoreError && error.code === "23505") {
            const existing = (await store.listSourceFiles(scope, input.cycleId)).find(file => file.sha256 === inspected.input?.sha256);
            if (existing) return ownFile(scope, existing, "sources");
          }
          throw storeErrorToService(error);
        });
      const previous = cycle.previous_cycle_id ? await store.listBindings(scope, cycle.previous_cycle_id) : [];
      const proposals: SheetProposal[] = [];
      for (const info of inspected.data.sheets.slice(0, MAX_SHEETS)) {
        const { data, warnings } = await extract(source.storage_path, info.name);
        const proposed = proposeSheetBinding(info, data);
        proposals.push(proposeFromExtract(info, data, { binding: reusePrevious(proposed, previous) ?? proposed, warnings }));
      }
      // 가장 맞는 시트 채택 · 평가 행이 없는 시트(척도표·결재·표지 등) 자동 제외(사유) · 나머지만 사람이 고른다
      const sheetDecisions: SheetDecision[] = decideSheets(
        inspected.data.sheets.map((s) => s.name),
        proposals
      );
      const main = proposals.find(p => p.sheet === V0_SHEET_NAMES[3]);
      const cover = main && isStandardWorkbook(inspected.data.sheets.map(s => s.name), main.binding)
        ? proposals.find(p => p.cover)?.cover : undefined;
      if (main && cover) main.sourceAssessmentType = cover.type ?? null;
      return {
        ...(cover && { standard: true }),
        sourceFile: source,
        engine: inspected.meta.engine ?? null,
        sheets: inspected.data.sheets.map((s) => ({ name: s.name, dims: s.dims, printArea: s.printArea ?? null, merges: s.merges.length })),
        sheetDecisions,
        proposals,
        skippedSheets: Math.max(0, inspected.data.sheets.length - MAX_SHEETS),
        reusedPreviousBinding: proposals.some((p) => previous.some((b) => b.sheet_name === p.sheet))
      };
    },

    /** 머리행을 사람이 바꿨을 때 다시 제안 */
    async previewSheet(userId: string, scope: Scope, input: { sourceFileId: string; sheet: string; headerRows: number[]; review?: Pick<SaveBindingInput, "columns" | "dataStartRow" | "dataEndRow" | "excludedRows"> }) {
      await guard(userId, scope);
      const source = await sourceFile(scope, input.sourceFileId);
      const inspected = await inspect(source.storage_path);
      const info = sheetInfo(inspected.data.sheets, input.sheet);
      const { data, warnings } = await extract(source.storage_path, info.name);
      const binding = input.review ? reviewedBinding(info, data, { ...input.review, headerRows: input.headerRows }) : bindingForHeaderRows(info, data, input.headerRows);
      return { proposal: proposeFromExtract(info, data, { binding, warnings, excludedRows: input.review?.excludedRows }) };
    },

    /** 사람이 확정한 바인딩으로 원장에 저장. 행은 작업자가 다시 추출한다(브라우저가 보낸 행을 믿지 않는다). */
    async saveBinding(userId: string, scope: Scope, input: SaveBindingInput) {
      await guard(userId, scope);
      const source = await sourceFile(scope, input.sourceFileId);
      const target = await draftCycle(scope, source.cycle_id);
      const chosenType = input.assessmentType === undefined ? undefined : ASSESSMENT_TYPES.find((value) => value === input.assessmentType);
      if (input.assessmentType !== undefined && !chosenType) throw new LedgerServiceError(400, "BAD_INPUT", "평가 종류를 확인해 주세요.");
      const hadRows = (await store.listAssessments(scope, source.cycle_id)).length > 0;
      if (chosenType === "initial" && target.previous_cycle_id && hadRows) throw new LedgerServiceError(400, "BAD_INPUT", "평가 행이 있는 이월 회차는 최초 평가로 바꿀 수 없습니다.");
      const inspected = await inspect(source.storage_path);
      if (inspected.input && inspected.input.sha256 !== source.sha256) throw new LedgerServiceError(409, "SOURCE_CHANGED", "저장된 원본의 해시가 접수 때와 다르다");
      const info = sheetInfo(inspected.data.sheets, input.sheet);
      const decisions = inspected.data.sheets.map((s) => input.sheetDecisions?.find((d) => d.name === s.name) ?? { name: s.name, status: "unknown" as const });
      if (decisions.find((d) => d.name === input.sheet)?.status !== "adopted") throw new LedgerServiceError(400, "BAD_INPUT", "저장할 시트는 「채택」이어야 한다");
      if (decisions.some((d) => d.status === "excluded" && !String(d.reason ?? "").trim())) throw new LedgerServiceError(400, "BAD_INPUT", "제외한 시트에는 사유가 필요하다");

      const { data, engine } = await extract(source.storage_path, info.name);
      const binding = reviewedBinding(info, data, input);
      const shifted = shiftedTableRow(data, binding.headerRows);
      if (shifted) throw new LedgerServiceError(400, "BAD_BINDING", `${shifted}행부터 열 순서가 다른 표가 이어져 있어요. 아래 표를 다른 파일로 나눠 올려 주세요.`);
      const lastRow = lastRowOf(info, data);
      const { rows, sourceCriteria } = proposeFromExtract(info, data, { binding, excludedRows: input.excludedRows });
      if (!rows.adopted.length) throw new LedgerServiceError(400, "BAD_BINDING", "채택할 위험 문장 행이 없습니다.");
      const others = input.tablesConfirmed === true ? [] : otherTables(data, binding, rows.adopted);
      if (others.length)
        throw new LedgerServiceError(400, "TWO_TABLES", [
          ...others.map((other) => other.where === "above"
            ? `${other.row}행에서 시작하는 위쪽 표는 저장되지 않아요.`
            : `${other.row}행부터 열 순서가 다른 표가 이어지는 것 같아요. 위험성이나 허용 가능 여부가 다른 칸에 들어갈 수 있어요.`),
          "표가 하나뿐이면 그대로 저장해도 돼요. 둘 이상이면 표마다 파일을 나눠 올려 주세요. 파일마다 평가표가 따로 만들어져요."
        ].join(" "));
      const drafts: RowDraft[] = buildRowDrafts(data, binding, { fileSha256: source.sha256, adoptedRows: rows.adopted });
      const ids = [...new Set(drafts.map((d) => d.hazardIdInFile).filter((v): v is string => v !== null))];
      const known = await store.knownHazardIds(scope, ids);
      const match: IdMatchResult = matchHazardIds(drafts, known);

      let scaleId: string | null = null;
      let method = input.scale?.name?.trim() ?? "";
      if (input.scaleChoice !== undefined && input.scaleChoice !== null) {
        // 척도 단계: 내장·이미 등록된 척도·새 자체 척도 중 고른다(5단계 빈칸 — 등록된 척도를 고를 수 없던 것)
        const resolved = await resolveScale(scope, source.cycle_id, parseScaleChoice(input.scaleChoice));
        scaleId = resolved?.id ?? null;
        method = resolved ? resolved.spec.method || resolved.spec.name : "";
      } else if (input.scale && input.scale.scaleKey?.trim()) {
        const formula = input.scale.formula ?? null;
        if (formula !== null && !["product", "sum"].includes(formula)) throw new LedgerServiceError(400, "BAD_INPUT", "행렬표 척도 등록은 다음 단계 — 지금은 곱·합 또는 미등록");
        scaleId = (
          await store
            .insertScale(scope, { cycle_id: source.cycle_id, scale_key: input.scale.scaleKey.trim(), name: method || input.scale.scaleKey.trim(), method, formula, axes: (input.scale.axes ?? []) as Json })
            .catch((error) => {
              throw storeErrorToService(error);
            })
        ).id;
      }

      const recordTraces = findRecordTraces([{ name: info.name, extract: data, adoptedRows: rows.adopted }]);
      const otherSheets = inspected.data.sheets.filter((sheet) => sheet.name !== info.name);
      const scannedSheets = otherSheets.slice(0, MAX_SHEETS - 1);
      const standard = isStandardWorkbook(inspected.data.sheets.map(s => s.name), binding);
      let cover: ReturnType<typeof readStandardCover>;
      for (const other of scannedSheets) {
        if ((!standard || cover) && recordTraces.some((trace) => trace.kind === "participation") && recordTraces.some((trace) => trace.kind === "sharing")) break;
        const otherData = await extract(source.storage_path, other.name);
        if (standard && other.name === V0_SHEET_NAMES[0]) cover = readStandardCover(otherData.data);
        recordTraces.push(...findRecordTraces([{ name: other.name, extract: otherData.data }]));
      }
      const takesCoverType = input.useCoverType === true && Boolean(cover?.type) && !hadRows;
      // 표지 값은 행을 모두 저장한 뒤에 옮긴다. 먼저 옮기면 저장이 실패한 파일의 담당자와 날짜가 남는다
      const saveCover = async () => {
        if (!cover && !chosenType) return;
        const current = await draftCycle(scope, source.cycle_id);
        const patch: Partial<Pick<CycleRow, "previous_cycle_id" | "assessment_type" | "person_in_charge" | "conducted_from" | "conducted_to">> = {};
        const type = chosenType ?? (takesCoverType && current.assessment_type === "regular" ? cover?.type : undefined);
        if (type && type !== current.assessment_type) patch.assessment_type = type;
        if (type === "initial" && current.previous_cycle_id) patch.previous_cycle_id = null;
        if (current.person_in_charge == null && cover?.person) patch.person_in_charge = cover.person;
        const from = current.conducted_from || cover?.from;
        const to = current.conducted_to || cover?.to;
        if (!from || !to || from <= to) {
          if (!current.conducted_from && from) patch.conducted_from = from;
          if (!current.conducted_to && to) patch.conducted_to = to;
        }
        if (Object.keys(patch).length) await store.updateCycle(scope, source.cycle_id, patch);
      };
      const evidence: RecordTrace[] = [];
      for (const trace of recordTraces) {
        if (!evidence.some((item) => item.kind === trace.kind)) evidence.push(trace);
      }
      const saved = await store
        .insertBinding(scope, {
          cycle_id: source.cycle_id,
          source_file_id: source.id,
          sheet_name: binding.sheet,
          header_rows: binding.headerRows,
          data_start_row: binding.dataStartRow,
          data_end_row: binding.dataEndRow,
          id_column: binding.idColumn,
          columns: binding.columns as unknown as Json,
          sheet_decisions: decisions as unknown as Json,
          row_classification: { ...rows, sourceCriteria, recordTraces: evidence, recordScanLimited: otherSheets.length > scannedSheets.length } as unknown as Json,
          engine: (engine ?? null) as Json | null,
          created_by: userId
        })
        .catch((error) => {
          throw storeErrorToService(error);
        });

      // 이월 병합: 이 회차에 같은 위험요인 id 의 이월 행(앵커 없음)이 있으면 새 행을 넣지 않고 그 행에 앵커·파일 값을 붙인다.
      // 파일에 없는 칸(바인딩 안 된 칸)은 이월 값을 그대로 둔다. 앵커 있는 행과 겹치면 DB 고유 제약이 409 로 막는다.
      const carriedByHazard = new Map(
        (await store.listAssessments(scope, source.cycle_id)).filter((r) => r.hazard_id && r.anchor_row === null && r.carried_from_assessment_id).map((r) => [r.hazard_id!, r])
      );
      const merged: AssessmentRow[] = [];
      const fresh: number[] = [];
      const acceptableBound = binding.columns.some((c) => c.target === "acceptable");
      for (const [index, draft] of drafts.entries()) {
        const carried = match.rows[index].hazardId ? carriedByHazard.get(match.rows[index].hazardId!) : undefined;
        if (!carried) {
          fresh.push(index);
          continue;
        }
        carriedByHazard.delete(carried.hazard_id!);
        const before = rawValuesOf(carried);
        const columns = assessmentColumns({ ...fieldsOf(carried), ...draft.fields }, { ...(before.scale ?? {}), ...draft.scale }, draft.cells, before.ops);
        merged.push(
          await store
            .updateAssessment(scope, carried.id, {
              ...columns,
              source_file_id: source.id,
              anchor_sha256: draft.anchor.fileSha256,
              anchor_sheet: draft.anchor.sheet,
              anchor_row: draft.anchor.row,
              anchor_cell: draft.anchor.cell,
              display_order: draft.anchor.row,
              // 허용 가능 여부 열이 묶였으면 이번 파일 값을 쓴다 — 비었거나 못 읽은 칸은 종전 값이 아니라 unknown(확인 대상).
              // 허용 열 자체가 없는 옛 서식만 이월 값을 그대로 둔다
              ...(acceptableBound ? { acceptable: draft.acceptable } : {}),
              ...(scaleId ? { scale_id: scaleId, method } : {})
            } as Partial<AssessmentRow>)
            .catch((error) => {
              throw storeErrorToService(error);
            })
        );
      }

      const inserted = await store
        .insertAssessments(
          scope,
          fresh.map((index) => [drafts[index], index] as const).map(([draft, index]) => ({
            cycle_id: source.cycle_id,
            hazard_id: match.rows[index].hazardId,
            scale_id: scaleId,
            source_file_id: source.id,
            anchor_sha256: draft.anchor.fileSha256,
            anchor_sheet: draft.anchor.sheet,
            anchor_row: draft.anchor.row,
            anchor_cell: draft.anchor.cell,
            display_order: draft.anchor.row,
            location: "",
            process: "",
            task: "",
            equipment: "",
            hazard_category: "",
            cause: "",
            accident_type: "",
            hazard_text: "",
            current_controls: "",
            method,
            acceptable: draft.acceptable,
            ...assessmentColumns(draft.fields, draft.scale, draft.cells)
          })) as Omit<AssessmentRow, "id" | "organization_id" | "site_id">[]
        )
        .catch((error) => {
          throw storeErrorToService(error);
        });

      // 행은 이미 저장됐다. 표지만 못 옮겼으면 저장 실패로 알리지 않고 확인할 곳을 알려 준다
      const coverFailed = await saveCover().then(() => false, error => {
        console.warn("Could not carry the workbook cover into the cycle", error instanceof LedgerStoreError ? error.code : "unknown");
        return true;
      });
      return {
        bindingId: saved.id,
        ...(coverFailed && { coverFailed }),
        rows: { lastRow, adopted: rows.adopted.length, excluded: rows.excluded, unresolved: rows.unresolved, outside: rows.outside, aboveHeader: rows.aboveHeader.length, header: rows.header.length },
        saved: inserted.length + merged.length,
        mergedIntoCarried: merged.length,
        idMatch: { ...match.summary, rows: match.rows.map((r, i) => ({ row: drafts[i].anchor.row, ...r })) }
      };
    },

    async listAssessments(userId: string, scope: Scope, cycleId: string) {
      await guard(userId, scope);
      const cycle = await cycleIn(scope, cycleId);
      const [rows, scales] = await Promise.all([store.listAssessments(scope, cycleId), store.listScales(scope, cycleId)]);
      return {
        cycle,
        bindings: (await store.listBindings(scope, cycleId)).map((b) => ({ id: b.id, sheet: b.sheet_name, ...(isStandardSource(b) && { standard: true }), headerRows: b.header_rows, columns: b.columns, rowClassification: b.row_classification })),
        /** 이 회차 척도(행별 입력칸 모양을 정한다) */
        scales: scales.map(scaleView),
        assessments: rows.map(assessmentView)
      };
    },

    /**
     * 초안 회차의 평가 행 고치기(바인딩 칸 값·행별 위험성 입력). 확정 회차는 DB 가 거부한다.
     * 위험성 원값은 행에 걸린 척도로 검사한다 — 범위 밖은 400, 빈도·강도 계산 척도는 위험성 칸을 서버가 계산한다.
     */
    async updateAssessment(userId: string, scope: Scope, input: { assessmentId: string; bulkAssignment?: boolean; expectedAssignment?: Record<string, unknown>; fields?: Record<string, unknown>; scale?: Record<string, unknown>; acceptable?: unknown; ops?: Record<string, unknown> }) {
      await guard(userId, scope);
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = (await store.getAssessment(scope, input.assessmentId)) ?? notFound("평가 행");
        await draftCycle(scope, row.cycle_id);
        const fields = fieldsOf(row);
        for (const [key, value] of Object.entries(input.fields ?? {})) {
          if (!LEDGER_FIELDS.includes(key as LedgerField)) throw new LedgerServiceError(400, "BAD_INPUT", `모르는 칸: ${key}`);
          fields[key as LedgerField] = String(value ?? "");
        }
        const scale = riskInput(await specOfRow(scope, row), input.scale ?? {}, { ...(rawValuesOf(row).scale ?? {}) });
        if (!String(fields.hazard ?? "").trim()) throw new LedgerServiceError(400, "BAD_INPUT", "위험요인 문장은 비울 수 없다");
        // 허용 가능 여부는 사람이 정한다(척도 값에서 추론하지 않는다 — FR-06)
        if (input.acceptable !== undefined && !ACCEPTABLE.includes(input.acceptable as AssessmentRow["acceptable"])) throw new LedgerServiceError(400, "BAD_INPUT", "허용 가능 여부는 acceptable·unacceptable·conditional·unknown");
        const ops = opsInput(input.ops, rawValuesOf(row).ops);
        const original = rawValuesOf(row).origin;
        const before = fieldsOf(row);
        const edited = Object.entries(fields).some(([key, value]) => (before[key as LedgerField] ?? "") !== (value ?? ""))
          || (input.acceptable !== undefined && input.acceptable !== row.acceptable)
          || Object.keys(input.scale ?? {}).length > 0 || Object.keys(input.ops ?? {}).length > 0;
        // The store matches updated_at in the UPDATE itself. Never rebase a stale bulk intent.
        if (input.bulkAssignment && (!row.updated_at ||
          input.expectedAssignment?.owner !== (before.owner ?? "") || input.expectedAssignment?.due !== (before.due ?? ""))) {
          throw new LedgerServiceError(409, "STALE", "다른 곳에서 바뀐 줄이에요.");
        }
        if (input.bulkAssignment && !original?.defaultAssignment &&
          (original?.defaultAssignment === false || (before.owner?.trim() && fields.owner !== before.owner) || (before.due?.trim() && fields.due !== before.due))) {
          throw new LedgerServiceError(409, "STALE", "이미 바뀐 값은 그대로 두었어요.");
        }
        // 옛 판에서 사진으로 더한 위험에는 출처 표시가 없다. 엑셀에서 온 줄만 빼고 직접 고친 것으로 남긴다
        const origin: RowOrigin | undefined = edited && !input.bulkAssignment && (original || !row.source_file_id)
          ? { ...(original ?? { kind: "manual" as const }), defaultAssignment: false } : original;
        const measureEdited = (fields.controlMeasure ?? "") !== (fieldsOf(row).controlMeasure ?? "");
        const patch = { ...assessmentColumns(fields, scale, rawValuesOf(row).cells ?? {}, ops, origin && measureEdited ? { ...origin, measureEdited: true } : origin), ...(input.acceptable !== undefined ? { acceptable: input.acceptable as AssessmentRow["acceptable"] } : {}) };
        const firstTimeResult = rawValuesOf(row).firstTimeResult;
        if (rawValuesOf(row).carriedFirstTime) patch.raw_values = { ...patch.raw_values as RawValues, carriedFirstTime: true } as unknown as Json;
        if (firstTimeResult) patch.raw_values = { ...patch.raw_values as RawValues, firstTimeResult } as unknown as Json;
        const updated = await store.updateAssessment(scope, row.id, patch as Partial<AssessmentRow>, row.updated_at).catch((error) => {
          if (error instanceof LedgerStoreError && error.code === "STALE") return null;
          throw storeErrorToService(error);
        });
        if (!updated && input.bulkAssignment) break;
        if (!updated) continue;
        return { assessment: { id: updated.id, defaultAssignment: origin?.defaultAssignment === true, manualAssignment: origin?.defaultAssignment === false, scaleId: updated.scale_id, fields: fieldsOf(updated), scale: rawValuesOf(updated).scale ?? {}, ops: rawValuesOf(updated).ops ?? {}, acceptable: updated.acceptable } };
      }
      throw new LedgerServiceError(409, "STALE", "다른 변경이 있어요. 다시 저장해 주세요.");
    },

    /** 사람이 원장에 직접 더한 행(앵커 없음) — 내려받을 때 서식 행을 넣어 추가된다. 척도는 이 회차 행에 가장 많이 걸린 것을 따른다 */
    async addAssessment(userId: string, scope: Scope, input: { cycleId: string; defaultAssignment?: boolean; fields: Record<string, unknown>; scale?: Record<string, unknown> }) {
      await guard(userId, scope);
      await draftCycle(scope, input.cycleId);
      const fields: Partial<Record<LedgerField, string>> = {};
      for (const [key, value] of Object.entries(input.fields ?? {})) {
        if (!LEDGER_FIELDS.includes(key as LedgerField)) throw new LedgerServiceError(400, "BAD_INPUT", `모르는 칸: ${key}`);
        fields[key as LedgerField] = String(value ?? "");
      }
      if (!String(fields.hazard ?? "").trim()) throw new LedgerServiceError(400, "BAD_INPUT", "위험요인 문장이 필요하다");
      const rows = await store.listAssessments(scope, input.cycleId);
      const inherited = inheritedScale(rows, await store.listScales(scope, input.cycleId));
      const scale = riskInput(inherited.spec, input.scale ?? {}, {});
      const [row] = await store
        .insertAssessments(scope, [
          {
            cycle_id: input.cycleId,
            hazard_id: null,
            scale_id: inherited.id,
            source_file_id: null,
            anchor_sha256: null,
            anchor_sheet: null,
            anchor_row: null,
            anchor_cell: null,
            display_order: null,
            location: "",
            process: "",
            task: "",
            equipment: "",
            hazard_category: "",
            cause: "",
            accident_type: "",
            hazard_text: "",
            current_controls: "",
            method: inherited.method,
            acceptable: "unknown",
            ...assessmentColumns(fields, scale, {}, undefined, input.defaultAssignment && fields.controlMeasure?.trim()
              ? { kind: fields.process ? "manual" : "photo", defaultAssignment: true } : undefined)
          } as Omit<AssessmentRow, "id" | "organization_id" | "site_id">
        ])
        .catch((error) => {
          throw storeErrorToService(error);
        });
      return { assessmentId: row.id, assessment: assessmentView(row) };
    },

    /** 확정 — ID 없는 행에 위험요인 uuid 발급(재시도 가능: 빈 행만 발급) 후 회차 잠금 */
    async confirmCycle(userId: string, scope: Scope, input: { cycleId: string; measuresCompletedOn: string; confirmedByName: string; overrideReason?: string | null }) {
      await guard(userId, scope);
      const draft = await draftCycle(scope, input.cycleId);
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(String(input.measuresCompletedOn ?? ""))) throw new LedgerServiceError(400, "BAD_INPUT", "개선대책 수립 완료일(YYYY-MM-DD)이 필요하다");
      const name = String(input.confirmedByName ?? "").trim();
      if (!name) throw new LedgerServiceError(400, "BAD_INPUT", "확정자 이름이 필요하다");
      const reason = String(input.overrideReason ?? "").trim().slice(0, 2000) || null;

      // 품질 점검을 서버가 다시 계산해 확정 기록에 남긴다(FR-12·FR-14). 필수 누락 처리는 정책(PRD §13-2 미결)을 따른다.
      const findings = await runQuality(scope, draft);
      const gate = qualityGate(findings, qualityPolicy, reason);
      const summary = summarize(findings);
      if (!gate.allowed) {
        const message = gate.code === "QUALITY_BLOCKED" ? `필수 항목 누락 ${summary.required}건 — 채운 뒤 확정한다` : `필수 항목 누락 ${summary.required}건 — 확정하려면 사유를 적는다`;
        throw new LedgerServiceError(422, gate.code, message, { policy: qualityPolicy, summary, findings });
      }
      const confirmQuality = { policy: qualityPolicy, checkedOn: today(), summary, reasonRequired: gate.reasonRequired, findings } as unknown as Json;

      const rows = await store.listAssessments(scope, input.cycleId);
      const pending = rows.filter((r) => r.hazard_id === null);
      const ids = await store.issueHazards(scope, input.cycleId, pending.length).catch((error) => {
        throw storeErrorToService(error);
      });
      if (ids.length !== pending.length) throw new LedgerServiceError(500, "MISSING_IDS", "위험요인 발급 수가 맞지 않습니다.");
      for (let start = 0; start < pending.length; start += 20) {
        const batch = await Promise.allSettled(pending.slice(start, start + 20).map((row, i) =>
          store.updateAssessment(scope, row.id, { hazard_id: ids[start + i] })));
        for (const result of batch) if (result.status === "rejected") throw storeErrorToService(result.reason);
      }
      const cycle = await store
        .confirmCycle(scope, input.cycleId, { measures_completed_on: input.measuresCompletedOn, confirmed_by: userId, confirmed_by_name: name, confirm_quality: confirmQuality, confirm_reason: reason })
        .catch((error) => {
          throw storeErrorToService(error);
        });
      return { cycle, issued: ids.length, carried: rows.length - pending.length, quality: { policy: qualityPolicy, summary, reasonRecorded: reason !== null } };
    },

    /** 회의 결정(FR-06) — 사람이 입력한 상태·확인자·근거. 누가(created_by)·언제(decided_at)는 서버가 넣는다. 초안 회차만(확정 뒤 RA001). */
    async addDecision(
      userId: string,
      scope: Scope,
      input: { cycleId: string; assessmentId?: string | null; meetingKind?: unknown; meetingOn?: unknown; status: unknown; decision?: unknown; confirmedByName: unknown; basis: unknown }
    ) {
      await guard(userId, scope);
      await draftCycle(scope, input.cycleId);
      if (!DECISION_STATUS.includes(input.status as DecisionRow["status"])) throw new LedgerServiceError(400, "BAD_INPUT", "결정 상태는 adopted·modified·deferred·rejected");
      const confirmedBy = String(input.confirmedByName ?? "").trim();
      const basis = String(input.basis ?? "").trim();
      if (!confirmedBy || confirmedBy.length > 100) throw new LedgerServiceError(400, "BAD_INPUT", "확인자 이름(1~100자)이 필요하다");
      if (!basis || basis.length > 2000) throw new LedgerServiceError(400, "BAD_INPUT", "결정 근거(사유, 1~2000자)가 필요하다");
      const meetingKind = input.meetingKind === undefined || input.meetingKind === null || input.meetingKind === "" ? null : input.meetingKind;
      if (meetingKind !== null && meetingKind !== "pre" && meetingKind !== "final") throw new LedgerServiceError(400, "BAD_INPUT", "회의 종류는 pre·final");
      const meetingOn = String(input.meetingOn ?? "").trim() || null;
      if (meetingOn && !ISO_DATE.test(meetingOn)) throw new LedgerServiceError(400, "BAD_INPUT", "회의일은 YYYY-MM-DD");
      if (input.assessmentId) {
        const row = await store.getAssessment(scope, input.assessmentId);
        if (!row || row.cycle_id !== input.cycleId) notFound("평가 행");
      }
      const decision = await store
        .insertDecision(scope, {
          cycle_id: input.cycleId,
          assessment_id: input.assessmentId || null,
          meeting_kind: meetingKind as DecisionRow["meeting_kind"],
          meeting_on: meetingOn,
          status: input.status as DecisionRow["status"],
          decision: String(input.decision ?? "").slice(0, 2000),
          confirmed_by_name: confirmedBy,
          basis,
          created_by: userId
        })
        .catch((error) => {
          throw storeErrorToService(error);
        });
      return { decision };
    },

    /** 조치(FR-07) — 평가 행의 개선대책 1:N. 대책 단계(control_stage)는 사람이 고른다(품질 점검 RQ-R06 의 근거). 확정 회차에도 추가할 수 있다(013 'actions'). */
    async addAction(userId: string, scope: Scope, input: { assessmentId: string; measure: unknown; controlStage?: unknown; owner?: unknown; dueOn?: unknown; previousActionId?: string | null; note?: unknown }) {
      await guard(userId, scope);
      const row = (await store.getAssessment(scope, input.assessmentId)) ?? notFound("평가 행");
      await cycleIn(scope, row.cycle_id);
      const measure = String(input.measure ?? "").trim();
      if (!measure || measure.length > 1000) throw new LedgerServiceError(400, "BAD_INPUT", "개선대책(1~1000자)이 필요하다");
      const stage = input.controlStage === undefined || input.controlStage === null || input.controlStage === "" ? null : input.controlStage;
      if (stage !== null && !(CONTROL_STAGES as readonly unknown[]).includes(stage)) throw new LedgerServiceError(400, "BAD_INPUT", "대책 단계는 elimination·engineering·administrative·ppe");
      const dueOn = String(input.dueOn ?? "").trim() || null;
      if (dueOn && !ISO_DATE.test(dueOn)) throw new LedgerServiceError(400, "BAD_INPUT", "기한은 YYYY-MM-DD");
      if (input.previousActionId) (await store.getAction(scope, input.previousActionId)) ?? notFound("전 조치");
      const action = await store
        .insertAction(scope, {
          cycle_id: row.cycle_id,
          assessment_id: row.id,
          previous_action_id: input.previousActionId || null,
          measure,
          control_stage: stage as ActionRow["control_stage"],
          owner: String(input.owner ?? "").trim().slice(0, 100),
          due_on: dueOn,
          note: String(input.note ?? "").slice(0, 2000),
          created_by: userId
        })
        .catch((error) => {
          throw storeErrorToService(error);
        });
      return { action };
    },

    /** 조치 상태 바꾸기 = ra_action_events 한 줄 추가(초안·확정 모두 이 길 하나). 허용 전이만, 이전 상태는 서버가 읽은 값. */
    async changeActionStatus(userId: string, scope: Scope, input: { actionId: string; toStatus: unknown; evidenceRefs?: unknown; checkedBy?: unknown; checkedOn?: unknown; note?: unknown; expectedFrom?: unknown }) {
      await guard(userId, scope);
      const action = (await store.getAction(scope, input.actionId)) ?? notFound("조치");
      if (input.expectedFrom !== undefined && input.expectedFrom !== action.status) throw new LedgerServiceError(409, "STATUS_CHANGED", "조치의 현재 상태가 바뀌었다(다시 불러와서)");
      const evidence = evidenceStrings(input.evidenceRefs);
      if (evidence.length > 10 || evidence.some((v) => v.length > 500)) throw new LedgerServiceError(400, "BAD_INPUT", "증빙은 한 번에 10개, 각 500자 이내");
      const checkedBy = String(input.checkedBy ?? "").trim() || null;
      const checkedOn = String(input.checkedOn ?? "").trim() || null;
      const existing = evidenceStrings(action.evidence_refs).length;
      const error = transitionError({ from: action.status, to: input.toStatus, existingEvidence: existing, newEvidence: evidence.length, checkedBy, checkedOn });
      if (error) throw new LedgerServiceError(422, "BAD_TRANSITION", error);
      const event = await store
        .insertActionEvent(scope, {
          cycle_id: action.cycle_id,
          action_id: action.id,
          from_status: action.status,
          to_status: input.toStatus as ActionRow["status"],
          evidence_refs: evidence as unknown as Json,
          checked_by: input.toStatus === "effect_verified" ? checkedBy : null,
          checked_on: input.toStatus === "effect_verified" ? checkedOn : null,
          note: String(input.note ?? "").slice(0, 2000),
          created_by: userId
        })
        .catch((e) => {
          throw storeErrorToService(e);
        });
      return { event, action: await store.getAction(scope, action.id) };
    },

    async listActions(userId: string, scope: Scope, cycleId: string) {
      await guard(userId, scope);
      await cycleIn(scope, cycleId);
      const [actions, events] = await Promise.all([store.listActions(scope, cycleId), store.listActionEvents(scope, cycleId)]);
      return {
        actions: actions.map((a) => ({ ...a, allowedNext: ACTION_TRANSITIONS[a.status], events: events.filter((e) => e.action_id === a.id) }))
      };
    },

    /** 근로자 참여 기록(FR-13, 고시 제6조·시행규칙 제37조의2). 역할·인원수만 — 실명·명부 키는 거절(PRD §13-3 미결). 확정 뒤에도 추가만(013 'append'). */
    async addParticipation(userId: string, scope: Scope, cycleId: string, body: Record<string, unknown>) {
      await guard(userId, scope);
      // 확정하면서 함께 저장하는 기록은 다른 창이 먼저 확정했으면 더하지 않는다
      await (body.draftOnly === true ? draftCycle : cycleIn)(scope, cycleId);
      refuseNames(body);
      const parsed = parseParticipation(body);
      if ("errors" in parsed) throw new LedgerServiceError(400, "BAD_INPUT", parsed.errors.map((e) => e.message).join(" · "), { errors: parsed.errors });
      const requestId = typeof body.requestId === "string" && UUID.test(body.requestId) ? body.requestId : undefined;
      const participation = await store
        .insertParticipation(scope, { ...parsed.value, ...(requestId ? { id: requestId } : {}), cycle_id: cycleId, created_by: userId } as Parameters<LedgerStore["insertParticipation"]>[1])
        .catch(async error => {
          if (requestId && error instanceof LedgerStoreError && error.code === "23505") {
            const saved = (await store.listParticipation(scope, cycleId)).find(row => row.id === requestId);
            if (saved && saved.participant_count === parsed.value.participant_count && saved.method === parsed.value.method) return saved;
          }
          throw storeErrorToService(error);
        });
      return { participation: withoutRoster(participation) };
    },

    /** 근로자 공유 기록(FR-13, 시행규칙 제37조의3·고시 제17조). 대상은 직무·부서 글(이름 아님). 확정 뒤에도 추가만. */
    async addSharing(userId: string, scope: Scope, cycleId: string, body: Record<string, unknown>, kind: "sharing" | "tbm" = "sharing") {
      await guard(userId, scope);
      await cycleIn(scope, cycleId);
      refuseNames(body);
      let parsed: ReturnType<typeof parseSharing>;
      if (kind === "tbm") {
        const row = await store.getAssessment(scope, String(body.assessmentId ?? ""));
        if (!row || row.cycle_id !== cycleId) return notFound("평가 행");
        parsed = parseTbmLog(body, tbmTaskLabel(row.process, row.task, fieldsOf(row).taskDetail ?? "") || "작업 미기재", row.hazard_text.trim());
      } else {
        parsed = parseSharing(body, body.method === "safety_education");
        if ("value" in parsed && parsed.value.method_detail === TBM_LOG_LABEL)
          throw new LedgerServiceError(400, "BAD_INPUT", "작업 전 안전회의 일지에서 실제 공유한 위험을 골라 주세요.");
      }
      if ("errors" in parsed) throw new LedgerServiceError(400, "BAD_INPUT", parsed.errors.map((e) => e.message).join(" · "), { errors: parsed.errors });
      const education = body.method === "safety_education";
      const materialId = education ? body.materialId : body.artifactId;
      if (kind === "sharing" && typeof materialId === "string" && materialId.trim()) {
        const artifact = UUID.test(materialId.trim()) && await store.getRecordArtifact(scope, cycleId, materialId.trim(), education ? "education" : "broadcast");
        if (!artifact || (education && educationEdition(artifact.edition)?.course !== body.course))
          throw new LedgerServiceError(400, "BAD_INPUT", education ? "이 회차에서 같은 교육 종류로 발행한 교안을 골라 주세요." : "이 회차에서 발행한 전파본을 골라 주세요.");
        // Only the scoped publication lookup establishes the link. Free-text references cannot.
        if (artifact.template_id === "broadcast" && parsed.value.timing === "after" && !isResultSharingMethod(parsed.value))
          parsed.value.evidence_refs.push({ resultConfirmed: true });
      }
      if (kind === "tbm" && body.artifactId !== undefined) {
        const artifact = typeof body.artifactId === "string" && UUID.test(body.artifactId) && await store.getRecordArtifact(scope, cycleId, body.artifactId, "tbm");
        const card = artifact && cardDetails(artifact);
        if (!card || card.workDate !== body.workDate) throw new LedgerServiceError(400, "BAD_INPUT", "같은 회차와 작업일에 발행한 카드를 골라 주세요.");
        if (card.shownRisks && !card.shownRisks.some(risk => risk.id === body.assessmentId && risk.task === body.taskLabel && risk.hazard === body.hazard))
          throw new LedgerServiceError(400, "BAD_INPUT", "카드에 실린 작업과 위험을 골라 주세요.");
        parsed.value.evidence_refs.push(`사용 카드 ${card.id}`);
      }
      const sharing = await store
        .insertSharing(scope, { ...parsed.value, cycle_id: cycleId, created_by: userId } as Parameters<LedgerStore["insertSharing"]>[1])
        .catch((error) => {
          throw storeErrorToService(error);
        });
      return { sharing };
    },

    async deleteRecord(userId: string, scope: Scope, cycleId: string, kind: "participation" | "sharing", id: string) {
      if (!UUID.test(id) || !UUID.test(cycleId)) return notFound("기록");
      try {
        await guard(userId, scope);
      } catch (error) {
        if (error instanceof LedgerScopeError) return notFound("기록");
        throw error;
      }
      const cycle = await store.getCycle(scope, cycleId);
      if (!cycle) return notFound("기록");
      if (cycle.status !== "draft") {
        const records = kind === "participation" ? await store.listParticipation(scope, cycleId) : await store.listSharing(scope, cycleId);
        if (!records.some(row => row.id === id && row.method !== "safety_education" &&
          !(row.method === "periodic_meeting" && row.method_detail === TBM_LOG_LABEL))) return notFound("기록");
        throw new LedgerServiceError(409, "CONFIRMED", "확정된 회차의 기록은 지울 수 없어요.");
      }
      if (!await store.deleteRecord(scope, cycleId, kind, id)) return notFound("기록");
    },

    async listRecords(userId: string, scope: Scope, cycleId: string) {
      await guard(userId, scope);
      await cycleIn(scope, cycleId);
      const [participation, sharing, artifacts] = await Promise.all([
        store.listParticipation(scope, cycleId), store.listSharing(scope, cycleId), store.listRecordArtifacts(scope, cycleId)
      ]);
      const materials = artifacts.filter(a => a.template_id !== "tbm").flatMap(a => {
        const education = a.template_id === "education" ? educationEdition(a.edition) : null;
        if (a.template_id === "education" && !education) return [];
        const label = education ? educationFileLabel(education.course, education.date) : "회의 결과 전파본";
        const suffix = education ? `교안(${COURSE_LABEL[education.course]}) ${education.date}` : label;
        const base = a.edition.slice(0, -(suffix.length + 1)).replace(/ r\d+$/u, "");
        return [{ kind: a.template_id, id: a.id, fileName: exportFileName(base, label, "pptx"), issuedAt: a.issued_at,
          date: kstToday(Date.parse(a.issued_at)), ...education }];
      });
      const automatic = await reportParticipation(scope, cycleId, participation);
      return { participation: participation.map(p => automatic?.has(p.id)
        ? { ...withoutRoster(p), fromWorkerReport: true, ...automatic.get(p.id) } : withoutRoster(p)), sharing, materials,
        tbmCards: artifacts.filter(a => a.template_id === "tbm").map(cardDetails) };
    },

    async listDecisions(userId: string, scope: Scope, cycleId: string) {
      await guard(userId, scope);
      await cycleIn(scope, cycleId);
      return { decisions: await store.listDecisions(scope, cycleId) };
    },

    /** 같은 서식으로 내려받기 — 원본 사본의 바뀐 바인딩 칸만 갱신하고 행마다 위험요인 ID 를 싣는다 */
    async previewExport(userId: string, scope: Scope, cycleId: string) {
      await guard(userId, scope);
      return (await workbookPlan(scope, cycleId)).review;
    },

    async exportWorkbook(userId: string, scope: Scope, input: { cycleId: string; strict?: boolean }) {
      await guard(userId, scope);
      const { cycle, source, info, plan, review } = await workbookPlan(scope, input.cycleId);

      const artifactId = deps.newId();
      const outPath = artifactPath(scope, input.cycleId, artifactId, "xlsx");
      const [inputUrl, outputUrl] = await Promise.all([files.signDownload(source.storage_path), files.signUpload(outPath)]);
      // 위험요인 ID 열은 관리용이라 숨긴다(k-labor 1d26d37 hiddenColumns — 보존 비교에서 의도한 변경). 재업로드 때 작업자는 숨긴 열도 읽는다.
      const hiddenColumns: FillHiddenColumns[] = [{ sheet: info.name, columns: [plan.idColumn] }];
      const args: Record<string, unknown> = { cells: plan.cells, hiddenColumns, strict: input.strict === true };
      if (plan.rows) args.rows = plan.rows;
      const filled = await runJob<FillXlsxData>({ op: "xlsx.fill", inputUrl: inputUrl.url, outputUrl: outputUrl.url, args });
      if (!filled.output) throw new LedgerServiceError(502, "WORKER_NO_OUTPUT", "작업자가 결과 파일을 올리지 않았다");

      const edition = `${cycle.cycle_label} r${cycle.revision_no} ${cycle.status === "confirmed" ? "확정" : "초안"}`;
      const artifact = await recordArtifact(scope, {
        id: artifactId,
        cycle_id: input.cycleId,
        kind: "workbook",
        edition,
        sha256: filled.output.sha256,
        storage_path: outPath,
        size_bytes: filled.output.bytes,
        template_id: source.sha256,
        template_version: null,
        engine_version: filled.meta.engine ? `${filled.meta.engine.name}@${filled.meta.engine.version}+${filled.meta.engine.commit.slice(0, 12)}${filled.meta.engine.dirty ? "-dirty" : ""}` : null,
        issued_by: userId
      });
      const baseName = source.file_name.replace(/\.xlsx$/iu, "");
      const download = await signExport(artifact.storage_path, baseName, cycle.status === "confirmed" ? "확정" : "초안", "xlsx");
      return {
        review,
        artifact: { id: artifact.id, sha256: artifact.sha256, edition, sizeBytes: artifact.size_bytes },
        download,
        plan: { idColumn: plan.idColumn, counts: plan.counts, conflicts: plan.conflicts },
        intendedCells: writebackIntendedCells(plan),
        changedCells: filled.data.changedCells,
        preserved: filled.data.preserved,
        warnings: filled.warnings,
        hiddenColumns,
        idsIncluded: cycle.status === "confirmed"
      };
    },

    /**
     * 표준 서식 내려받기 — 올린 원본이 없는 회차(처음 만들어요)용. 원장 행 → v0 서식 spec → 작업자 xlsx.make(엔진 makeXlsxFromSpec) → 산출물.
     * 공개 엔진 MCP 는 요청 64KB 상한이라 음식점 초안 54행(약 72KB)도 넘는다 → 요청 2MB 인 작업자 경로(261130 실측).
     * 원본이 있는 회차는 exportWorkbook(받은 서식 그대로 되쓰기)을 쓴다.
     */
    async exportStandardWorkbook(userId: string, scope: Scope, input: { cycleId: string; siteName?: string }) {
      await guard(userId, scope);
      const cycle = await cycleIn(scope, input.cycleId);
      const [rows, scales, participation, sharing, decisions, artifacts] = await Promise.all([
        store.listAssessments(scope, cycle.id),
        store.listScales(scope, cycle.id),
        store.listParticipation(scope, cycle.id),
        store.listSharing(scope, cycle.id),
        store.listDecisions(scope, cycle.id),
        store.listRecordArtifacts(scope, cycle.id)
      ]);
      if (!rows.length) throw new LedgerServiceError(422, "NO_ROWS", "평가 행이 없는 회차는 내려받지 않는다");
      const specs = new Map(scales.map(s => [s.id, specFromRow(s)]));
      const v0Rows = rows.map(row => {
        const fields = fieldsOf(row);
        const scaleSpec = row.scale_id ? specs.get(row.scale_id) : undefined;
        return {
          ...ledgerRowToV0Row(row, fields, scaleSpec?.key ?? null),
          scaleSpec,
          acceptanceCondition: fields.acceptanceCondition
        };
      });
      const confirmed = cycle.status === "confirmed";
      const { organizations } = await this.context(userId);
      const org = organizations.find(item => item.id === scope.organizationId) ?? notFound("회사");
      const current = org.sites.find(item => item.id === scope.siteId) ?? notFound("사업장");
      const site = current.name.trim().slice(0, 60) || "사업장";
      const shared = organizations.some(item => item.sites.some(s => s.id !== scope.siteId && s.name.trim() === site));
      const numbers = new Map(rows.map((row, i) => [row.id, i + 1]));
      const statuses = { adopted: "채택", modified: "수정 채택", deferred: "다음 회의로 미룸", rejected: "기각" };
      const meetings = decisions.map(d => ({
        date: d.meeting_on ?? kstToday(Date.parse(d.decided_at)),
        agenda: d.meeting_kind === "pre" ? "사전 회의" : d.meeting_kind === "final" ? "최종 회의" : null,
        decision: [statuses[d.status], d.decision].filter(Boolean).join(" · "),
        relatedNumbers: d.assessment_id ? numbers.get(d.assessment_id) : "회차 전체",
        note: `확인 ${d.confirmed_by_name}\n근거 ${d.basis}`
      }));
      const names = participation.some(p => p.method === "other" && ["근로자 제보", "제보자 조치 결과 확인"].includes(p.method_detail))
        ? await store.reportParticipantNames?.(scope, cycle.id) : undefined;
      const spec = buildV0WorkbookSpec({
        siteName: site,
        cycle: cycle.cycle_label,
        basisAt: today(),
        assessmentType: ASSESSMENT_TYPE_LABEL[cycle.assessment_type],
        period: cycle.conducted_from || cycle.conducted_to ? `${cycle.conducted_from ?? ""} ~ ${cycle.conducted_to ?? ""}` : "",
        personInCharge: cycle.person_in_charge ?? "",
        status: confirmed ? { label: "확정", version: cycle.revision_no } : { label: "초안" },
        ...workbookRecords(participation.map(withoutRoster), sharing, artifacts, names),
        meetings
      }, v0Rows);
      const artifactId = deps.newId();
      const outPath = artifactPath(scope, cycle.id, artifactId, "xlsx");
      const outputUrl = await files.signUpload(outPath);
      const made = await runJob<{ sheets: string[] }>({ op: "xlsx.make", outputUrl: outputUrl.url, args: { spec } });
      if (!made.output) throw new LedgerServiceError(502, "WORKER_NO_OUTPUT", "작업자가 결과 파일을 올리지 않았다");
      const { sha256, bytes } = made.output;
      const engine = made.meta.engine ? `${made.meta.engine.name}@${made.meta.engine.version}+${made.meta.engine.commit.slice(0, 12)}${made.meta.engine.dirty ? "-dirty" : ""}` : null;
      const edition = `${cycle.cycle_label} r${cycle.revision_no} ${confirmed ? "확정" : "초안"}`;
      const artifact = await recordArtifact(scope, {
        id: artifactId,
        cycle_id: cycle.id,
        kind: "workbook",
        edition,
        sha256,
        storage_path: outPath,
        size_bytes: bytes,
        template_id: "safeclaw-v0-standard",
        template_version: null,
        engine_version: engine,
        issued_by: userId
      });
      const base = shared ? `${org.name}_${site}` : site;
      const download = await signExport(artifact.storage_path, `${base}_${cycle.cycle_label}`, confirmed ? "확정" : "초안", "xlsx");
      return { artifact: { id: artifact.id, sha256, edition, sizeBytes: bytes }, download, idsIncluded: false };
    },

    /**
     * 회의자료 PPT(회의 전 검토안 pre / 회의 후 확정본 final / 회의 결과 전파본 broadcast) — 원장 행 → 스냅숏 → 작업자 pptx.meeting·pptx.broadcast(입력 파일 없음).
     * 올린 서식이 없어도 만든다. 전 회차 행은 회차의 previous_cycle_id 에서. 확정본은 확정 회차에서만.
     * 조치 원장 상태·사진·근로자 의견은 아직 싣지 않는다(설계 docs/risk-v0/회의·전파_덱_설계_261127.md §5).
     */
    async exportMeeting(userId: string, scope: Scope, input: { cycleId: string; kind: unknown; siteName?: string }) {
      await guard(userId, scope);
      if (input.kind !== "pre" && input.kind !== "final" && input.kind !== "broadcast") throw new LedgerServiceError(400, "BAD_INPUT", "회의 종류는 pre·final·broadcast");
      // broadcast = 회의 결과 전파본(근로자 공유) — 확정본과 같은 스냅숏을 작업자 pptx.broadcast 로 그린다
      const broadcast = input.kind === "broadcast";
      const kind: "pre" | "final" = broadcast ? "final" : (input.kind as "pre" | "final");
      const cycle = await cycleIn(scope, input.cycleId);
      if (kind === "final" && cycle.status !== "confirmed") throw new LedgerServiceError(409, "NOT_CONFIRMED", broadcast ? "회의 결과 전파본은 확정된 회차에서만 만든다" : "회의 후 확정본은 확정된 회차에서만 만든다");
      const prev = cycle.previous_cycle_id ? await cycleIn(scope, cycle.previous_cycle_id) : null;
      const [rows, scales, prevRows, prevScales, bindings, prevBindings] = await Promise.all([
        store.listAssessments(scope, cycle.id),
        store.listScales(scope, cycle.id),
        prev ? store.listAssessments(scope, prev.id) : Promise.resolve([] as AssessmentRow[]),
        prev ? store.listScales(scope, prev.id) : Promise.resolve([] as ScaleRow[]),
        broadcast ? Promise.resolve([]) : store.listBindings(scope, cycle.id),
        prev && !broadcast ? store.listBindings(scope, prev.id) : Promise.resolve([])
      ]);
      if (!rows.length) throw new LedgerServiceError(422, "NO_ROWS", "평가 행이 없는 회차는 회의자료를 만들지 않는다");
      const toV0 = (list: AssessmentRow[], scaleRows: ScaleRow[]) => {
        const keyOf = new Map(scaleRows.map((s) => [s.id, s.scale_key]));
        return list.map((r) => ledgerRowToV0Row(r, fieldsOf(r), r.scale_id ? (keyOf.get(r.scale_id) ?? null) : null));
      };
      const site = (input.siteName ?? "").trim().slice(0, 60) || "사업장";
      // 엑셀 「번호」는 두 회차가 다 기본 서식일 때만(전 회차 없으면 이번만) — 올린 서식이 섞이면 원본 번호·ID 와 섞여 「번호」 열에 ID 가 찍힌다(PR C2 비평 2). 전파본은 번호를 안 쓴다
      const standard = !broadcast && bindings.length === 0 && (!prev || prevBindings.length === 0);
      const numbered = { current: standard, prior: standard && Boolean(prev) };
      const snapshot = buildMeetingSnapshot({ ...meetingHead(cycle, kind, site), rows: toV0(rows, scales), prevRows: toV0(prevRows, prevScales), numbered });

      const artifactId = deps.newId();
      const outPath = artifactPath(scope, cycle.id, artifactId, "pptx");
      const outputUrl = await files.signUpload(outPath);
      const made = await runJob<{ slides: unknown[]; overflowEstimates: unknown[] }>(
        broadcast ? { op: "pptx.broadcast", outputUrl: outputUrl.url, args: { snapshot, theme: "water" } } : { op: "pptx.meeting", outputUrl: outputUrl.url, args: { snapshot, kind, theme: "water" } }
      );
      if (!made.output) throw new LedgerServiceError(502, "WORKER_NO_OUTPUT", "작업자가 결과 파일을 올리지 않았다");

      const label = broadcast ? "회의 결과 전파본" : kind === "pre" ? "회의 전 검토안" : "회의 후 확정본";
      const edition = `${cycle.cycle_label} r${cycle.revision_no} ${label}`;
      const artifact = await recordArtifact(scope, {
        id: artifactId,
        cycle_id: cycle.id,
        // 전파본은 013 check 에 따로 이름이 없어 other(마이그레이션 없음)
        kind: broadcast ? "other" : "meeting_pptx",
        edition,
        sha256: made.output.sha256,
        storage_path: outPath,
        size_bytes: made.output.bytes,
        template_id: broadcast ? "broadcast" : `meeting-${kind}`,
        template_version: null,
        engine_version: made.meta.engine ? `${made.meta.engine.name}@${made.meta.engine.version}+${made.meta.engine.commit.slice(0, 12)}${made.meta.engine.dirty ? "-dirty" : ""}` : null,
        issued_by: userId
      });
      const download = await signExport(artifact.storage_path, cycle.cycle_label, label, "pptx");
      return {
        artifact: { id: artifact.id, sha256: artifact.sha256, edition, sizeBytes: artifact.size_bytes, issued_at: artifact.issued_at },
        download,
        slides: made.data.slides,
        overflowEstimates: made.data.overflowEstimates,
        warnings: made.warnings
      };
    },

    /**
     * TBM 카드 PPT(작업 전 안전점검, 전파 덱) — 원장 행 → 작업별 TBM 스냅숏 → 작업자 pptx.tbm(입력 파일 없음).
     * 이번 회차 행을 작업(장소·공정·작업)별로 묶어 넘기고, 고르기(3개 이내)는 엔진이 한다. 산출물 kind = other(013 check 그대로), template tbm.
     * 확인 질문·중대재해 우려 표시는 원장에 칸이 없어 아직 싣지 않는다(설계 docs/risk-v0/회의·전파_덱_설계_261127.md §3).
     */
    async exportTbm(userId: string, scope: Scope, input: { cycleId: string; workDate: unknown; siteName?: string }) {
      await guard(userId, scope);
      const workDate = String(input.workDate ?? "").trim();
      if (!ISO_DATE.test(workDate)) throw new LedgerServiceError(400, "BAD_INPUT", "작업일은 YYYY-MM-DD");
      const cycle = await cycleIn(scope, input.cycleId);
      const prev = cycle.previous_cycle_id ? await cycleIn(scope, cycle.previous_cycle_id) : null;
      const [rows, scales, prevRows, prevScales] = await Promise.all([
        store.listAssessments(scope, cycle.id),
        store.listScales(scope, cycle.id),
        prev ? store.listAssessments(scope, prev.id) : Promise.resolve([] as AssessmentRow[]),
        prev ? store.listScales(scope, prev.id) : Promise.resolve([] as ScaleRow[])
      ]);
      const toV0 = (list: AssessmentRow[], scaleRows: ScaleRow[]) => {
        const keyOf = new Map(scaleRows.map((s) => [s.id, s.scale_key]));
        return list.map((r) => ledgerRowToV0Row(r, fieldsOf(r), r.scale_id ? (keyOf.get(r.scale_id) ?? null) : null));
      };
      const site = (input.siteName ?? "").trim().slice(0, 60) || "사업장";
      const head = meetingHead(cycle, "pre", site);
      const cardRows = toV0(rows, scales);
      const riskByKey = new Map<string, { id: string; task: string; hazard: string }>();
      cardRows.forEach((row, index) => {
        // Display IDs on cards are shortened. Keep two rows with the same prefix distinguishable.
        if (riskByKey.has(rowKey(row))) row.hazardId = rows[index].id;
        riskByKey.set(rowKey(row), { id: rows[index].id, task: tbmTaskLabel(row.process, row.task) || "작업 미기재", hazard: row.hazard.trim() });
      });
      const snapshot = buildTbmSnapshot({ site, workDate, basisDate: head.basisDate, cycle: cycle.cycle_label, revision: head.revision, rows: cardRows, prevRows: toV0(prevRows, prevScales), measureFit: TBM_MEASURE_FIT });
      if (!snapshot.tasks.length) throw new LedgerServiceError(422, "NO_ROWS", "위험요인이 적힌 평가 행이 없는 회차는 TBM 카드를 만들지 않는다");

      const artifactId = deps.newId();
      const outPath = artifactPath(scope, cycle.id, artifactId, "pptx");
      const outputUrl = await files.signUpload(outPath);
      const made = await runJob<{ slides: unknown[]; picks: { taskId: string; shown: string[]; omitted: string[] }[]; overflowEstimates: unknown[] }>({ op: "pptx.tbm", outputUrl: outputUrl.url, args: { snapshot, theme: "water" } });
      if (!made.output) throw new LedgerServiceError(502, "WORKER_NO_OUTPUT", "작업자가 결과 파일을 올리지 않았다");
      const shownRisks = made.data.picks.flatMap(pick => pick.shown.map(key => {
        const risk = riskByKey.get(key);
        if (!risk) throw new LedgerServiceError(502, "WORKER_BAD_OUTPUT", "카드에 실린 위험을 평가 행과 연결하지 못했어요.");
        return risk;
      }));

      const edition = `${cycle.cycle_label} r${cycle.revision_no} TBM 카드 ${workDate}`;
      const artifact = await recordArtifact(scope, {
        id: artifactId,
        cycle_id: cycle.id,
        kind: "other",
        edition,
        sha256: made.output.sha256,
        storage_path: outPath,
        size_bytes: made.output.bytes,
        template_id: "tbm",
        template_version: CARD_MANIFEST + JSON.stringify(shownRisks),
        engine_version: made.meta.engine ? `${made.meta.engine.name}@${made.meta.engine.version}+${made.meta.engine.commit.slice(0, 12)}${made.meta.engine.dirty ? "-dirty" : ""}` : null,
        issued_by: userId
      });
      const download = await signExport(artifact.storage_path, cycle.cycle_label, `TBM카드_${workDate}`, "pptx");
      return {
        artifact: { id: artifact.id, sha256: artifact.sha256, edition, sizeBytes: artifact.size_bytes, issued_at: artifact.issued_at },
        download,
        workDate,
        shownRisks,
        shownAssessmentIds: shownRisks.map(risk => risk.id),
        slides: made.data.slides,
        picks: made.data.picks,
        overflowEstimates: made.data.overflowEstimates,
        warnings: made.warnings
      };
    },

    /**
     * 위험성평가 교육 교안 PPT(전파 덱) — 원장 행 → TBM 과 같은 위험요인 묶음을 한 줄로 펴서 작업자 pptx.education.
     * 근거 = 규칙 별표 5 제1호 가목(정기)·다목(채용 시·작업내용 변경 시) 「위험성 평가에 관한 사항」(261127 원문 확인).
     * 사고 사례·확인 문제는 원장에 칸이 없어 싣지 않는다(엔진이 사례 장을 빼고 문제는 빈 줄). 산출물 kind other, template education.
     */
    async exportEducation(userId: string, scope: Scope, input: { cycleId: string; educationDate: unknown; course: unknown; siteName?: string }) {
      await guard(userId, scope);
      const educationDate = String(input.educationDate ?? "").trim();
      if (!ISO_DATE.test(educationDate)) throw new LedgerServiceError(400, "BAD_INPUT", "교육일은 YYYY-MM-DD");
      const course = String(input.course ?? "") as keyof typeof COURSE_LABEL;
      if (!Object.hasOwn(COURSE_LABEL, course)) throw new LedgerServiceError(400, "BAD_INPUT", "교육 종류는 regular·hire·change");
      const cycle = await cycleIn(scope, input.cycleId);
      const prev = cycle.previous_cycle_id ? await cycleIn(scope, cycle.previous_cycle_id) : null;
      const [rows, scales, prevRows, prevScales] = await Promise.all([
        store.listAssessments(scope, cycle.id),
        store.listScales(scope, cycle.id),
        prev ? store.listAssessments(scope, prev.id) : Promise.resolve([] as AssessmentRow[]),
        prev ? store.listScales(scope, prev.id) : Promise.resolve([] as ScaleRow[])
      ]);
      const toV0 = (list: AssessmentRow[], scaleRows: ScaleRow[]) => {
        const keyOf = new Map(scaleRows.map((s) => [s.id, s.scale_key]));
        return list.map((r) => ledgerRowToV0Row(r, fieldsOf(r), r.scale_id ? (keyOf.get(r.scale_id) ?? null) : null));
      };
      const site = (input.siteName ?? "").trim().slice(0, 60) || "사업장";
      const head = meetingHead(cycle, "pre", site);
      const grouped = buildTbmSnapshot({ site, workDate: educationDate, basisDate: head.basisDate, cycle: cycle.cycle_label, revision: head.revision, rows: toV0(rows, scales), prevRows: toV0(prevRows, prevScales), measureFit: EDUCATION_MEASURE_FIT });
      const hazards = grouped.tasks.flatMap((t) => t.hazards);
      if (!hazards.length) throw new LedgerServiceError(422, "NO_ROWS", "위험요인이 적힌 평가 행이 없는 회차는 교안을 만들지 않는다");
      const snapshot = { site, basisDate: head.basisDate, educationDate, course, cycle: cycle.cycle_label, hazards };

      const artifactId = deps.newId();
      const outPath = artifactPath(scope, cycle.id, artifactId, "pptx");
      const outputUrl = await files.signUpload(outPath);
      const made = await runJob<{ slides: unknown[]; summary: unknown; shown: string[]; omitted: string[]; overflowEstimates: unknown[] }>({ op: "pptx.education", outputUrl: outputUrl.url, args: { snapshot, theme: "water" } });
      if (!made.output) throw new LedgerServiceError(502, "WORKER_NO_OUTPUT", "작업자가 결과 파일을 올리지 않았다");

      const edition = `${cycle.cycle_label} r${cycle.revision_no} 교안(${COURSE_LABEL[course]}) ${educationDate}`;
      const artifact = await recordArtifact(scope, {
        id: artifactId,
        cycle_id: cycle.id,
        kind: "other",
        edition,
        sha256: made.output.sha256,
        storage_path: outPath,
        size_bytes: made.output.bytes,
        template_id: "education",
        template_version: null,
        engine_version: made.meta.engine ? `${made.meta.engine.name}@${made.meta.engine.version}+${made.meta.engine.commit.slice(0, 12)}${made.meta.engine.dirty ? "-dirty" : ""}` : null,
        issued_by: userId
      });
      const download = await signExport(artifact.storage_path, cycle.cycle_label, educationFileLabel(course, educationDate), "pptx");
      return {
        artifact: { id: artifact.id, sha256: artifact.sha256, edition, sizeBytes: artifact.size_bytes, issued_at: artifact.issued_at },
        download,
        slides: made.data.slides,
        summary: made.data.summary,
        shown: made.data.shown,
        omitted: made.data.omitted,
        overflowEstimates: made.data.overflowEstimates,
        warnings: made.warnings
      };
    }
  };
}

export type LedgerService = ReturnType<typeof createLedgerService>;

export function toErrorResponse(error: unknown): { status: number; body: { ok: false; code: string; message: string } & Record<string, unknown> } | null {
  const mapped = storeErrorToService(error);
  if (mapped instanceof LedgerScopeError) return { status: mapped.status, body: { ok: false, code: mapped.code, message: mapped.message } };
  if (mapped instanceof LedgerServiceError) return { status: mapped.status, body: { ...(mapped.details ?? {}), ok: false, code: mapped.code, message: mapped.message } };
  return null;
}
