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
  /** 표시 번호 — 이 회차 기본 엑셀의 「번호」(엔진 #400). 짝짓기는 id */
  displayId?: string;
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
  /** 표시 번호 — 이 회차 기본 엑셀의 「번호」(엔진 #400). 짝짓기는 id */
  displayId?: string;
  situation: string;
  cause: string;
  consequence: string;
  tags?: string[];
  measures?: { technical?: string; education?: string; management?: string; unclassified?: string };
  owner?: string;
  due?: string;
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
  align?: "left" | "center" | "right";
  group?: string;
  tones?: Record<string, "red" | "amber" | "green" | "gray">;
}

export interface XlsxSpecSheet {
  name: string;
  /** 1행 제목. 있으면 열 수만큼 병합한다. */
  title?: string;
  style?: "report";
  theme?: "water";
  info?: { label: string; value: string }[];
  rowHeight?: number;
  notes?: string[];
  columns: XlsxSpecColumn[];
  /** 열 머리행 위에 넣을 추가 머리행. 칸마다 글자 또는 null. */
  headerRows?: (string | null)[][];
  merges?: string[];
  validations?: { range: string; list: string[] }[];
  /** 틀고정: 고정되지 않은 첫 칸 주소(예 'B3') */
  freeze?: string;
  print?: { orientation: "landscape" | "portrait"; paper: "A4"; fitToWidth?: number; printTitlesRows?: string; footer?: "page" };
  rows?: Record<string, FillValue | undefined>[];
}

export interface XlsxSpec {
  sheets: XlsxSpecSheet[];
}

// ── 작업자 /jobs 의 xlsx.inspect·xlsx.fill 결과(k-labor/office 0.2.x, 원본 src/lib/office/xlsx/inspect.ts·fill.ts) ──

export interface XlsxSheetInfo {
  name: string;
  dims: string;
  merges: string[];
  formulaCells: number;
  conditionalRules: number;
  validations: { range: string; type: string; list?: string[]; formula1?: string }[];
  images: number;
  printArea?: string;
  printTitles?: string;
  orientation?: "landscape" | "portrait";
  paper?: string;
  fitToWidth?: number;
  freeze?: string;
}

export interface InspectXlsxData {
  sheets: XlsxSheetInfo[];
  definedNames: { name: string; ranges: string[] }[];
  inputCandidates: { sheet: string; range: string; reason: "validation" }[];
}

export interface FillCell {
  sheet: string;
  cell: string;
  value: FillValue;
}

export interface FillRows {
  sheet: string;
  startRow: number;
  /** 열 문자 → data 의 키 */
  columns: Record<string, string>;
  data: Record<string, FillValue | undefined>[];
  overflow?: "error" | "insertRows";
}

export interface PreservedItem<T> {
  before: Record<string, T>;
  after: Record<string, T>;
  same: boolean;
}

export interface PreservedReport {
  merges: PreservedItem<string[]>;
  formulaCells: PreservedItem<number>;
  conditionalRules: PreservedItem<number>;
  validations: PreservedItem<string[]>;
  printArea: PreservedItem<string | null>;
  printTitles: PreservedItem<string | null>;
  orientation: PreservedItem<string | null>;
  fitToWidth: PreservedItem<number | null>;
  images: PreservedItem<number>;
  definedNames: PreservedItem<string[]>;
  /** ExcelJS 밖 — zip 부품·rels·extLst·x14·인쇄 이름 원문. lost 에 잃은 것, restored 에 원본에서 되살린 것(k-labor 1d26d37) */
  package: { lost: string[]; restored: string[]; same: boolean };
  insertedRows: { count: number; at: number | null; same: boolean };
  /** hiddenColumns 로 숨긴 열 — 의도한 변경이라 늘 same:true(k-labor 1d26d37) */
  hiddenColumns: { applied: FillHiddenColumns[]; same: boolean };
  allSame: boolean;
}

/** 숨길 열 — 화면에 보이면 안 되는 관리용 열(위험요인 ID 등). 원본 src/lib/office/xlsx/fill.ts FillHiddenColumns(k-labor 1d26d37) */
export interface FillHiddenColumns {
  sheet: string;
  /** 열 문자(예 'S') */
  columns: string[];
}

export interface FillXlsxData {
  changedCells: { sheet: string; cell: string }[];
  preserved: PreservedReport;
  fullCalcOnLoad: boolean;
}
