// k-labor 원격 오피스 도구 계약 — 타입만 옮겨 적는다(구현 복사 금지, 사양 §4).
// 원본: labor-law-guide 커밋 e32d4cc
//   src/lib/office/xlsx/extract.ts (XlsxRaw~ExtractXlsxResult)
//   src/lib/office/pptx/meeting.ts (MeetingStatus~MeetingSnapshot)

// ── extract_xlsx_rows_bytes 결과 ──────────────────────────────

export type XlsxRaw = string | number | boolean | null;

export interface ExtractedXlsxCell {
  /** 엔진이 준 칸 주소 그대로 */
  cell: string;
  raw: XlsxRaw;
  cachedValue?: XlsxRaw;
  formula?: string;
  mergedFrom?: string;
}

export interface ExtractedXlsxRow {
  rowNumber: number;
  cells: Record<string, ExtractedXlsxCell>;
}

export interface ExtractXlsxRowsResult {
  ok: boolean;
  needsReview?: boolean;
  reason?: string;
  sheet?: string;
  headers: string[];
  rows: ExtractedXlsxRow[];
  warnings: string[];
}

// ── make_meeting_pptx_bytes 입력(meeting-v0) ──────────────────

export type MeetingStatus = { label: "초안" } | { label: "확정"; version: number };

export interface MeetingAnchor {
  id: string;
  source?: string;
  location?: string;
}

export interface PriorItem {
  id: string;
  hazard: string;
  frequency?: number;
  severity?: number;
  grade?: string;
  measure?: string;
  owner?: string;
  due?: string;
  /** 완료 · 미완료 · 기한초과 · 재조치 */
  status: string;
  result?: string;
  verifier?: string;
  scaleId?: string;
  legal?: string;
  effect?: string;
  residual?: string;
  anchors?: string[];
}

export interface HazardItem {
  id: string;
  situation: string;
  cause: string;
  consequence: string;
  tags?: string[];
  measures?: { technical?: string; education?: string; management?: string };
  frequency?: number;
  severity?: number;
  grade?: string;
  /** new · changed · unchanged */
  kind?: string;
  sourceType?: string;
  anchors?: string[];
}

export interface MeetingPhoto {
  itemId: string;
  side: "before" | "after";
  /** base64(데이터 URL 머리 없이) */
  data: string;
  mime?: string;
}

export interface MeetingOpinion {
  id: string;
  from: string;
  text: string;
  relatedIds?: string[];
  anchors?: string[];
}

export interface MeetingQuestion {
  id: string;
  question: string;
  targetIds?: string[];
  options?: string[];
  anchors?: string[];
}

export interface MeetingAttendee {
  role: string;
  name?: string;
  /** 근로자대표 여부. 없으면 role 에 「근로자대표」 가 있는지로 본다 */
  workerRepresentative?: boolean;
}

export interface MeetingDecision {
  id: string;
  questionId?: string;
  targetIds?: string[];
  decision: string;
  reason?: string;
  anchors?: string[];
}

export interface MeetingAction {
  id: string;
  /** 대상 위험요인 ID(다음 회차 이월 ID). 없으면 id */
  targetId?: string;
  hazard?: string;
  measure: string;
  owner?: string;
  due?: string;
  verifier?: string;
  anchors?: string[];
}

export interface MeetingDeferred {
  id: string;
  hazard?: string;
  reason: string;
  reevaluateBy?: string;
  anchors?: string[];
}

export interface MeetingBestPractice {
  id: string;
  title: string;
  text: string;
  anchors?: string[];
}

export interface MeetingSnapshot {
  kind?: "pre" | "final";
  site: string;
  cycle: string;
  meetingDate?: string;
  basisDate: string;
  period?: string;
  author?: string;
  revision?: string;
  status: MeetingStatus;
  scaleId: string;
  scaleName: string;
  agenda?: string[];
  safetyCase?: string;
  prior: PriorItem[];
  hazards: HazardItem[];
  photos: MeetingPhoto[];
  opinions: MeetingOpinion[];
  questions: MeetingQuestion[];
  attendees?: { planned?: MeetingAttendee[]; actual?: MeetingAttendee[] };
  anchors: MeetingAnchor[];
  /** 확정본: 실제 회의일 · 다음 적용기간 */
  actualMeetingDate?: string;
  nextPeriod?: string;
  decisions?: MeetingDecision[];
  actions?: MeetingAction[];
  deferred?: MeetingDeferred[];
  bestPractices?: MeetingBestPractice[];
}

// ── make_xlsx_from_spec_bytes 입력 ────────────────────────────
// 원본: src/lib/office/xlsx/make.ts (XlsxSpecColumn~XlsxSpec), src/lib/office/xlsx/fill.ts (FillValue)
// 엔진 zod 상한(tools/k-labor/groups/office.mjs): 시트 ≤50 · 열 ≤200 · 머리행 ≤20 · 유효성 ≤200(목록 ≤100) · 행 ≤50,000

export type FillValue = string | number | boolean | null;

export interface XlsxSpecColumn {
  key: string;
  header: string;
  width?: number;
  wrap?: boolean;
}

export interface XlsxSpecSheet {
  name: string;
  /** 1행 제목. 있으면 열 수만큼 병합한다. */
  title?: string;
  columns: XlsxSpecColumn[];
  /** 열 머리행 위에 넣을 추가 머리행. 칸마다 글자 또는 null. */
  headerRows?: (string | null)[][];
  merges?: string[];
  validations?: { range: string; list: string[] }[];
  /** 틀고정: 고정되지 않은 첫 칸 주소(예 'B3') */
  freeze?: string;
  print?: { orientation: "landscape" | "portrait"; paper: "A4"; fitToWidth?: number; printTitlesRows?: string };
  rows?: Record<string, FillValue | undefined>[];
}

export interface XlsxSpec {
  sheets: XlsxSpecSheet[];
}
