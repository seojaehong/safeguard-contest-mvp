// 회의 스냅숏 — k-labor make_meeting_pptx_bytes 에 넘길 MeetingSnapshot 만 만든다(사양 §4). 덱은 여기서 만들지 않는다.
// 비교는 compareRevisions 결과를 따른다. 엔진 P8 은 「같은 id · prior.scaleId === snapshot.scaleId · 양쪽 숫자」일 때
// 스스로 곱의 증감을 내므로, 그 조건이 compareRevisions 가 수치 비교한 항목에서만 참이 되게 짠다.
import type { ActionRow, DecisionRow, ParticipationRow } from "@/lib/risk-v0/ledger-store";
import { compareRevisions } from "@/lib/risk-v0/compare";
import type {
  HazardItem,
  MeetingAction,
  MeetingAnchor,
  MeetingDecision,
  MeetingDeferred,
  MeetingSnapshot,
  MeetingStatus,
  PriorItem
} from "@/lib/risk-v0/office-contract";
import { anchorText, rowKey, type RiskV0Acceptable, type RiskV0Row } from "@/lib/risk-v0/row";
import { getScale, gradeOf } from "@/lib/risk-v0/scale-registry";

/** 한 revision 에 척도가 둘 이상일 때의 표식. 등록부 6개에 없는 값이라 엔진이 어떤 prior 와도 수치 비교하지 않는다. */
export const MIXED_SCALE_ID = "mixed";
const MIXED_SCALE_NAME = "혼합";
const NO_SCALE_ID = "none";
const NO_SCALE_NAME = "척도 없음";

export type MeetingSnapshotInput = {
  kind: "pre" | "final";
  site: string;
  cycle: string;
  basisDate: string;
  meetingDate?: string;
  revision?: string;
  author?: string;
  status: MeetingStatus;
  /** 이번 회차 행 */
  rows: readonly RiskV0Row[];
  /** 표시 번호(displayId = 기본 엑셀 「번호」)를 붙일지 — 기본 서식 회차만. 올린 서식 되쓰기 회차는 원본 번호 체계라 붙이지 않는다 */
  numbered?: { current: boolean; prior: boolean };
  /** 전 회차 행(없으면 전부 신규) */
  prevRows?: readonly RiskV0Row[];
  finalFacts?: {
    decisions: readonly DecisionRow[];
    actions: readonly ActionRow[];
    participation: readonly ParticipationRow[];
    byAssessment: ReadonlyMap<string, RiskV0Row>;
  };
};

const ACCEPTABLE_DECISION: Readonly<Record<Exclude<RiskV0Acceptable, "unknown">, string>> = {
  acceptable: "허용 가능",
  unacceptable: "허용 불가",
  conditional: "조건부 허용"
};

// anchorText 는 row.ts 로 옮겼다. 기존 import 경로를 깨지 않게 다시 내보낸다.
export { anchorText };

/** 덱 id = rowKey(위험요인 id, 없으면 앵커 키). 같은 회차 안에서 겹치면 엔진이 덱 전체를 거부하므로 먼저 막는다. */
function assertUniqueIds(rows: readonly RiskV0Row[], label: string): void {
  const seen = new Set<string>();
  for (const row of rows) {
    const key = rowKey(row);
    if (seen.has(key)) throw new Error(`${label} 행 id 중복: ${key}`);
    seen.add(key);
  }
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 숫자 척도이고 원값이 숫자일 때만 frequency·severity 를 싣는다. 문자열은 파싱하지 않는다. */
function scoreFields(row: RiskV0Row): { frequency?: number; severity?: number; grade?: string } {
  const out: { frequency?: number; severity?: number; grade?: string } = {};
  if (getScale(row.scaleId)?.numeric && isNumber(row.raw.likelihood) && isNumber(row.raw.severity)) {
    out.frequency = row.raw.likelihood;
    out.severity = row.raw.severity;
  }
  const { grade } = gradeOf(row.scaleId, row.raw);
  if (grade !== null) out.grade = grade;
  return out;
}

function anchorsOf(row: RiskV0Row): { anchors?: string[] } {
  return row.sourceAnchor ? { anchors: [anchorText(row.sourceAnchor)] } : {};
}

function measuresOf(row: RiskV0Row): HazardItem["measures"] | undefined {
  const text = row.controlMeasure.trim();
  if (!text) return undefined;
  switch (row.controlStage) {
    case "elimination":
    case "engineering":
      return { technical: text };
    case "administrative":
    case "ppe":
      return { management: text };
    default:
      return undefined;
  }
}

function toHazard(row: RiskV0Row, kind: string, pre: boolean): HazardItem {
  const item: HazardItem = {
    id: rowKey(row),
    situation: row.hazard,
    cause: row.cause,
    consequence: row.accidentType,
    kind,
    ...scoreFields(row),
    ...anchorsOf(row)
  };
  if (row.hazardCategory.trim()) item.tags = [row.hazardCategory];
  const measures = measuresOf(row);
  if (measures) item.measures = measures;
  if (pre) {
    if (!measures && row.controlMeasure.trim()) item.measures = { unclassified: row.controlMeasure.trim() };
    if (row.owner.trim()) item.owner = row.owner.trim();
    if (row.due.trim()) item.due = row.due.trim();
  }
  if (row.identificationMethod.trim()) item.sourceType = row.identificationMethod;
  return item;
}

function optional<K extends string>(key: K, value: string): Partial<Record<K, string>> {
  return value.trim() ? ({ [key]: value } as Record<K, string>) : {};
}

function toPrior(row: RiskV0Row): PriorItem {
  return {
    id: rowKey(row),
    hazard: row.hazard,
    ...scoreFields(row),
    ...optional("measure", row.controlMeasure),
    ...optional("owner", row.owner),
    ...optional("due", row.due),
    status: row.completedDate.trim() ? "완료" : "미완료",
    ...optional("verifier", row.verificationChecker),
    scaleId: row.scaleId,
    ...optional("legal", row.legalRequirement),
    ...anchorsOf(row)
  };
}

function collectAnchors(rows: readonly RiskV0Row[]): MeetingAnchor[] {
  const out: MeetingAnchor[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.sourceAnchor) continue;
    const id = anchorText(row.sourceAnchor);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, source: row.sourceAnchor.fileSha256, location: `${row.sourceAnchor.sheet}!${row.sourceAnchor.cell ?? `R${row.sourceAnchor.row}`}` });
  }
  return out;
}

function scaleOf(rows: readonly RiskV0Row[]): { scaleId: string; scaleName: string } {
  const ids = [...new Set(rows.map((row) => row.scaleId))];
  if (ids.length === 0) return { scaleId: NO_SCALE_ID, scaleName: NO_SCALE_NAME };
  if (ids.length > 1) return { scaleId: MIXED_SCALE_ID, scaleName: MIXED_SCALE_NAME };
  return { scaleId: ids[0], scaleName: getScale(ids[0])?.method ?? ids[0] };
}

/** 확정본 — 허용 여부(사람이 정한 값)로 결정·조치·보류를 나눈다. 대책이 빈 허용 불가 행은 조치가 아니라 보류. */
function finalLists(rows: readonly RiskV0Row[]) {
  const decisions: MeetingDecision[] = [];
  const actions: MeetingAction[] = [];
  const deferred: MeetingDeferred[] = [];
  for (const row of rows) {
    if (row.acceptable === "unknown") {
      deferred.push({ id: rowKey(row), hazard: row.hazard, reason: "허용 여부 미정", ...anchorsOf(row) });
      continue;
    }
    decisions.push({ id: rowKey(row), targetIds: [rowKey(row)], decision: ACCEPTABLE_DECISION[row.acceptable], ...anchorsOf(row) });
    if (row.acceptable !== "unacceptable") continue;
    if (!row.controlMeasure.trim()) {
      deferred.push({ id: rowKey(row), hazard: row.hazard, reason: "감소대책 미정", ...anchorsOf(row) });
      continue;
    }
    actions.push({
      id: rowKey(row),
      targetId: rowKey(row),
      hazard: row.hazard,
      measure: row.controlMeasure,
      ...optional("owner", row.owner),
      ...optional("due", row.due),
      ...optional("verifier", row.verificationChecker),
      ...anchorsOf(row)
    });
  }
  return { decisions, actions, deferred };
}

const decisionLabels: Record<DecisionRow["status"], string> = {
  adopted: "채택", modified: "수정 채택", deferred: "다음 회의로 미룸", rejected: "기각"
};

const seoulDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
});

// PostgreSQL timestamptz and date-only records. Date.parse alone normalizes February 30 and accepts "0".
function attendanceDay(value: string): string | null {
  const date = /^(\d{4}-\d{2}-\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?))?$/u.exec(value);
  if (!date) return null;
  const midnight = Date.parse(date[1]);
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== date[1]) return null;
  if (value === date[1]) return value;
  const timestamp = value.replace(" ", "T").replace(/([+-]\d{2})$/u, "$1:00");
  const time = Date.parse(timestamp);
  return Number.isFinite(time) ? seoulDay.format(time) : null;
}

function finalAttendance(records: readonly ParticipationRow[]) {
  let latest = "";
  let count = 0;
  let hasRecords = false;
  let anyRepresentative = false;
  let allAbsent = true;
  const roles = new Set<string>();
  for (const record of records) {
    if (record.meeting_kind !== "final") continue;
    const day = attendanceDay(record.held_at);
    if (!day) continue;
    if (day > latest) latest = day;
    hasRecords = true;
    count += record.participant_count;
    for (const role of record.participant_roles.split(/[,，·;\n]/u)) {
      if (role.trim()) roles.add(role.trim());
    }
    anyRepresentative ||= record.worker_rep_participated === true;
    allAbsent &&= record.worker_rep_participated === false;
  }
  return {
    latest,
    attendees: {
      actual: hasRecords ? [{ role: [...roles].sort().join(", ") || "역할 미기재", participantCount: count }] : [],
      workerRepresentativeParticipated: anyRepresentative ? true : hasRecords && allAbsent ? false : null
    }
  };
}

// Each list has its own ID namespace. Reserve row keys so supplemental facts cannot steal an anchor.
function supplementalIds(rowKeys: readonly string[]) {
  const taken = new Set(rowKeys);
  let fallback = 0;
  return (uuid: string) => {
    let id = uuid.slice(0, 8);
    while (taken.has(id)) id = (++fallback).toString(16).padStart(8, "0");
    taken.add(id);
    return id;
  };
}

function actionKey(action: Omit<MeetingAction, "id">): string {
  return JSON.stringify([action.targetId, action.measure.trim(), action.owner?.trim() || "", action.due?.trim() || ""]);
}

function finalMeetingFacts(rows: readonly RiskV0Row[], facts: MeetingSnapshotInput["finalFacts"]) {
  const lists = finalLists(rows);
  const { latest, attendees } = finalAttendance(facts?.participation ?? []);
  let meetingDay = latest;
  if (facts) {
    const keys = rows.map(rowKey);
    const decisionId = supplementalIds(keys);
    const actionId = supplementalIds(keys);
    const baseDecisions = new Map(lists.decisions.map(d => [d.id, d]));
    const written = new Set<string>();
    const deferred = new Map(lists.deferred.map(d => [d.id, d]));
    for (const saved of facts.decisions) {
      if (saved.meeting_kind !== "final") continue;
      if (saved.meeting_on && saved.meeting_on > meetingDay) meetingDay = saved.meeting_on;
      const row = saved.assessment_id ? facts.byAssessment.get(saved.assessment_id) : undefined;
      const key = row && rowKey(row);
      const id = key && !written.has(key) ? key : decisionId(saved.id);
      written.add(id);
      const decision = [decisionLabels[saved.status], saved.decision.trim()].filter(Boolean).join(" · ");
      const item = { id, decision, reason: saved.basis, ...(row && key ? { targetIds: [key], ...anchorsOf(row) } : {}) };
      const base = baseDecisions.get(id);
      if (base) Object.assign(base, item);
      else lists.decisions.push(item);
      if (saved.status === "deferred") {
        const reason = saved.basis.trim() || decision;
        const existing = key ? deferred.get(key) : undefined;
        if (existing) existing.reason += ` · ${reason}`;
        else {
          const entry = { id: key ?? id, hazard: row?.hazard ?? "회차 전체", reason, ...(row && anchorsOf(row)) };
          lists.deferred.push(entry);
          deferred.set(entry.id, entry);
        }
      }
    }
    const baseActions = new Set(lists.actions.map(actionKey));
    const usedActionRows = new Set(lists.actions.map(a => a.id));
    for (const saved of facts.actions) {
      const row = facts.byAssessment.get(saved.assessment_id);
      const key = row && rowKey(row);
      const item: Omit<MeetingAction, "id"> = {
        measure: saved.measure, hazard: row?.hazard ?? "회차 전체",
        ...optional("owner", saved.owner), ...optional("due", saved.due_on ?? ""),
        ...optional("verifier", saved.effect_checked_by ?? ""),
        ...(row && key ? { targetId: key, ...anchorsOf(row) } : {})
      };
      if (baseActions.has(actionKey(item))) continue;
      const id = key && !usedActionRows.has(key) ? key : actionId(saved.id);
      usedActionRows.add(id);
      lists.actions.push({ id, ...item });
    }
  }
  return { ...lists, attendees, actualMeetingDate: meetingDay || "미기재" };
}

/** 회의 전/후 덱 스냅숏을 만든다. 입력은 읽기만 한다. */
export function buildMeetingSnapshot(input: MeetingSnapshotInput): MeetingSnapshot {
  if (input.kind === "final" && input.status.label !== "확정") {
    throw new Error("확정본(kind final)은 status 가 확정이어야 한다");
  }
  const prevRows = input.prevRows ?? [];
  assertUniqueIds(input.rows, "이번 회차");
  assertUniqueIds(prevRows, "전 회차");

  const kindById = new Map(compareRevisions(prevRows, input.rows).map((item) => [item.key, item.kind]));

  const snapshot: MeetingSnapshot = {
    kind: input.kind,
    site: input.site,
    cycle: input.cycle,
    basisDate: input.basisDate,
    status: input.status.label === "확정" ? { label: "확정", version: input.status.version } : { label: "초안" },
    ...scaleOf(input.rows),
    // 표시 번호 = 기본 엑셀 「번호」(같은 listAssessments 순서의 index + 1). 전 회차는 그 회차 엑셀 번호
    prior: prevRows.map((row, index) => (input.numbered?.prior ? { ...toPrior(row), displayId: String(index + 1) } : toPrior(row))),
    hazards: input.rows.map((row, index) => {
      const hazard = toHazard(row, kindById.get(rowKey(row)) ?? "new", input.kind === "pre");
      if (input.numbered?.current) hazard.displayId = String(index + 1);
      return hazard;
    }),
    photos: [],
    opinions: [],
    questions: [],
    anchors: collectAnchors([...prevRows, ...input.rows])
  };
  if (input.meetingDate !== undefined) snapshot.meetingDate = input.meetingDate;
  if (input.revision !== undefined) snapshot.revision = input.revision;
  if (input.author !== undefined) snapshot.author = input.author;
  if (input.kind === "final") Object.assign(snapshot, finalMeetingFacts(input.rows, input.finalFacts));
  return snapshot;
}
