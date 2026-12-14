// 원장 평가 행(ra_assessments) → 회의 스냅숏 입력 행(RiskV0Row). 덱은 엔진(pptx.meeting)이 만든다.
// 원값은 원장에 저장된 그대로 넘긴다 — 「높음 (6)」 같은 문자는 숫자로 바꾸지 않는다(스냅숏이 숫자일 때만 점수를 싣는다).
import { BUILTIN_SPECS, computeLevel } from "@/lib/risk-v0/scale-spec";
import { implementationState, implementationStatus } from "@/lib/risk-v0/quality";
import { ACTION_STATUS_LABELS } from "@/lib/risk-v0/action-status";
import type { ActionRow, AssessmentRow, CycleRow } from "@/lib/risk-v0/ledger-store";
import type { MeetingSnapshotInput } from "@/lib/risk-v0/meeting-snapshot";
import type { RiskV0Row } from "@/lib/risk-v0/row";
export function tbmTaskLabel(...parts: string[]): string {
  return parts.map(part => part?.trim()).filter(Boolean).join(" · ");
}
import type { ScaleId } from "@/lib/risk-v0/scale-registry";
import type { LedgerField } from "@/lib/risk-v0/sheet-binding";

type ScaleRaw = Partial<Record<"likelihood" | "severity" | "riskLevel" | "residualLikelihood" | "residualSeverity" | "residualRiskLevel", unknown>>;

/** uuid → 앞 8자리(하이픈 앞). uuid 가 아니면 그대로 */
export function shortId(id: string): string {
  return /^[0-9a-f]{8}-/iu.test(id) ? id.slice(0, 8) : id;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 원장 행 → RiskV0Row. fields = fieldsOf(row)(전용 칸 + raw_values.extra), scaleKey = 그 행 척도의 scale_key */
export function ledgerRowToV0Row(row: AssessmentRow, fields: Partial<Record<LedgerField, string>>, scaleKey: string | null): RiskV0Row {
  const raw = isRecord(row.raw_values) ? row.raw_values : {};
  const scale: ScaleRaw = isRecord(raw.scale) ? (raw.scale as ScaleRaw) : {};
  const f = (k: LedgerField) => fields[k] ?? "";
  const ops = scaleKey === "direct_v1" && isRecord(raw.ops) ? raw.ops.needsImprovement : null;
  const out: RiskV0Row = {
    location: f("location"),
    process: f("process"),
    task: tbmTaskLabel(f("task"), f("taskDetail")),
    equipment: f("equipment"),
    hazardCategory: f("hazardCategory"),
    cause: f("cause"),
    accidentType: f("accidentType"),
    hazard: f("hazard"),
    identificationMethod: f("identificationMethod"),
    workerReported: null,
    currentControls: f("currentControls"),
    method: row.method,
    // 원장 척도 키(내장 척도면 등록부 id 와 같다). 척도가 없으면 「none」 — 스냅숏이 「척도 없음」으로 적는다
    scaleId: (scaleKey ?? "none") as ScaleId,
    acceptable: row.acceptable,
    raw: scaleKey === "direct_v1"
      ? { riskLevel: ops === "yes" ? "추가 개선 필요" : ops === "no" ? "추가 개선 불필요" : undefined }
      : { likelihood: scale.likelihood, severity: scale.severity, riskLevel: scale.riskLevel },
    controlMeasure: f("controlMeasure"),
    controlStage: null,
    legalRequirement: f("legalRequirement"),
    interimMeasure: f("interimMeasure"),
    owner: f("owner"),
    due: f("due"),
    completedDate: f("completedDate"),
    verificationChecker: f("verificationChecker"),
    verificationDate: f("verificationDate"),
    workerRepConfirmed: null
  };
  // 덱에 찍히는 표시 번호 — uuid 앞 8자리(회차가 바뀌어도 같은 위험요인이면 같다). 짝짓기는 같은 규칙으로 줄인 값끼리 한다
  if (row.hazard_id) out.hazardId = shortId(row.hazard_id);
  // 초안 행은 위험요인 id 가 없다 — 원본 앵커로 가린다. 사람이 더한 행(앵커 없음)은 원장 행 id 를 줄여 쓴다
  if (row.anchor_sha256 && row.anchor_sheet && row.anchor_row !== null) {
    out.sourceAnchor = { fileSha256: row.anchor_sha256, sheet: row.anchor_sheet, row: row.anchor_row, ...(row.anchor_cell ? { cell: row.anchor_cell } : {}) };
  } else if (!row.hazard_id) {
    out.hazardId = `추가-${shortId(row.id)}`;
  }
  if (scale.residualLikelihood !== undefined || scale.residualSeverity !== undefined || scale.residualRiskLevel !== undefined) {
    out.residualRaw = { likelihood: scale.residualLikelihood, severity: scale.residualSeverity, riskLevel: scale.residualRiskLevel };
  }
  return out;
}

// MOEL guide pp. 60–61: join by the full assessment ID, never a short display ID.
export function withActionResults(rows: RiskV0Row[], source: AssessmentRow[], actions: ActionRow[],
  from?: string | null, today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" })): RiskV0Row[] {
  const results = new Map<string, NonNullable<RiskV0Row["execution"]>["actions"]>();
  for (const { assessment_id, measure, control_stage, owner, due_on, status, effect_checked_on, effect_checked_by } of actions) {
    const group = results.get(assessment_id) ?? [];
    group.push({ measure, control_stage, owner, due_on, status, effect_checked_on, effect_checked_by });
    results.set(assessment_id, group);
  }
  return rows.map((row, i) => ({ ...row, execution: { actions: results.get(source[i].id) ?? [], from, today } }));
}

export function implementationResults(row: RiskV0Row): string[] {
  const actions = row.execution?.actions ?? [];
  const today = row.execution?.today ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  const state = implementationState(row, actions, row.execution?.from, today);
  const residual = String(row.residualRaw?.riskLevel ?? "").trim();
  return [
    ...actions.filter(a => implementationStatus(a.status)).map(a =>
      [a.measure, ACTION_STATUS_LABELS[a.status], a.effect_checked_on].filter(Boolean).join(" · ")),
    state.completed && "현장 조치 완료일 " + state.completed,
    state.verified && state.implemented && "확인일 " + state.verified,
    state.implemented && residual && "개선 후 " + residual
  ].filter((value): value is string => Boolean(value));
}

export function actionFields(row: RiskV0Row) {
  const actions = row.execution?.actions ?? [];
  const join = (...values: (string | null)[]) => [...new Set(values.filter(Boolean))].join("\n");
  return {
    controlMeasure: join(row.controlMeasure, ...actions.map(a => a.measure)),
    owner: join(row.owner, ...actions.map(a => a.owner)),
    due: join(row.due, ...actions.map(a => a.due_on)),
    verificationChecker: join(row.verificationChecker, ...actions.map(a => a.effect_checked_by)),
    verificationDate: join(row.verificationDate, ...actions.map(a => a.effect_checked_on)),
    plans: actions.filter(a => !implementationStatus(a.status)).map(a => a.measure + " · " + ACTION_STATUS_LABELS[a.status])
  };
}

// MOEL guide pp. 58–60: plans, execution and verification have separate labels.
export function sharedMeasures(row: RiskV0Row): string[] {
  const spec = BUILTIN_SPECS[row.scaleId];
  const level = String(row.raw.riskLevel ?? row.raw.level ?? row.raw.result ?? "").trim()
    || (spec ? String(computeLevel(spec, row.raw.likelihood, row.raw.severity) ?? "") : "");
  const decision = row.acceptable === "acceptable" ? "허용 가능" : row.acceptable === "unacceptable" ? "허용 불가" : "";
  const results = implementationResults(row);
  const fields = actionFields(row);
  return [
    level ? "위험성 " + level : row.scaleId === "direct_v1" ? decision : "",
    row.controlMeasure.trim() || (row.currentControls.trim() && "현재 조치 " + row.currentControls.trim()),
    ...fields.plans,
    row.interimMeasure.trim() && "잠정조치 " + row.interimMeasure.trim(),
    results.length > 0 ? "이행 결과 " + results.join(" · ") : ""
  ].filter(Boolean);
}

/** 회차 → 스냅숏 머리(기준일·상태). 확정본은 확정 회차에서만 — 판 번호 = revision_no */
export function meetingHead(cycle: CycleRow, kind: "pre" | "final", site: string): Omit<MeetingSnapshotInput, "rows" | "prevRows"> {
  const basisDate = cycle.conducted_to ?? cycle.measures_completed_on ?? cycle.created_at.slice(0, 10);
  return {
    kind,
    site,
    cycle: cycle.cycle_label,
    basisDate,
    revision: `r${cycle.revision_no}`,
    status: cycle.status === "confirmed" ? { label: "확정", version: cycle.revision_no } : { label: "초안" }
  };
}
