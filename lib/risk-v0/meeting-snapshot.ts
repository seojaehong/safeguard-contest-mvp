// 회의 스냅숏 — k-labor make_meeting_pptx_bytes 에 넘길 MeetingSnapshot 만 만든다(사양 §4). 덱은 여기서 만들지 않는다.
// 비교는 compareRevisions 결과를 따른다. 엔진 P8 은 「같은 id · prior.scaleId === snapshot.scaleId · 양쪽 숫자」일 때
// 스스로 곱의 증감을 내므로, 그 조건이 compareRevisions 가 수치 비교한 항목에서만 참이 되게 짠다.
import { compareRevisions } from "@/lib/risk-v0/compare";
import type {
  HazardItem,
  MeetingAnchor,
  MeetingSnapshot,
  MeetingStatus,
  PriorItem
} from "@/lib/risk-v0/office-contract";
import { anchorText, rowKey, type RiskV0Row } from "@/lib/risk-v0/row";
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
  finalFacts?: Pick<MeetingSnapshot, "actualMeetingDate" | "attendees" | "decisions" | "actions" | "deferred">;
  revision?: string;
  author?: string;
  status: MeetingStatus;
  /** 이번 회차 행 */
  rows: readonly RiskV0Row[];
  /** 표시 번호(displayId = 기본 엑셀 「번호」)를 붙일지 — 기본 서식 회차만. 올린 서식 되쓰기 회차는 원본 번호 체계라 붙이지 않는다 */
  numbered?: { current: boolean; prior: boolean };
  /** 전 회차 행(없으면 전부 신규) */
  prevRows?: readonly RiskV0Row[];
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

function toHazard(row: RiskV0Row, kind: string): HazardItem {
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

// The review list includes unchanged rows and does not assign a stage to unclassified controls.
function reviewQuestions(rows: readonly RiskV0Row[]): MeetingSnapshot["questions"] {
  return rows.flatMap(row => {
    const facts = [
      row.controlMeasure && `대책 ${row.controlMeasure}`,
      row.owner && `담당 ${row.owner}`,
      row.due && `기한 ${row.due}`
    ].filter(Boolean);
    const id = rowKey(row);
    return facts.length ? [{ id, question: `${facts.join(" · ")} — 이대로 진행할까요?`, targetIds: [id], ...anchorsOf(row) }] : [];
  });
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
    hazards: input.rows.map((row, index) => (input.numbered?.current ? { ...toHazard(row, kindById.get(rowKey(row)) ?? "new"), displayId: String(index + 1) } : toHazard(row, kindById.get(rowKey(row)) ?? "new"))),
    photos: [],
    opinions: [],
    questions: input.kind === "pre" ? reviewQuestions(input.rows) : [],
    anchors: collectAnchors([...prevRows, ...input.rows])
  };
  if (input.meetingDate !== undefined) snapshot.meetingDate = input.meetingDate;
  if (input.revision !== undefined) snapshot.revision = input.revision;
  if (input.author !== undefined) snapshot.author = input.author;
  if (input.kind === "final") Object.assign(snapshot, { actualMeetingDate: "미기재", decisions: [], actions: [], deferred: [] }, input.finalFacts);
  return snapshot;
}
