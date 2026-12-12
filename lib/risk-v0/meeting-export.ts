// 원장 평가 행(ra_assessments) → 회의 스냅숏 입력 행(RiskV0Row). 덱은 엔진(pptx.meeting)이 만든다.
// 원값은 원장에 저장된 그대로 넘긴다 — 「높음 (6)」 같은 문자는 숫자로 바꾸지 않는다(스냅숏이 숫자일 때만 점수를 싣는다).
import type { ActionRow, AssessmentRow, CycleRow, DecisionRow, ParticipationRow } from "@/lib/risk-v0/ledger-store";
import type { MeetingAttendee } from "@/lib/risk-v0/office-contract";
import type { MeetingSnapshotInput } from "@/lib/risk-v0/meeting-snapshot";
import { rowKey, type RiskV0Row } from "@/lib/risk-v0/row";
import { tbmTaskLabel } from "@/lib/risk-v0/tbm-snapshot";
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
    raw: { likelihood: scale.likelihood, severity: scale.severity, riskLevel: scale.riskLevel },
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

const seoulDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
});
const decisionStatus = { adopted: "채택", modified: "수정", deferred: "보류", rejected: "미채택" } as const;

function actualAttendees(day: string | null, participation: ParticipationRow[]): MeetingAttendee[] {
  if (!day) return [];
  // A date alone cannot distinguish surveys or interviews from final meeting attendance.
  const records = participation.filter(p => p.method === "other"
    && /^(?:위험성평가\s*)?확정\s*회의$/u.test(p.method_detail.trim())
    && seoulDay.format(new Date(p.held_at)) === day);
  // The form also accepts date-only entries: even identical timestamps do not link two records.
  if (records.length !== 1) return [];
  const [p] = records;
  return [{
    role: p.participant_roles || "역할 미기재",
    name: `${p.participant_count}명${p.worker_rep_participated === null ? " · 대표 참여 미확인" : ""}`,
    ...(p.worker_rep_participated === null ? {} : { workerRepresentative: p.worker_rep_participated })
  }];
}

/** listDecisions returns the recording order. An undated final decision must not borrow an older date. */
export function finalMeetingFacts(
  decisions: DecisionRow[], actions: ActionRow[], participation: ParticipationRow[],
  byAssessment: ReadonlyMap<string, RiskV0Row>
): NonNullable<MeetingSnapshotInput["finalFacts"]> {
  const final = decisions.filter(d => d.meeting_kind === "final");
  const day = final.at(-1)?.meeting_on ?? null;
  const meeting = final.filter(d => d.meeting_on === day);
  const targetOf = (d: DecisionRow) => d.assessment_id ? byAssessment.get(d.assessment_id) : undefined;
  return {
    actualMeetingDate: day ?? "미기재",
    attendees: { actual: actualAttendees(day, participation) },
    decisions: meeting.map(d => {
      const target = targetOf(d);
      return {
        id: d.id,
        ...(target ? { targetIds: [rowKey(target)] } : {}),
        decision: d.decision || decisionStatus[d.status],
        reason: d.basis
      };
    }),
    actions: actions.map(a => {
      const target = byAssessment.get(a.assessment_id);
      if (!target) throw new Error(`조치 대상 평가 행을 찾을 수 없습니다 (${a.id})`);
      return {
        id: a.id, targetId: rowKey(target), hazard: target.hazard, measure: a.measure,
        ...(a.owner ? { owner: a.owner } : {}),
        ...(a.due_on ? { due: a.due_on } : {}),
        ...(a.effect_checked_by ? { verifier: a.effect_checked_by } : {})
      };
    }),
    deferred: meeting.filter(d => d.status === "deferred").map(d => ({
      id: d.id, hazard: targetOf(d)?.hazard, reason: d.basis
    }))
  };
}
