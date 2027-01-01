// 서식 바인딩 v1 — 열 문자 기준(FR-02·FR-08, G4 판정표 Act on 1·14).
// 작업자 xlsx.extract(headerRow=1) 결과만 받는다. 파일을 직접 읽지 않는다.
//   · 머리행 범위(2단 머리 포함)와 자료 영역을 제안하고 사람이 확정한다.
//   · 열 ↔ 원장 칸 후보는 머리글 사전(결정적)으로만 만든다. AI 없음.
//   · 시트의 모든 행을 한 분류에 넣는다(머리행 위·머리행·채택·제외·미해결·영역 밖) — 조용한 누락 0.
//   · 채택 행은 바인딩 칸 + 모든 열의 원값(미바인딩 포함, 'clear' 제외)을 남긴다. 되쓰기는 이 원값과 비교한다.
// 기존 binding.ts(머리 이름 기준, 미바인딩 열을 버림)는 v0 경로 B 용으로 그대로 둔다.
import type { ExtractXlsxRowsResult, ExtractedXlsxCell, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { isSha256, type RiskV0Acceptable } from "@/lib/risk-v0/row";
import { readCheckbox } from "@/lib/risk-v0/checkbox-notation";
import { mergeCheckColumns, splitOwnerDue, splitPhaseCell } from "@/lib/risk-v0/multi-value";

/** 내보낸 파일의 위험요인 ID 열 머리 표지 */
export const HAZARD_ID_MARKER = "SAFECLAW_HAZARD_ID";

export const V0_SHEET_NAMES = [
  "0 표지·결재",
  "1 판단기준·허용수준",
  "2 사전조사",
  "3 위험성평가표",
  "4 개선대책 실행",
  "5 참여 기록",
  "6 공유 기록",
  "7 회의·결정"
] as const;

/**
 * 우리 서식의 이름을 견줄 때만 쓴다. 2027년 시행 산업안전보건법 제36조의 용어로 받은 파일과 예전 용어로 받은 파일을 같은 서식으로 본다.
 */
export const sameTerm = (name: string) => name.replace(/개선대책/gu, "감소대책").replace(/허용(\s?)가능\s?여부/gu, "허용$1여부");

/** 시트 이름이 순서까지 우리 표준 서식과 같은지 */
export const isStandardSheetOrder = (names: readonly string[]) =>
  names.length === V0_SHEET_NAMES.length && V0_SHEET_NAMES.every((name, i) => sameTerm(names[i]) === sameTerm(name));

export const LEDGER_FIELDS = [
  "location",
  "process",
  "task",
  "taskDetail",
  "taskType",
  "equipment",
  "hazardCategory",
  "cause",
  "accidentType",
  "hazard",
  "identificationMethod",
  "currentControls",
  "legalRequirement",
  "controlMeasure",
  "interimMeasure",
  "owner",
  "due",
  // 확인주기(매일·작업 전 등) — 기한(due)과 다른 칸. 전용 칸이 없어 raw_values.extra 에 둔다
  "checkCycle",
  "acceptanceCondition",
  "completedDate",
  "verificationChecker",
  "verificationDate"
] as const;
export const TASK_CLASSIFICATION = { process: "공종", task: "작업", taskDetail: "세부작업(나눠 적을 때)" } as const;
export const TASK_CLASS_FIELDS = ["process", "task", "taskDetail"] as const;
export function isNonRoutineTask(value?: string): boolean {
  return /^비정형(?:작업)?$/u.test((value ?? "").replace(/\s+/gu, ""));
}
export type LedgerField = (typeof LEDGER_FIELDS)[number];

// 개선 전 = likelihood·severity·riskLevel, 개선 후 = residualLikelihood·residualSeverity·residualRiskLevel
export const SCALE_AXES = ["likelihood", "severity", "riskLevel", "residualLikelihood", "residualSeverity", "residualRiskLevel"] as const;
export type ScaleAxis = (typeof SCALE_AXES)[number];

/**
 * check = 점검 결과가 여러 열(「적정 | 보완 | 해당없음」)에 √ 로 갈라진 서식의 한 열. 체크된 열의 머리글 낱말이 위험성(결과) 칸 값이 된다.
 * 둘 이상 묶어야 하고 위험성 열(scale:riskLevel)과 같이 쓰지 않는다.
 */
/** acceptable = 서식의 허용 여부 열(「허용」·「불가」) — 원장 assessments.acceptable 로 간다(parseAcceptable). 글자 칸이 아니라 field: 가 아니다 */
export type TargetKey = `field:${LedgerField}` | `scale:${ScaleAxis}` | "acceptable" | "check" | "unbound" | "clear" | "hazard_id";

export const TARGET_KEYS: readonly TargetKey[] = [
  ...LEDGER_FIELDS.map((f) => `field:${f}` as const),
  ...SCALE_AXES.map((a) => `scale:${a}` as const),
  "acceptable",
  "check",
  "unbound",
  "clear",
  "hazard_id"
];

/** 체크 열 머리글(머리 경로의 마지막 칸)이 곧 결과 낱말 */
export function checkLabel(header: string): string {
  const parts = header.split(" / ");
  return parts[parts.length - 1].trim();
}

export type ColumnBinding = { col: string; header: string; target: TargetKey };

export type SheetBinding = {
  sheet: string;
  /** 이어진 머리행(예 [4,5]) */
  headerRows: number[];
  dataStartRow: number;
  /** 포함 */
  dataEndRow: number;
  /** 시트 사용 범위의 모든 열 */
  columns: ColumnBinding[];
  /** 파일에 실린 위험요인 ID 열(없으면 null) */
  idColumn: string | null;
};

export type SheetInfoLite = { name: string; dims: string; merges?: string[]; printArea?: string };

// ── 주소 ────────────────────────────────────────────────────

export function colToNumber(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function numberToCol(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

export function splitAddress(address: string): { col: string; row: number } {
  const match = /^\$?([A-Z]{1,3})\$?(\d+)$/u.exec(address);
  if (!match) throw new Error(`칸 주소가 아니다: ${address}`);
  return { col: match[1], row: Number(match[2]) };
}

/** 'A1:N29' 또는 "'시트'!$A$1:$N$29" → 끝 열·끝 행 */
export function rangeEnd(range: string): { col: string; row: number } | null {
  const last = range.split("!").pop()?.split(":").pop();
  if (!last) return null;
  try {
    return splitAddress(last.replace(/\$/gu, ""));
  } catch {
    return null;
  }
}

// ── 머리글 사전 ──────────────────────────────────────────────

const RULES: [RegExp, TargetKey][] = [
  [/서명|날인|도장|결재/u, "clear"],
  [/^허용(가능)?여부$|^허용성$/u, "acceptable"],
  // 「현재 위험성 가능·중대·위험」처럼 세 값을 한 열에 적은 머리글은 위험성 칸 하나로 묶는다 — 값을 buildRowDrafts 가 나눈다
  [/(개선후|잔류|잔여|재평가).*(가능|빈도).?(중대|강도|심각)/u, "scale:residualRiskLevel"],
  [/(가능|빈도).?(중대|강도|심각)/u, "scale:riskLevel"],
  // MOEL guide pp. 36–37: single result or a pair of marked columns.
  // 「조치 여부」(예/아니오 완료 여부와 혼동)·단독 O·X 머리글(좌표 X 등)은 묶지 않는다
  [/^위험성확인결과$/u, "scale:riskLevel"],
  [/^(적정|보완|해당없음|적합|부적합|양호|불량|미흡)$/u, "check"],
  [/(개선후|잔류|잔여).*(가능성|빈도)/u, "scale:residualLikelihood"],
  [/(개선후|잔류|잔여).*(중대성|강도|심각성|심각도)/u, "scale:residualSeverity"],
  // 안내서 53~55쪽 — 잠정조치 「내용」 열만. 잠정조치 담당자·예정일·완료일 열은 아래 담당자·기한·완료일 규칙으로 간다
  [/^(?!.*(담당|책임|예정|기한|목표|완료|확인|일자|일$)).*(잠정|임시)조치/u, "field:interimMeasure"],
  // 이행 후 위험 감소 확인 일자 — 점검·최초 확인일처럼 이행과 무관한 날짜는 받지 않는다
  [/^확인일(자)?$|(이행|조치|감소|완료|효과).*확인.*일(자)?$/u, "field:verificationDate"],
  [/개선후|잔류위험|잔여위험/u, "scale:residualRiskLevel"],
  [/현재.*(조치|대책)|기존.*(조치|대책)/u, "field:currentControls"],
  [/감소대책|개선대책|개선방안|안전대책|추가조치|개선내용|^대책$/u, "field:controlMeasure"],
  [/가능성|빈도/u, "scale:likelihood"],
  [/중대성|강도|심각성|심각도/u, "scale:severity"],
  [/^(현재위험성|위험성|위험도|위험성수준|위험수준|위험등급|위험성등급|등급|위험성\(등급\)|위험성결정)$/u, "scale:riskLevel"],
  // 「예상위험」 = GS AIR 서식의 위험 문장 열(교차시험 261128)
  [/유해위험요인$|유해·위험요인$|^위험요인$|위험한상황|위험상황|^예상위험$/u, "field:hazard"],
  [/^분류$|요인분류|^4M$|위험분류/u, "field:hazardCategory"],
  [/원인/u, "field:cause"],
  [/재해유형|사고유형|재해형태/u, "field:accidentType"],
  [/관련근거|법적근거|법규|법령|노출기준/u, "field:legalRequirement"],
  // 실서식 대부분은 「세부작업」 한 칸뿐이다 — 종전대로 작업(task)으로 읽는다. 세부작업(taskDetail)은 화면에서 나눠 적을 때만 쓴다
  [/세부작업|작업명|작업내용|단위작업|작업단계|^작업$/u, "field:task"],
  [/^작업구분$/u, "field:taskType"],
  [/공정|^공종(명)?$/u, "field:process"],
  [/장소|위치|작업장/u, "field:location"],
  [/설비|장비|기계기구|기계·기구/u, "field:equipment"],
  [/예정일|기한|목표일/u, "field:due"],
  [/확인주기|점검주기/u, "field:checkCycle"],
  [/완료일|조치일|실시일/u, "field:completedDate"],
  [/확인자/u, "field:verificationChecker"],
  [/담당자|담당부서|책임자|조치자|^담당$|^담당\(.*\)$/u, "field:owner"]
];

function squeeze(text: string): string {
  return text.replace(/\s+/gu, "");
}

function matchRules(text: string): TargetKey | null {
  const normalized = squeeze(text);
  if (!normalized) return null;
  if (normalized === HAZARD_ID_MARKER) return "hazard_id";
  for (const [pattern, target] of RULES) if (pattern.test(normalized)) return target;
  return null;
}

/** 위 칸(병합 상단 머리)이 개선 후 문맥이면 아래 칸의 개선 전 척도 축을 개선 후 축으로 옮긴다 */
const RESIDUAL_CONTEXT = /개선후|재평가|잔류|잔여/u;
const TO_RESIDUAL: Partial<Record<TargetKey, TargetKey>> = {
  "scale:likelihood": "scale:residualLikelihood",
  "scale:severity": "scale:residualSeverity",
  "scale:riskLevel": "scale:residualRiskLevel"
};

/**
 * 머리 경로(「위 / 아래」)의 마지막 칸을 먼저, 없으면 경로 전체로 후보를 찾는다. 없으면 'unbound'.
 * 마지막 칸이 개선 전 척도 축(가능성·중대성·위험성)이고 위 칸에 「개선 후·재평가·잔여(잔류)」가 있으면 개선 후 축으로 묶는다
 * (A사 「재평가 / 개선 후 위험성 / 가능성 (빈도)」).
 */
export function suggestTarget(header: string): TargetKey {
  const parts = header.split(" / ");
  const leaf = parts[parts.length - 1];
  // 우리 서식이 계산해 보여 주는 열이다. 바깥 서식에서 다른 묶음 아래에 있으면 전처럼 읽는다
  if (/^(원문위치|등급\(참고\))$/u.test(squeeze(leaf)) && (parts.length === 1 || squeeze(parts[parts.length - 2]) === "현재위험성")) return "unbound";
  // 허용 조건은 판정 기준표나 개선 후 조건일 수 있어 사람이 고른다
  if (/허용조건$/u.test(squeeze(leaf))) return "unbound";
  const last = matchRules(leaf);
  const residualAbove = parts.slice(0, -1).some((p) => RESIDUAL_CONTEXT.test(squeeze(p)));
  if (last && TO_RESIDUAL[last] && residualAbove) return TO_RESIDUAL[last]!;
  // 개선 후 허용 여부는 원장에 칸이 없다 — 현재 허용 여부로 묶지 않는다(원값은 cells 에 남는다)
  if (last === "acceptable" && residualAbove) return "unbound";
  return last ?? matchRules(header) ?? "unbound";
}

/**
 * 열 판독 근거(판독 확인 목록용) — 코드가 실제로 가를 수 있는 것만.
 *   header = 머리글 마지막 칸이 사전과 바로 맞음 · previous = 이전 회차에 사람이 확정한 연결을 다시 씀 ·
 *   guess = 위 칸 문맥(개선 후)으로 옮겼거나 머리 경로 전체로만 맞춤 · duplicate = 같은 원장 칸 후보가 앞 열에 있어 묶지 않음 ·
 *   unread = 머리글이 있는데 원장 칸을 찾지 못함
 */
export type ColumnReading = "header" | "previous" | "guess" | "duplicate" | "unread";

export function columnReading(column: { col?: string; header: string; target: TargetKey }, previousTargets?: ReadonlyMap<string, TargetKey>): ColumnReading {
  const suggested = suggestTarget(column.header);
  if (column.target === "unbound") {
    if (!column.header.trim()) return "header";
    return suggested === "unbound" ? "unread" : "duplicate";
  }
  if (column.target !== suggested) return column.col && previousTargets?.get(column.col) === column.target ? "previous" : "guess";
  const parts = column.header.split(" / ");
  return matchRules(parts[parts.length - 1]) === column.target ? "header" : "guess";
}

// ── 머리 경로·제안 ───────────────────────────────────────────

type Grid = Map<number, Map<string, ExtractedXlsxCell>>;

function gridOf(extract: ExtractXlsxRowsResult): Grid {
  const grid: Grid = new Map();
  for (const row of extract.rows) {
    const byCol = new Map<string, ExtractedXlsxCell>();
    for (const cell of Object.values(row.cells)) byCol.set(splitAddress(cell.cell).col, cell);
    grid.set(row.rowNumber, byCol);
  }
  return grid;
}

function cellText(raw: XlsxRaw | undefined): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).replace(/\s+/gu, " ").trim();
}

function headerCellText(extract: ExtractXlsxRowsResult, grid: Grid, row: number, col: string): string {
  if (row === 1) {
    const name = extract.headers[colToNumber(col) - 1] ?? "";
    return name === col ? "" : cellText(name);
  }
  return cellText(grid.get(row)?.get(col)?.raw);
}

/** 열 문자 → 머리 경로(머리행마다 글자, 같은 글자가 이어지면 하나로, 「 / 」로 잇는다) */
export function columnHeaders(extract: ExtractXlsxRowsResult, headerRows: number[], lastCol: string): Record<string, string> {
  return headersFromGrid(extract, gridOf(extract), headerRows, lastCol);
}

function headersFromGrid(extract: ExtractXlsxRowsResult, grid: Grid, headerRows: number[], lastCol: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (let c = 1; c <= colToNumber(lastCol); c++) {
    const col = numberToCol(c);
    const parts: string[] = [];
    for (const row of headerRows) {
      const text = headerCellText(extract, grid, row, col);
      if (text && parts[parts.length - 1] !== text) parts.push(text);
    }
    out[col] = parts.join(" / ");
  }
  return out;
}

/**
 * 한 시트에 열 구성이 다른 우리 평가표가 둘 이상 있으면 둘째 표가 시작하는 행. 그대로 읽으면 한쪽 표가 통째로 빠지거나 값이 다른 칸에 들어간다.
 * 어느 머리글을 골랐는지와 관계없이 시트 전체를 본다. 우리 머리글 = 「현재 위험성」과 「개선 계획」 아래에 담당·예정일이 있는 두 줄,
 * 또는 배포 전 엑셀의 한 줄 머리글. 바깥 서식, 작성 예, 열 이름을 닮은 자료, 표 옆에 적은 결재란은 보지 않는다.
 */
export function shiftedTableRow(extract: ExtractXlsxRowsResult, headerRows: readonly number[] = []): number | null {
  const grid = gridOf(extract);
  type Label = [col: number, text: string];
  // 1행은 병합된 빈 칸이 열 문자로, 되풀이된 이름이 「비고#I」 꼴로 온다
  const nameOf = (raw: unknown) => sameTerm(squeeze(String(raw ?? "")));
  const cellsOf = (row: number): Label[] => (row === 1
    ? extract.headers.map((text, i): Label => [i + 1, nameOf(text)]).filter(([col, text]) => text !== numberToCol(col))
      .map(([col, text]): Label => [col, text.endsWith("#" + numberToCol(col)) ? text.slice(0, text.lastIndexOf("#")) : text])
    : [...grid.get(row) ?? []].map(([col, cell]): Label => [colToNumber(col), nameOf(cell.raw)]))
    .filter(([, text]) => text).sort((x, y) => x[0] - y[0]);
  // 옆으로 병합한 이름은 첫 칸만 남긴다
  const once = (cells: Label[]) => cells.filter(([col, text], i) => i === 0 || cells[i - 1][1] !== text || cells[i - 1][0] + 1 !== col);
  let first: string | null = null, under = 0, top = 0;
  for (const row of [1, ...grid.keys()].sort((x, y) => x - y)) {
    if (row === under) continue; // 두 줄 머리글의 아랫줄. 병합한 이름이 되풀이되어 한 줄 머리글로 보일 수 있다
    const head = cellsOf(row);
    const has = (cells: Label[], ...names: string[]) => names.every(name => cells.some(([, text]) => text === name));
    if (!has(head, "위험한상황과결과")) continue;
    // 아래로 병합한 이름은 윗줄에만 둔다
    const leaf = cellsOf(row + 1).filter(([col, text]) => !once(head).some(([c, t]) => c === col && t === text));
    const grouped = has(head, "현재위험성", "개선계획") && has(leaf, "담당", "예정일");
    if (!grouped && !(has(head, "허용여부") && has(head, "척도등급(참고)"))) continue;
    if (grouped) under = row + 1;
    // 표 옆 결재란에도 「담당」이 있다. 담당과 날짜는 두 줄 머리글의 아랫줄에서 처음 나온 것만 우리 열이다
    const own = [...head.filter(([, text], i) => HEAD_NAMES.has(text) || (!grouped && text === "허용여부" && head.findIndex(([, t]) => t === text) === i)), ...(grouped ? leaf.filter(([, text], i) => PLAN_NAMES.has(text) && leaf.findIndex(([, t]) => t === text) === i) : [])].map(([col]) => col);
    const from = Math.min(...own), to = Math.max(...own);
    const layout = [head, grouped ? leaf : []].map(cells => once(cells).filter(([col]) => col >= from && col <= to).map(([col, text]) => col + ":" + text).join("|")).join("//");
    if (first !== null && layout !== first) return row;
    first ??= layout;
    top ||= row;
  }
  // 본표로 고른 머리글보다 위에 우리 표가 또 있으면 그 표가 통째로 빠진다
  const chosen = Math.min(...headerRows);
  return top && Number.isFinite(chosen) && chosen > top + 1 ? chosen : null;
}

const HEAD_NAMES = new Set(["번호", "공정", "작업", "위험한상황과결과", "현재안전조치", "방법", "현재위험성", "감소대책", "개선계획", "장소", "대책단계", "법령사항", "잠정조치", "허용조건", "원문위치"]);
const PLAN_NAMES = new Set(["담당", "예정일", "완료일", "개선후위험성"]);

/** 머리글 칸 이름(괄호 안 풀이는 뗀다). 칸 전체가 같을 때만 머리글로 센다 — 자료 문장에 든 낱말은 머리글이 아니다 */
const JUDGE_NAMES = new Set(["가능성", "발생가능성", "빈도", "발생빈도", "중대성", "강도", "심각성", "심각도", "등급", "위험성", "위험도", "현재위험성", "위험성수준", "위험수준", "위험등급", "위험성등급", "위험성결정", "위험성확인결과", "허용여부", "허용가능여부", "허용성"]);
const OTHER_NAMES = new Set(["작업", "작업명", "작업내용", "세부작업", "세부작업명", "단위작업", "공정", "공정명", "공정/작업", "현재안전조치", "현재안전보건조치", "현재조치", "감소대책", "위험성감소대책", "개선대책", "담당", "담당자", "담당부서", "예정일", "개선예정일", "개선기한", "완료일", "번호", "순번", "연번", "조치사항", "공종", "공종명", "작업단계", "작업구분", "설비", "설비명", "장소", "작업장소"]);
const tableName = (text: string) => squeeze(text).replace(/#[A-Z]{1,3}$/u, "").replace(/\([^)]*\)/gu, "");
/** 작성 예시라고 밝힌 글자. 「샘플 채취 공정」처럼 일 이름에 든 낱말은 아니다 */
const EXAMPLE_TEXT = /예시|작성\s*(예(?!정)|요령|방법|샘플|견본)|참고용|참고표|^[([]\s*예\s*[)\]]$|[([]\s*(샘플|견본)|^(샘플|견본)$/u;
/** 위험요인 묶음 아래에 흔히 오는 이름. 다른 표에도 있어 그것만으로는 위험요인 열로 보지 않는다 */
const GENERIC_NAME = /^(세부)?내용$|^(상세|구분|항목|기타|비고)$/u;
/** 판정 기준표 제목 */
const CRITERIA_TITLE = /^(?!.*평가표).*(기준|척도)|(판정|판단|결정|추정|허용|등급)\s*기준표?\s*(\(.*\))?$/u;
/** 점수 구간(1~3, 4 이상) — 판정 기준표의 칸 */
const SCORE_RANGE = /^\d+[~∼～-]\d+|\d+점?(이상|이하|미만|초과)/u;
/** 평가 행의 판정 칸에 적는 값 */
const JUDGE_VALUE = /^(\d+(\.\d+)?(점|등급)?|최?[상중하]|(매우)?(높음|낮음)|보통|허용|불가|허용(가능|불가능?)|불?가능|조건부|적정|보완|[A-E]|[OX○◯×]|[☐☑□■✓✔].*)$/iu;

export type OtherTable = { row: number; where: "above" | "below" };

/**
 * 고른 표 말고 평가표가 또 있어 그대로 저장하면 값이 다른 칸에 들어가거나(아래 표) 통째로 빠지는(위 표) 자리.
 * 머리글 = 위험요인 이름과 판정 이름이 함께 있고 머리글 이름이 셋 이상인 줄. 세 줄까지 이어진 것은 한 덩어리로 읽는다.
 * 아래 표는 저장될 행(adopted)이 그 밑에 있고 위험요인·위험성·허용 여부의 자리가 어긋날 때만, 위 표는 위험 문장과 판정 값이 함께 있을 때만 센다.
 * 저장을 막지 않고 사람에게 묻는 데만 쓴다. 표 모양에 따라 괜히 물을 수 있다. 위·아래에서 처음 찾은 표를 하나씩 돌려준다.
 * 묻지 않는 것: 열 자리가 맞는 되풀이 머리글, 판정 기준표, 작성 예시, 사람이 자료 범위에서 뺀 행.
 */
export function otherTables(extract: ExtractXlsxRowsResult, binding: SheetBinding, adopted: readonly number[]): OtherTable[] {
  const grid = gridOf(extract);
  const firstHeader = binding.headerRows[0];
  const lastHeader = binding.headerRows[binding.headerRows.length - 1];
  const hazard = binding.columns.find((c) => c.target === "field:hazard");
  if (!hazard) return [];
  const hazardName = tableName(hazard.header.split(" / ").at(-1) ?? "");
  const rows = [...new Set([1, ...grid.keys()])].sort((x, y) => x - y);
  const mergedFrom = (row: number, col: string) => (row === 1 ? undefined : grid.get(row)?.get(col)?.mergedFrom);
  // 병합이 이어진 칸은 자기 글자로 보지 않는다
  const own = (row: number, col: string) => (mergedFrom(row, col) ? "" : headerCellText(extract, grid, row, col));
  const isHazard = (raw: string, text = raw.replace(/[ㆍ・]/gu, "·")) => text !== "" && ((hazardName !== "" && !GENERIC_NAME.test(hazardName) && tableName(text) === hazardName) || (squeeze(text).length <= 20 && (matchRules(text) === "field:hazard" || matchRules(tableName(text)) === "field:hazard")));
  const isName = (text: string) => JUDGE_NAMES.has(tableName(text)) || OTHER_NAMES.has(tableName(text));
  const lastCol = binding.columns.reduce((last, c) => (colToNumber(c.col) > colToNumber(last) ? c.col : last), "A");

  type Head = { row: number; end: number; hazardCol: string; judgeCols: string[] };
  const headOf = (row: number): Head | null => {
    const at = binding.columns.find((c) => isHazard(own(row, c.col)));
    if (!at) return null;
    // 「유해·위험요인」을 옆으로 병합하고 아랫줄에서 분류와 문장으로 나눈 머리글
    const split = binding.columns.find((c) => mergedFrom(row, c.col) === `${at.col}${row}` && isHazard(own(row + 1, c.col)));
    const joins = (next: number) => {
      const under = own(next, at.col);
      return !binding.headerRows.includes(next) && ((split && next === row + 1) || mergedFrom(next, at.col) === `${at.col}${row}` || ((under === "" || isHazard(under)) && binding.columns.some((c) => isName(own(next, c.col)))));
    };
    const end = !joins(row + 1) ? row : joins(row + 2) ? row + 2 : row + 1;
    const cells = Array.from({ length: end - row + 1 }, (_, i) => row + i).flatMap((r) => binding.columns.map((c) => ({ col: c.col, name: tableName(r === row && mergedFrom(r, c.col) === `${c.col}${r - 1}` ? headerCellText(extract, grid, r, c.col) : own(r, c.col)) })));
    const names = new Set(cells.map((c) => c.name).filter((name) => name !== hazardName && isName(name)));
    const judgeCols = cells.filter((c) => JUDGE_NAMES.has(c.name)).map((c) => c.col);
    return names.size >= 2 && judgeCols.length ? { row, end, hazardCol: (split ?? at).col, judgeCols } : null;
  };
  const heads: Head[] = [];
  for (const row of rows) {
    if (binding.headerRows.includes(row) || row <= (heads.at(-1)?.end ?? 0)) continue;
    const head = headOf(row);
    if (head) heads.push(head);
  }
  const starts = [firstHeader, ...heads.map((head) => head.row)];
  const nextStart = (head: Head) => Math.min(...starts.filter((row) => row > head.row));
  const textsOf = (row: number) => binding.columns.map((c) => own(row, c.col)).filter(Boolean);
  /** 바로 위 제목 줄(위험요인 칸이 비었거나 글자가 한 칸뿐인 줄, 두 줄까지)·머리글·모든 자료 행에 예시나 기준표라고 적은 표 */
  const notAssessment = (head: Head, data: number[]) => {
    const above = rows.filter((row) => row < head.row && textsOf(row).length > 0).slice(-2).reverse();
    for (const row of above) {
      const texts = textsOf(row);
      // 제목 옆에 적용일·개정번호를 적은 기준표
      if (texts.length <= 4 && CRITERIA_TITLE.test(texts[0])) return true;
      if (texts.length > 1 && own(row, head.hazardCol) !== "") break;
      if (EXAMPLE_TEXT.test(texts[0]) || CRITERIA_TITLE.test(texts[0])) return true;
    }
    if (textsOf(head.row).some((text) => /^(작성)?(예시?|샘플|견본)$/u.test(squeeze(text)))) return true;
    // 세로로 병합한 「작성 예시」는 이어진 행에도 걸린다
    return data.every((row) => binding.columns.some((c) => EXAMPLE_TEXT.test(headerCellText(extract, grid, row, c.col))))
      || data.every((row) => head.judgeCols.some((col) => SCORE_RANGE.test(squeeze(own(row, col)))));
  };

  /** 고른 머리글(위쪽 묶음 줄 포함)이 글자 그대로 되풀이된 줄 */
  const repeated = (head: Head) => {
    const line = (row: number) => binding.columns.map((c) => squeeze(own(row, c.col)).replace(/#[A-Z]{1,3}$/u, "")).join("|");
    for (let top = lastHeader; top >= Math.max(1, lastHeader - 4); top -= 1) {
      // 고른 머리행 전부와, 옆으로 병합한 윗줄(현재·개선 후 묶음)까지 같아야 한다
      const shift = head.row - top;
      const grouped = binding.columns.some((c) => mergedFrom(head.row - 1, c.col)) ? top - 1 : top;
      const first = Math.max(1, Math.min(grouped, firstHeader));
      if (Array.from({ length: lastHeader - first + 1 }, (_, i) => first + i).every((row) => line(row) === line(row + shift))) return true;
    }
    return false;
  };

  const found: OtherTable[] = [];
  for (const head of heads) {
    if (found.some((table) => table.where === (head.row < firstHeader ? "above" : "below"))) continue;
    const next = nextStart(head);
    if (head.row < firstHeader) {
      // 빈 양식·작성 안내 줄·머리글 위쪽 묶음은 표가 아니다 — 판정 값이 적힌 행만 자료로 본다
      const data = rows.filter((row) => row > head.end && row < next && own(row, head.hazardCol) !== "").filter((row) => head.judgeCols.some((col) => JUDGE_VALUE.test(tableName(own(row, col))) || (own(row, col).length <= 12 && parseAcceptable(own(row, col)) !== "unknown")));
      if (data.length && !notAssessment(head, data)) found.push({ row: head.row, where: "above" });
      continue;
    }
    // 고른 머리글 바로 아랫줄은 두 줄 머리글의 아랫줄이다
    if (head.row <= lastHeader + 1 || repeated(head)) continue;
    let last = head.end;
    while (grid.has(last + 1)) last += 1;
    let data = adopted.filter((row) => row > head.end && row < next);
    // 사람이 이 머리글 뒤에서 자료를 시작하게 골랐거나 이어진 행을 모두 뺐으면 빈 행 뒤의 자료는 이 표의 것이 아니다
    if (head.row < binding.dataStartRow || last > head.end) {
      const near = data.filter((row) => row <= last);
      if (head.row < binding.dataStartRow || !near.length) data = near;
    }
    if (!data.length || notAssessment(head, data)) continue;
    // 위험요인·위험성·허용 여부가 다른 칸으로 가거나 그 칸에 다른 이름이 오면 자리가 어긋난 표다. 뜻을 모르는 이름과 글 칸끼리의 이름 차이는 묻지 않는다
    const critical = (target: TargetKey) => target === "field:hazard" || target === "acceptable" || target.startsWith("scale:");
    const leafOf = (text: string) => squeeze(text).replace(/#[A-Z]{1,3}$/u, "");
    // 괄호 풀이는 떼되 회차·시점을 가르는 괄호는 남긴다
    const plain = (text: string) => text.replace(/#[A-Z]{1,3}$/u, "").replace(/\((?![^)]*(전회|이전|지난|직전|개선|잔여|잔류|이행|예정|계획))[^)]*\)/gu, "").trim();
    const residual = (text: string) => RESIDUAL_CONTEXT.test(squeeze(text));
    // 「현재 위험성·개선 후 위험성」처럼 옆으로 병합한 윗줄이 있으면 함께 읽는다
    let from = head.row;
    while (from > head.row - 2 && from - 1 > lastHeader && own(from - 1, head.hazardCol) === "" && binding.columns.some((c) => mergedFrom(from - 1, c.col))) from -= 1;
    const paths = columnHeaders(extract, Array.from({ length: head.end - from + 1 }, (_, i) => from + i), lastCol);
    const moved = binding.columns.some((c) => {
      const path = paths[c.col] ?? "";
      const leaf = leafOf(path.split(" / ").at(-1) ?? "");
      if (!leaf) return false;
      if (residual(path) === residual(c.header) && binding.headerRows.some((row) => leafOf(headerCellText(extract, grid, row, c.col)) === leaf)) return false;
      const target = isHazard(leaf) ? "field:hazard" : suggestTarget(plain(path));
      if (target === "unbound" || target === "clear" || target === c.target || target === suggestTarget(plain(c.header))) return false;
      return c.target === "unbound" || c.target === "clear" ? target === "field:hazard" || target === "acceptable" : critical(c.target) || critical(target);
    });
    if (moved) found.push({ row: head.row, where: "below" });
  }
  return found;
}

function lastColumn(sheet: SheetInfoLite, extract: ExtractXlsxRowsResult): string {
  const fromDims = rangeEnd(sheet.dims)?.col ?? "A";
  const fromExtract = numberToCol(Math.max(1, extract.headers.length));
  return colToNumber(fromDims) >= colToNumber(fromExtract) ? fromDims : fromExtract;
}

export function lastRowOf(sheet: SheetInfoLite, extract: ExtractXlsxRowsResult): number {
  const fromDims = rangeEnd(sheet.dims)?.row ?? 1;
  const fromExtract = extract.rows.reduce((max, r) => Math.max(max, r.rowNumber), 1);
  return Math.max(fromDims, fromExtract);
}

const MAX_FOOTER_ROWS = 4;

/** 'B20:L20' · '$B$20:$L$20' · "'시트'!$B$20:$L$20" → 양 끝 */
function mergeBounds(merge: string): { from: { col: string; row: number }; to: { col: string; row: number } } | null {
  const [a, b] = (merge.split("!").pop() ?? "").replace(/\$/gu, "").toUpperCase().split(":");
  if (!a || !b) return null;
  try {
    return { from: splitAddress(a), to: splitAddress(b) };
  } catch {
    return null;
  }
}

/**
 * 자료 끝 = 시트 끝에서 바닥글을 뺀 행. 새 행은 자료 끝 + 1 에 넣으므로 바닥글을 자료로 세면
 * 새 행이 바닥글 아래로 붙는다(설계 §2-5b).
 * 바닥글 = 끝에 붙은 행 중 표 폭(A~마지막 열)의 절반 이상을 한 칸으로 덮는 가로 병합이 지나는 행.
 * 끝에서 위로 올라가며 바닥글 행과 빈 행(작업자 행 목록에 없음)을 건너뛰고, 바닥글을 하나라도 만났을 때만
 * 처음 만나는 내용 있는 행을 자료 끝으로 한다. 바닥글이 없으면 지금처럼 시트 끝.
 */
/** 자료 끝 판정에 쓰는 표 모양 — 머리글이 있는 첫 열~끝 열, 위험요인 후보 열, 현재 위험성(가능성·중대성·위험성) 열 */
export type TableShape = { firstCol: string; lastCol: string; hazardCols: readonly string[]; scaleCols: readonly string[] };

function isScaleNumber(raw: XlsxRaw | undefined): boolean {
  if (typeof raw === "number") return Number.isFinite(raw);
  return typeof raw === "string" && /^\d+(\.\d+)?$/u.test(raw.trim());
}

/**
 * 평가 행 모양 = 위험요인 후보 열에 글자가 있고 현재 위험성 열 하나에 숫자가 있다. 가로 병합이 이어진 칸은 자기 값으로 세지 않는다.
 * 기준표(「위험성 점수 | 등급」·「1~3 | 낮음」)·행렬(개선 후 열에만 숫자)은 평가 행 모양이 아니다.
 * 한계: 위험성을 등급 낱말(상·중·하)로만 적는 서식의 구획 제목은 지금처럼 끊긴다.
 */
function looksLikeAssessmentRow(grid: Grid, row: number, shape: TableShape): boolean {
  const own = (col: string) => {
    const cell = grid.get(row)?.get(col);
    return cell && !cell.mergedFrom ? cell.raw : null;
  };
  return shape.hazardCols.some((col) => cellText(own(col)) !== "") && shape.scaleCols.some((col) => isScaleNumber(own(col)));
}

export function dataEndRowOf(sheet: SheetInfoLite, extract: ExtractXlsxRowsResult, dataStartRow: number, shape?: TableShape): number {
  const last = lastRowOf(sheet, extract);
  const wide = Math.max(2, Math.ceil(colToNumber(lastColumn(sheet, extract)) / 2));
  const wideMerges = (sheet.merges ?? []).map(mergeBounds).filter((m): m is NonNullable<typeof m> => m !== null && colToNumber(m.to.col) - colToNumber(m.from.col) + 1 >= wide);
  // 자료 첫 행에도 있는 넓은 병합 모양(열 범위)은 자료 행의 서식이다
  const dataSpans = new Set(wideMerges.filter((m) => m.from.row <= dataStartRow && dataStartRow <= m.to.row).map((m) => `${m.from.col}:${m.to.col}`));
  const footerRows = new Set<number>();
  for (const m of wideMerges) {
    if (dataSpans.has(`${m.from.col}:${m.to.col}`)) continue;
    for (let r = m.from.row; r <= m.to.row; r++) footerRows.add(r);
  }
  const content = new Set(extract.rows.map((r) => r.rowNumber));
  // 빈 행 바로 아래 표 전폭(머리글이 있는 첫 열~끝 열) 병합 행 = 평가표 아래 붙은 다른 표의 제목(가람정밀 「■ 판정 기준」 22행, 교차시험 261128).
  // 그 아래 기준표·행렬은 자료가 아니다 — 자료 끝은 빈 행 위의 내용 있는 행이다.
  // 단 제목 아래(다음 전폭 제목 전까지)에 평가 행 모양이 있으면 공정 구획 제목(「■ 2공정 용접」)이라 끊지 않는다
  const firstColNumber = shape ? colToNumber(shape.firstCol) : 1;
  const lastColNumber = colToNumber(shape?.lastCol ?? lastColumn(sheet, extract));
  const fullWidthRows = new Set<number>();
  for (const m of wideMerges) {
    if (dataSpans.has(`${m.from.col}:${m.to.col}`) || colToNumber(m.from.col) > firstColNumber || colToNumber(m.to.col) < lastColNumber) continue;
    fullWidthRows.add(m.from.row);
  }
  const grid = gridOf(extract);
  const assessmentBelow = (title: number): boolean => {
    if (!shape) return false;
    for (let r = title + 1; r <= last && !fullWidthRows.has(r); r++) {
      if (looksLikeAssessmentRow(grid, r, shape)) return true;
    }
    return false;
  };
  for (let r = dataStartRow + 2; r <= last; r++) {
    if (!fullWidthRows.has(r) || content.has(r - 1) || assessmentBelow(r)) continue;
    let above = r - 2;
    while (above >= dataStartRow && !content.has(above)) above--;
    if (above >= dataStartRow) return above;
  }
  let sawFooter = false;
  let footerSeen = 0;
  for (let r = last; r > dataStartRow; r--) {
    if (footerRows.has(r)) {
      sawFooter = true;
      // 「바닥글」 행이 네 행을 넘으면 바닥글이 아니라 넓게 병합된 자료·안내문으로 보고 판정하지 않는다
      if (++footerSeen > MAX_FOOTER_ROWS) return last;
      continue;
    }
    if (!content.has(r)) continue;
    return sawFooter ? r : last;
  }
  return sawFooter ? dataStartRow : last;
}

function rowScore(extract: ExtractXlsxRowsResult, grid: Grid, row: number, lastCol: string): number {
  let score = 0;
  for (let c = 1; c <= colToNumber(lastCol); c++) {
    const col = numberToCol(c);
    const cell = grid.get(row)?.get(col);
    if (row !== 1 && cell?.mergedFrom) continue; // 병합 이어짐은 세지 않는다
    const target = matchRules(headerCellText(extract, grid, row, col));
    if (target && target !== "clear") score++;
  }
  return score;
}

/** 아래 행이 위 행의 같은 열에서 세로로 병합돼 내려온 칸이 있는가 */
function verticallyJoined(grid: Grid, upper: number, lower: number): boolean {
  for (const [col, cell] of grid.get(lower) ?? []) {
    if (cell.mergedFrom && cell.mergedFrom === `${col}${upper}`) return true;
  }
  return false;
}

/** 머리 후보 행이 위험요인 열을 묶고, 그 아래 행에 그 열 글자가 있는가(위쪽 판정 기준표 머리와 본 표 머리를 가른다) */
function bindsHazardWithRowsBelow(extract: ExtractXlsxRowsResult, grid: Grid, row: number, lastCol: string): boolean {
  for (let c = 1; c <= colToNumber(lastCol); c++) {
    const col = numberToCol(c);
    if (matchRules(headerCellText(extract, grid, row, col)) !== "field:hazard") continue;
    if (extract.rows.some((r) => r.rowNumber > row && cellText(grid.get(r.rowNumber)?.get(col)?.raw) !== "")) return true;
  }
  return false;
}

/** 위험요인 열 이름이 아래로 병합된 머리글이면 그 줄들(최대 3행), 아니면 그 줄 하나 */
function headerBlock(extract: ExtractXlsxRowsResult, grid: Grid, row: number, lastCol: string): number[] {
  const rows = [row];
  for (let c = 1; c <= colToNumber(lastCol); c++) {
    const col = numberToCol(c);
    if (row !== 1 && grid.get(row)?.get(col)?.mergedFrom) continue;
    if (suggestTarget(headerCellText(extract, grid, row, col)) !== "field:hazard") continue;
    while (rows.length < 3 && grid.get(row + rows.length)?.get(col)?.mergedFrom === `${col}${row}`) rows.push(row + rows.length);
    if (rows.length > 1) break;
  }
  return rows;
}

/**
 * 우리 시트의 머리행. 우리 머리글은 두 줄이라 한 줄씩 점수를 매기면 한 줄 머리글을 쓴 다른 표에 진다.
 * 우리 묶음 이름(「현재 위험성」·「개선 계획」)이 둘 다 있는 여러 줄 머리글이 먼저다. 칸이 더 많은 회사 표를 붙여도 우리 표를 지킨다.
 * 그런 것이 없거나 여럿이면 여러 줄을 한 줄로 합쳐 서로 다른 칸에 연결되는 수가 많은 것(같으면 여러 줄 머리글, 그다음 위쪽).
 * 여러 줄 머리글이 없으면 undefined 이고 바깥 엑셀처럼 고른다.
 */
function ownHeaderRows(extract: ExtractXlsxRowsResult, grid: Grid, candidates: number[], lastCol: string): number[] | undefined {
  const blocks = candidates.map((row) => headerBlock(extract, grid, row, lastCol));
  if (blocks.every((rows) => rows.length === 1)) return undefined;
  let best = blocks[0];
  let bestScore = -1;
  for (const rows of blocks) {
    const targets = new Set(Object.values(headersFromGrid(extract, grid, rows, lastCol)).map(suggestTarget));
    targets.delete("unbound");
    targets.delete("clear");
    const groups = new Set(Object.values(headersFromGrid(extract, grid, rows.slice(0, 1), lastCol)).map(squeeze));
    const own = rows.length > 1 && groups.has("현재위험성") && groups.has("개선계획");
    const score = (own ? 1000 : 0) + targets.size * 2 + (rows.length > 1 ? 1 : 0);
    if (score > bestScore) { best = rows; bestScore = score; }
  }
  return best;
}

export function proposeHeaderRows(extract: ExtractXlsxRowsResult, lastCol: string, sheetName = extract.sheet): number[] {
  const grid = gridOf(extract);
  const candidates = [1, ...extract.rows.map((r) => r.rowNumber)].filter((r) => r <= 30);
  let best = 1;
  let bestScore = -1;
  let bestBinds = false;
  for (const row of candidates) {
    const score = rowScore(extract, grid, row, lastCol);
    if (score < bestScore) continue;
    // 동점이면 앞 행이 이기되, 앞 행이 위험요인 열을 못 묶고 이 행은 묶으면(아래 자료도 있음) 이 행(1행 판정 기준표 머리 「위험도 | 허용 여부」)
    const binds = bindsHazardWithRowsBelow(extract, grid, row, lastCol);
    if (score > bestScore || (binds && !bestBinds)) {
      best = row;
      bestScore = score;
      bestBinds = binds;
    }
  }
  const own = sheetName === V0_SHEET_NAMES[3] ? ownHeaderRows(extract, grid, candidates, lastCol) : undefined;
  if (own && own.length > 1) return own;
  const rows = [own?.[0] ?? best];
  // 위·아래로 세로 병합이 이어지면 머리를 넓힌다(최대 3행)
  while (rows.length < 3 && rows[0] > 1 && verticallyJoined(grid, rows[0] - 1, rows[0])) rows.unshift(rows[0] - 1);
  while (rows.length < 3 && verticallyJoined(grid, rows[rows.length - 1], rows[rows.length - 1] + 1)) rows.push(rows[rows.length - 1] + 1);
  return rows;
}

function dedupeTargets(columns: ColumnBinding[]): ColumnBinding[] {
  const used = new Set<TargetKey>();
  return columns.map((column) => {
    const unique = column.target.startsWith("field:") || column.target.startsWith("scale:") || column.target === "hazard_id" || column.target === "acceptable";
    if (!unique) return column;
    if (used.has(column.target)) return { ...column, target: "unbound" };
    used.add(column.target);
    return column;
  });
}

/** 체크 열 제안은 둘 이상이고 위험성 열이 없을 때만 남긴다(「적정」 한 열은 결과 칸이 아니다) */
function keepCheckGroup(columns: ColumnBinding[]): ColumnBinding[] {
  const checks = columns.filter((c) => c.target === "check").length;
  const hasLevel = columns.some((c) => c.target === "scale:riskLevel");
  if (checks >= 2 && !hasLevel) return columns;
  return columns.map((c) => (c.target === "check" ? { ...c, target: "unbound" } : c));
}

export function proposeSheetBinding(sheet: SheetInfoLite, extract: ExtractXlsxRowsResult): SheetBinding & { score: number } {
  const lastCol = lastColumn(sheet, extract);
  const headerRows = proposeHeaderRows(extract, lastCol, sheet.name);
  return { ...bindingForHeaderRows(sheet, extract, headerRows), sheet: sheet.name };
}

/**
 * 위험요인 후보 열이 둘 이상이면(AIR 「잠재위험 / 예상위험」 문장 + 「잠재위험 / 위험요인」 분류어) 자료 행 글자가 긴 쪽(문장 열)을 묶고
 * 나머지는 미바인딩으로 둔다. 채운 행 수를 먼저 본다 — 몇 행에만 긴 설명을 적은 보조 열이 이기면 나머지 행이 전부 「위험요인 문장 없음」이 된다.
 * 채운 행 수가 비슷하면(많은 쪽의 20% 이내 차이) 평균 길이가 긴 쪽, 그것도 같으면 앞 열.
 */
function preferSentenceHazard(columns: ColumnBinding[], extract: ExtractXlsxRowsResult, dataStartRow: number, dataEndRow: number): ColumnBinding[] {
  const candidates = columns.filter((c) => c.target === "field:hazard");
  if (candidates.length < 2) return columns;
  const grid = gridOf(extract);
  const fillOf = (col: string) => {
    const texts: string[] = [];
    for (let row = dataStartRow; row <= dataEndRow; row++) {
      const text = cellText(grid.get(row)?.get(col)?.raw);
      if (text) texts.push(text);
    }
    return { filled: texts.length, meanLength: texts.length ? texts.reduce((sum, t) => sum + t.length, 0) / texts.length : 0 };
  };
  const beats = (a: { filled: number; meanLength: number }, b: { filled: number; meanLength: number }) => {
    const most = Math.max(a.filled, b.filled);
    const similar = most === 0 || Math.abs(a.filled - b.filled) <= most * 0.2;
    return similar ? a.meanLength > b.meanLength : a.filled > b.filled;
  };
  let chosen = candidates[0];
  let best = fillOf(chosen.col);
  for (const c of candidates.slice(1)) {
    const fill = fillOf(c.col);
    if (beats(fill, best)) {
      chosen = c;
      best = fill;
    }
  }
  return columns.map((c) => (c.target === "field:hazard" && c !== chosen ? { ...c, target: "unbound" } : c));
}

/**
 * 허용 여부 열은 본 표(위험요인 열에서 머리글이 빈 열 없이 이어지는 범위) 안에서만 받는다.
 * 빈 열로 떨어진 오른쪽 판정 기준표(「점수 | 등급 | 허용 여부」)의 열을 묶으면 평가 행마다 같은 행 기준표 글자가 허용 여부로 실린다.
 */
function besideTableAcceptable(columns: ColumnBinding[]): ColumnBinding[] {
  const hazard = columns.findIndex((c) => c.target === "field:hazard");
  if (hazard === -1) return columns;
  let from = hazard;
  let to = hazard;
  while (from > 0 && columns[from - 1].header !== "") from--;
  while (to < columns.length - 1 && columns[to + 1].header !== "") to++;
  return columns.map((c, i) => (c.target === "acceptable" && (i < from || i > to) ? { ...c, target: "unbound" } : c));
}

/** 머리행을 사람이 바꿨을 때 열 머리·후보를 다시 만든다 */
export function bindingForHeaderRows(sheet: SheetInfoLite, extract: ExtractXlsxRowsResult, headerRows: number[]): SheetBinding & { score: number } {
  const lastCol = lastColumn(sheet, extract);
  const headers = columnHeaders(extract, headerRows, lastCol);
  const dataStartRow = headerRows[headerRows.length - 1] + 1;
  const suggested = besideTableAcceptable(Object.entries(headers).map(([col, header]) => ({ col, header, target: suggestTarget(header) })));
  // 표 폭에서 되쓰기 ID 열(인쇄 범위 밖 오른쪽)은 뺀다 — 내려받은 파일을 다시 올려도 처음 올린 파일과 같은 행을 고른다
  const titled = suggested.filter((c) => c.header !== "" && c.target !== "hazard_id");
  const shape: TableShape = {
    firstCol: titled[0]?.col ?? "A",
    lastCol: titled[titled.length - 1]?.col ?? lastCol,
    hazardCols: suggested.filter((c) => c.target === "field:hazard").map((c) => c.col),
    scaleCols: suggested.filter((c) => c.target === "scale:likelihood" || c.target === "scale:severity" || c.target === "scale:riskLevel").map((c) => c.col)
  };
  const dataEndRow = dataEndRowOf(sheet, extract, dataStartRow, shape);
  const columns = keepCheckGroup(dedupeTargets(preferSentenceHazard(suggested, extract, dataStartRow, dataEndRow)));
  const idColumn = columns.find((c) => c.target === "hazard_id")?.col ?? null;
  const score = columns.filter((c) => c.target.startsWith("field:") || c.target.startsWith("scale:")).length;
  return {
    sheet: sheet.name,
    headerRows,
    dataStartRow,
    dataEndRow,
    columns,
    idColumn,
    score
  };
}

// ── 검증 ────────────────────────────────────────────────────

export function validateSheetBinding(binding: SheetBinding): string[] {
  const errors: string[] = [];
  const rows = binding.headerRows;
  if (rows.length === 0 || rows.length > 5) errors.push("머리행은 1~5행이어야 한다");
  if (rows.some((r, i) => !Number.isInteger(r) || r < 1 || (i > 0 && r !== rows[i - 1] + 1))) errors.push("머리행은 이어진 행이어야 한다");
  const lastHeader = rows[rows.length - 1] ?? 0;
  if (!Number.isInteger(binding.dataStartRow) || binding.dataStartRow <= lastHeader) errors.push("자료 시작 행은 머리행 아래여야 한다");
  if (!Number.isInteger(binding.dataEndRow) || binding.dataEndRow < binding.dataStartRow) errors.push("자료 끝 행은 자료 시작 행 이상이어야 한다");
  const seen = new Map<string, string>();
  for (const column of binding.columns) {
    if (!/^[A-Z]{1,3}$/u.test(column.col)) errors.push(`열 문자가 아니다: ${column.col}`);
    if (!TARGET_KEYS.includes(column.target)) errors.push(`알 수 없는 평가표 칸: ${column.target}`);
    const unique = column.target.startsWith("field:") || column.target.startsWith("scale:") || column.target === "hazard_id" || column.target === "acceptable";
    if (unique && seen.has(column.target)) errors.push(`같은 평가표 칸(${column.target})이 두 열(${seen.get(column.target)}·${column.col})에 있다`);
    if (unique) seen.set(column.target, column.col);
  }
  if (binding.columns.filter((c) => c.target === "field:hazard").length !== 1) errors.push("위험요인(유해·위험요인) 열이 정확히 하나 있어야 한다");
  const checks = binding.columns.filter((c) => c.target === "check");
  if (checks.length === 1) errors.push("체크 열(적정·보완 등)은 둘 이상 묶어야 한다");
  if (checks.length > 0 && seen.has("scale:riskLevel")) errors.push("체크 열과 위험성 열을 같이 묶을 수 없다(결과 칸이 둘이 된다)");
  if (new Set(checks.map((c) => checkLabel(c.header))).size !== checks.length || checks.some((c) => checkLabel(c.header) === "")) errors.push("체크 열 머리글은 서로 다르고 비어 있지 않아야 한다");
  const idCol = binding.columns.find((c) => c.target === "hazard_id")?.col ?? null;
  if (idCol !== binding.idColumn) errors.push("ID 열 표시가 열 바인딩과 다르다");
  return errors;
}

// ── 행 분류 ─────────────────────────────────────────────────

export type RowIssue = { row: number; reason: string };
export type RowClassification = {
  aboveHeader: number[];
  header: number[];
  adopted: number[];
  excluded: RowIssue[];
  unresolved: RowIssue[];
  outside: RowIssue[];
};

function isBlank(raw: XlsxRaw | undefined): boolean {
  return raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "");
}

function hazardColumn(binding: SheetBinding): string | null {
  return binding.columns.find((c) => c.target === "field:hazard")?.col ?? null;
}

/**
 * 위험요인 열과 위험성 열을 한 칸으로 덮는 가로 병합이 지나는 행 = 공정 구획 제목(「■ 2공정 용접」). 평가 행은 위험요인과 점수를 합치지 않는다
 */
function sectionTitleRows(binding: SheetBinding, hazardCol: string | null, merges: readonly string[]): Set<number> {
  const rows = new Set<number>();
  if (hazardCol === null) return rows;
  const scaleCols = binding.columns.filter((c) => c.target.startsWith("scale:")).map((c) => colToNumber(c.col));
  const hazard = colToNumber(hazardCol);
  for (const m of merges.map(mergeBounds)) {
    if (!m) continue;
    const from = colToNumber(m.from.col);
    const to = colToNumber(m.to.col);
    if (from > hazard || to < hazard || !scaleCols.some((c) => from <= c && c <= to)) continue;
    for (let r = m.from.row; r <= m.to.row; r++) rows.add(r);
  }
  return rows;
}

/** 1행부터 lastRow 까지 모든 행을 한 분류에 넣는다. extract 에 없는 행 = 엔진이 건너뛴 완전 빈 행. merges = 시트 병합(구획 제목 행 제외에 쓴다) */
export function classifyRows(extract: ExtractXlsxRowsResult, binding: SheetBinding, lastRow: number, merges: readonly string[] = [], excludedRows: readonly number[] = []): RowClassification {
  const grid = gridOf(extract);
  const excluded = new Set(excludedRows);
  const hazardCol = hazardColumn(binding);
  const titles = sectionTitleRows(binding, hazardCol, merges);
  const firstHeader = binding.headerRows[0];
  const lastHeader = binding.headerRows[binding.headerRows.length - 1];
  const out: RowClassification = { aboveHeader: [], header: [], adopted: [], excluded: [], unresolved: [], outside: [] };
  for (let row = 1; row <= lastRow; row++) {
    if (row < firstHeader) out.aboveHeader.push(row);
    else if (row <= lastHeader) out.header.push(row);
    else if (row < binding.dataStartRow) out.outside.push({ row, reason: "머리행과 자료 사이" });
    else if (!grid.has(row)) out.excluded.push({ row, reason: "빈 행" });
    else if (row > binding.dataEndRow) out.outside.push({ row, reason: "자료 영역 밖" });
    else if (excluded.has(row)) out.excluded.push({ row, reason: "직접 제외한 행" });
    else if (titles.has(row)) out.excluded.push({ row, reason: "구획 제목 행" });
    else if (hazardCol === null || isBlank(grid.get(row)?.get(hazardCol)?.raw)) out.unresolved.push({ row, reason: "위험요인 문장 없음" });
    else out.adopted.push(row);
  }
  return out;
}

// ── 행 초안 ─────────────────────────────────────────────────

export type CellOriginal = { raw: XlsxRaw; formula?: string; mergedFrom?: string };
export type ScaleValues = Record<ScaleAxis, XlsxRaw>;

export type RowDraft = {
  anchor: { fileSha256: string; sheet: string; row: number; cell: string };
  fields: Partial<Record<LedgerField, string>>;
  scale: ScaleValues;
  /** 열 문자 → 원값('clear'·ID 열 제외, 미바인딩 열 포함) */
  cells: Record<string, CellOriginal>;
  hazardIdInFile: string | null;
  /** 허용 여부 열(target acceptable) 값. 묶인 열이 없거나 읽지 못하면 unknown */
  acceptable: RiskV0Acceptable;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * 허용 여부 칸 글자 → 원장 값. 체크 칸 표기(☐허용 ☑불가)는 체크된 낱말로 먼저 읽는다(readCheckbox — 못 가르면 unknown).
 * 불가를 가장 먼저 본다(「허용 불가(조건부 작업중지)」·「조건부 허용 불가」는 불가 — 조건부 작업 = 허용 불가인 채 작업).
 * 조건부는 칸 전체가 「조건부(허용)(가능)」일 때만. 빈 칸·모르는 낱말은 unknown(짐작해 정하지 않는다 — 허용 여부는 사람이 정한다, 고시 제11조②)
 */
const CHECK_GLYPH = /[☑■▣✔✓□☐]/u;

export function parseAcceptable(raw: XlsxRaw | undefined): RiskV0Acceptable {
  const read = readCheckbox(raw ?? null);
  if (typeof read !== "string") return "unknown";
  const text = read.replace(/\s+/gu, "");
  // 체크 칸을 가르지 못한 글자(낱말 띄어쓰기로 칸 수가 안 맞음·한 칸뿐)는 짐작하지 않는다
  if (!text || CHECK_GLYPH.test(text)) return "unknown";
  // 「불가(Ⅳ)」·「X (불가)」는 불가. 「판단 불가」·「불가피」·「불가 아님」은 허용 판정이 아니다
  if (/(?<!판단)불가(?!피|아님)|허용안됨/u.test(text) || /^[X×✕✗]$/u.test(text)) return "unacceptable";
  if (/^조건부(허용)?(가능)?$/u.test(text)) return "conditional";
  if (/^(허용)?가능$|^허용$|^[O○◯]$/u.test(text)) return "acceptable";
  return "unknown";
}

function original(cell: ExtractedXlsxCell | undefined): CellOriginal {
  if (!cell) return { raw: null };
  const out: CellOriginal = { raw: cell.raw };
  if (cell.formula !== undefined) out.formula = cell.formula;
  if (cell.mergedFrom !== undefined) out.mergedFrom = cell.mergedFrom;
  return out;
}

export function buildRowDrafts(
  extract: ExtractXlsxRowsResult,
  binding: SheetBinding,
  meta: { fileSha256: string; adoptedRows: readonly number[] }
): RowDraft[] {
  if (!isSha256(meta.fileSha256)) throw new Error("fileSha256 은 64자 소문자 16진수여야 한다");
  const grid = gridOf(extract);
  const hazardCol = hazardColumn(binding);
  if (!hazardCol) throw new Error("위험요인 열이 없다");
  return meta.adoptedRows.map((row) => {
    const byCol = grid.get(row);
    if (!byCol) throw new Error(`${row}행이 추출 결과에 없다`);
    const draft: RowDraft = {
      anchor: { fileSha256: meta.fileSha256, sheet: binding.sheet, row, cell: `${hazardCol}${row}` },
      fields: {},
      scale: { likelihood: null, severity: null, riskLevel: null, residualLikelihood: null, residualSeverity: null, residualRiskLevel: null },
      cells: {},
      hazardIdInFile: null,
      acceptable: "unknown"
    };
    for (const column of binding.columns) {
      const cell = byCol.get(column.col);
      if (column.target === "clear") continue;
      if (column.target === "acceptable") draft.acceptable = parseAcceptable(cell?.raw);
      if (column.target === "hazard_id") {
        const value = typeof cell?.raw === "string" ? cell.raw.trim().toLowerCase() : "";
        draft.hazardIdInFile = UUID_PATTERN.test(value) ? value : null;
        continue;
      }
      draft.cells[column.col] = original(cell);
      if (column.target.startsWith("field:")) {
        draft.fields[column.target.slice("field:".length) as LedgerField] = isBlank(cell?.raw) ? "" : String(cell?.raw);
      } else if (column.target.startsWith("scale:")) {
        // 체크 칸 표기(☑□□ 상 중 하)는 체크된 낱말로 읽는다 — 아무것도 체크 안 됐으면 빈 칸. 원문은 cells 에 그대로 남는다
        draft.scale[column.target.slice("scale:".length) as ScaleAxis] = readCheckbox(cell?.raw ?? null);
      }
    }
    splitCombinedCells(draft, binding);
    return draft;
  });
}

const PHASE_AXES = [
  { level: "riskLevel", likelihood: "likelihood", severity: "severity" },
  { level: "residualRiskLevel", likelihood: "residualLikelihood", severity: "residualSeverity" }
] as const;

/**
 * 한 칸에 여러 값을 적은 서식을 원장 칸으로 나눈다(multi-value). 바인딩된 칸의 원값은 바꾸지 않고, 따로 묶인 열이 없는 빈 칸만 채운다.
 *   · 위험성 칸 「1 · 4 · 4」·「5 × 2 = 10\n높은 위험」 → 가능성·중대성(위험성 칸은 원문 그대로 — 점검 RQ-R12 가 나눠 견준다)
 *   · 담당 또는 기한 칸 「물류반장\n11. 30.」 → 담당·기한
 *   · 체크 열 √ → 위험성(결과) 칸 = 체크된 열 머리글
 */
function splitCombinedCells(draft: RowDraft, binding: SheetBinding): void {
  const bound = new Set(binding.columns.map((c) => c.target));
  for (const axes of PHASE_AXES) {
    const parsed = splitPhaseCell(draft.scale[axes.level]);
    if (!parsed) continue;
    if (!bound.has(`scale:${axes.likelihood}`) && isBlank(draft.scale[axes.likelihood])) draft.scale[axes.likelihood] = parsed.likelihood;
    if (!bound.has(`scale:${axes.severity}`) && isBlank(draft.scale[axes.severity])) draft.scale[axes.severity] = parsed.severity;
  }
  const ownerBound = bound.has("field:owner");
  const dueBound = bound.has("field:due");
  if (ownerBound !== dueBound) {
    const split = splitOwnerDue(ownerBound ? draft.fields.owner : draft.fields.due);
    if (split) {
      draft.fields.owner = split.owner;
      draft.fields.due = split.due;
    }
  }
  const checks = binding.columns.filter((c) => c.target === "check");
  if (checks.length >= 2 && !bound.has("scale:riskLevel")) {
    draft.scale.riskLevel = mergeCheckColumns(checks.map((c) => ({ label: checkLabel(c.header), raw: draft.cells[c.col]?.raw ?? null })));
  }
}
