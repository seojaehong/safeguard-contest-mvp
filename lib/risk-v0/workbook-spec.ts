import { CONTROL_STAGE_LABELS } from "@/lib/risk-v0/action-status";
// 위험성평가 v0 표준 서식 사양 — k-labor make_xlsx_from_spec_bytes 에 넘길 spec(JSON)만 만든다(사양 §3).
// 파일은 여기서 만들지 않는다. 원값(raw)은 글자 그대로, 허용 가능 여부는 사람이 정한 값만 싣는다.
import type { FillValue, MeetingStatus, XlsxSpec, XlsxSpecColumn, XlsxSpecSheet } from "@/lib/risk-v0/office-contract";
import { anchorText, type RiskV0Acceptable, type RiskV0Row } from "@/lib/risk-v0/row";
import { QUALITY_RULE_IDS } from "@/lib/risk-v0/quality";
import { BUILTIN_SPECS, gradeFor, type ScaleSpec } from "@/lib/risk-v0/scale-spec";
import { SCALE_IDS, getScale, isScaleId, type ScaleId } from "@/lib/risk-v0/scale-registry";

import { V0_SHEET_NAMES } from "./sheet-binding";
export { V0_SHEET_NAMES };

export type V0WorkbookMeta = {
  siteName: string;
  cycle: string;
  /** 데이터 기준시점 */
  basisAt: string;
  status: MeetingStatus;
  assessmentType?: string;
  period?: string;
  personInCharge?: string;
  participation?: XlsxSpecSheet["rows"];
  sharing?: XlsxSpecSheet["rows"];
  meetings?: XlsxSpecSheet["rows"];
};

type WorkbookRow = RiskV0Row & { acceptanceCondition?: string; scaleSpec?: ScaleSpec };

const ACCEPTABLE_LABELS: Readonly<Record<RiskV0Acceptable, string>> = {
  acceptable: "허용 가능",
  unacceptable: "허용 불가",
  conditional: "조건부 허용",
  unknown: "미정"
};

const RAW_KEY_LABELS: Readonly<Record<string, string>> = {
  likelihood: "가능성(빈도)",
  severity: "중대성(강도)",
  riskLevel: "위험성 수준",
  level: "판단 단계",
  result: "결과"
};

/** 척도 등록부 표(사양 §1)의 등급 규칙 설명. */
const SCALE_RULE_TEXT: Readonly<Record<ScaleId, string>> = {
  checklist_v1: "등급 없음(원값 적정·보완·해당없음·적합·부적합이 결과)",
  three_level_v1: "등급 = 원값(상·중·하 — 고·빨강은 상, 노랑은 중, 저·초록은 하로 읽음)",
  kosha_3x3_v1: "곱 6~9 높음 · 3~4 보통 · 1~2 낮음",
  safeclaw_5x5: "기존 생성기 규칙(곱 10 이상 상 · 5 이상 중 · 그 외 하)",
  kras_5x4: "곱 16~20 매우높음 · 15 높음 · 9~12 약간높음 · 8 보통 · 4~6 낮음 · 1~3 매우낮음(KOSHA GUIDE X-14-2014 표4 후보 — 원문 대조 전)",
  direct_v1: "값 없음(허용 가능 여부만)",
  chem_4x4: "곱(노출 수준 × 유해성) 12~16 매우 높음 · 5~11 높음 · 3~4 보통 · 1~2 낮음"
};

// 법령 문구 — 2026-11-23 법제처 API 원문 대조. 사업장 위험성평가에 관한 지침(고용노동부고시 제2026-73호,
// 2026-11-04 전부개정) · 산업안전보건법 시행규칙(시행 2026-08-01) 제37조의2~4. 원문을 바꿔 적지 않는다.

/** 고시 제6조① 근로자 참여 단계 1~4호(원문). 원장 ra_participation.stage 4종과 같은 순서. */
export const PARTICIPATION_STEPS = [
  "유해ㆍ위험 요인 파악",
  "위험성 결정",
  "개선대책 수립",
  "개선대책 이행 후 위험성이 허용 가능한 수준이 되었는지 확인"
] as const;

/** 시행규칙 제37조의2① 참여 방법 — 사업장 순회 점검(기본) + 각 호. 원장 ra_participation.method 4종. */
export const PARTICIPATION_METHODS = ["사업장 순회 점검", "설문조사", "면담", "그 밖에 의견 수렴 방법"] as const;

/** 시행규칙 제37조의3 공유 내용 1·2호(원문). 원장 ra_sharing.timing before/after. */
export const SHARING_ITEMS = [
  "위험성평가 실시 전: 위험성평가 실시 일정",
  "위험성평가 실시 후: 파악한 유해ㆍ위험 요인, 위험성 수준 결정 결과, 개선대책 수립 내용 및 이행 결과"
] as const;

/** 고시 제17조① 공유 방법 1~7호(원문). 원장 ra_sharing.method 7종과 같은 순서. */
export const SHARING_METHODS = [
  "법 제29조에 따른 안전보건교육",
  "설명회 개최",
  "사업장 게시",
  "문서 전달",
  "작업 전 안전점검회의 등 정기적인 회의",
  "전자적인 방법을 통한 전달",
  "그 밖에 입증 가능한 명시적인 방법"
] as const;

/** 시행규칙 제37조의4①(기록 항목 1~3호)·②(3년 보존), 고시 제21조①(보존 기산). */
export const RECORD_ITEMS =
  "시행규칙 제37조의4① 1. 위험성평가 실시 시기 및 담당자 2. 위험성평가에 참여한 근로자 및 근로자대표 3. 제37조의3제2호에 따른 사항";
export const RETENTION_TEXT =
  "시행규칙 제37조의4② 3년간 보존 — 고시 제21조① 실시 시기별 위험성평가의 개선대책 수립을 완료한 다음 날부터 기산";

/** 유효성 목록을 걸어 둘 자료 행 수(빈 행에 새로 적는 경우 포함). */
const VALIDATION_MIN_ROWS = 200;

const PRINT = { orientation: "landscape", paper: "A4", fitToWidth: 1, footer: "page" } as const;
const GRADE_TONES: XlsxSpecColumn["tones"] = {
  상: "red", 중: "amber", 하: "green", 미정: "gray",
  "매우 높음": "red", 매우높음: "red", 높음: "red", 약간높음: "amber",
  보통: "amber", 낮음: "green", 매우낮음: "green"
};
const PLAN_COLUMNS: XlsxSpecColumn[] = [
  { key: "owner", header: "담당", width: 10, align: "center", wrap: true },
  { key: "due", header: "예정일", width: 12, align: "center", wrap: true },
  { key: "completedDate", header: "완료일", width: 12, align: "center", wrap: true }
];
/** 머리글이 「개선 후 / 위험성」으로 나뉘는 너비. 넓거나 좁으면 낱말 중간에서 끊긴다 */
const RESIDUAL_WIDTH = 8;
const EMPTY_RECORD_NOTE = "기록이 없으면 손으로 적어 보관하세요.";

function workbookGrade({ scaleId, scaleSpec, raw }: WorkbookRow): string | null {
  const spec = scaleSpec ?? (isScaleId(scaleId) ? BUILTIN_SPECS[scaleId] : undefined);
  if (!spec) return null;
  return gradeFor(spec, { likelihood: raw.likelihood, severity: raw.severity, level: raw.level ?? raw.riskLevel });
}

function riskSummary(grades: readonly (string | null)[]): string {
  const counts = new Map([["상", 0], ["중", 0], ["하", 0]]);
  let missing = 0;
  for (const grade of grades) {
    if (grade == null) missing++;
    else counts.set(grade, (counts.get(grade) ?? 0) + 1);
  }
  if (missing) counts.set("미정", (counts.get("미정") ?? 0) + missing);
  return [`전체 ${grades.length}건`, ...Array.from(counts, ([label, n]) => `${label} ${n}`)].join(" · ");
}

function columnLetter(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** 원값을 서식 칸 값으로. 문자열·숫자·참거짓은 그대로, 그 밖은 JSON 글자로. */
function toFillValue(value: unknown): FillValue | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return JSON.stringify(value);
}

/** 점수로 적힌 글자는 숫자로. 되돌렸을 때 글자가 달라지는 값("03")은 그대로 둔다 */
function scoreValue(value: unknown): FillValue | undefined {
  return typeof value === "string" && /^\d{1,6}(\.\d{1,3})?$/u.test(value) && String(Number(value)) === value ? Number(value) : toFillValue(value);
}

function yesNo(value: boolean | null): FillValue {
  return value === null ? null : value ? "예" : "아니오";
}

function headerRowNumber(sheet: XlsxSpecSheet): number {
  return (sheet.title ? 1 : 0) + (sheet.info?.length ?? 0) + (sheet.headerRows?.length ?? 0)
    + (sheet.columns.some(c => c.group) ? 2 : 1);
}

function finishSheet(base: XlsxSpecSheet): XlsxSpecSheet {
  const head = headerRowNumber(base);
  const start = base.columns.some(c => c.group) ? head - 1 : head;
  return { ...base, style: "report", theme: "water", print: { ...PRINT, printTitlesRows: `${start}:${head}` } };
}

function hasValue(value: unknown): boolean {
  return value != null && value !== "";
}

// Project both columns and cells. Older workers reject row keys without a column.
function compactSheet(base: XlsxSpecSheet, keep: string[] = []): XlsxSpecSheet {
  const rows = base.rows ?? [];
  const columns = base.columns.filter(c => keep.includes(c.key) || rows.some(r => hasValue(r[c.key])));
  return finishSheet({
    ...base, columns,
    rows: rows.map(row => Object.fromEntries(columns.map(({ key }) => [key, row[key]])))
  });
}

/** 여러 행의 raw 키를 처음 나온 순서대로(척도 rawKeys 먼저). */
function rawKeysOf(sources: ReadonlyArray<{ scaleId: ScaleId; raw: Readonly<Record<string, unknown>> | undefined }>): string[] {
  const keys: string[] = [];
  const add = (k: string) => {
    if (!keys.includes(k)) keys.push(k);
  };
  for (const s of sources) {
    if (!s.raw) continue;
    for (const k of getScale(s.scaleId)?.rawKeys ?? []) if (hasValue(s.raw[k])) add(k);
    for (const k of Object.keys(s.raw)) if (hasValue(s.raw[k])) add(k);
  }
  return keys;
}

function listValidation(
  columns: XlsxSpecColumn[],
  key: string,
  list: string[],
  dataStart: number,
  rowCount: number
): { range: string; list: string[] } {
  const letter = columnLetter(columns.findIndex((c) => c.key === key));
  const end = dataStart + Math.max(rowCount, VALIDATION_MIN_ROWS) - 1;
  return { range: `${letter}${dataStart}:${letter}${end}`, list };
}

function coverSheet(meta: V0WorkbookMeta, grades: readonly (string | null)[]): XlsxSpecSheet {
  return finishSheet({
    name: V0_SHEET_NAMES[0],
    title: "위험성평가표",
    info: [
      { label: "사업장", value: meta.siteName },
      { label: "평가 이름", value: meta.cycle },
      { label: "실시 기간", value: meta.period ?? "" },
      { label: "평가 담당자", value: meta.personInCharge ?? "" },
      { label: "평가 종류", value: meta.assessmentType ?? "" },
      { label: "작성 기준일", value: meta.basisAt },
      { label: "상태", value: meta.status.label === "확정" ? `확정 v${meta.status.version}` : "초안 — 확정 전" },
      { label: "위험 수", value: riskSummary(grades) }
    ],
    notes: [`기록 항목 — ${RECORD_ITEMS}`, `보존 — ${RETENTION_TEXT}`],
    rowHeight: 60,
    columns: [
      { key: "author", header: "작성 담당자", width: 26 },
      { key: "reviewer", header: "검토자", width: 26 },
      { key: "workerRep", header: "근로자대표", width: 26 },
      { key: "approver", header: "승인자", width: 26 }
    ],
    // 서명 칸 — 값을 넣지 않는다(원본 서명·도장은 다시 쓰지 않는다).
    rows: [{ author: null, reviewer: null, workerRep: null, approver: null },
      Object.fromEntries(["author", "reviewer", "workerRep", "approver"].map(key => [key, "날짜:"]))]
  });
}

function customRule(spec: ScaleSpec): string {
  if (spec.formula === "matrix" && spec.matrix) {
    return Object.entries(spec.matrix).map(([l, cells]) =>
      `가능성 ${l} → ${Object.entries(cells).map(([s, grade]) => `중대성 ${s} (${grade})`).join(" · ")}`
    ).join("\n");
  }
  if (spec.formula === "product" || spec.formula === "sum") {
    const bands = spec.bands.map(b => `${b.min}~${b.max} ${b.grade}`);
    return [spec.formula === "product" ? "가능성 × 중대성" : "가능성 + 중대성", ...bands].join(" · ");
  }
  return spec.axes.find(a => a.key === "riskLevel")?.values.join(" · ") || "등급 규칙 미등록";
}

function criteriaSheet(rows: readonly WorkbookRow[]): XlsxSpecSheet {
  const custom = new Map<string, ScaleSpec>();
  for (const { scaleSpec } of rows) {
    if (scaleSpec && !isScaleId(scaleSpec.key)) custom.set(scaleSpec.key, scaleSpec);
  }
  const used = SCALE_IDS.filter((id) => rows.some((r) => r.scaleId === id));
  return finishSheet({
    name: V0_SHEET_NAMES[1],
    title: "판단기준·허용수준",
    columns: [
      { key: "method", header: "방법", width: 18, wrap: true },
      { key: "rule", header: "등급 규칙", width: 40, wrap: true },
      { key: "verification", header: "규칙 검증", width: 12 },
      { key: "acceptableLevel", header: "허용 가능 위험성 수준(사람 기입)", width: 30, wrap: true }
    ],
    rows: [
      ...used.map(id => ({
        method: getScale(id)?.method ?? "",
        rule: SCALE_RULE_TEXT[id],
        verification: getScale(id)?.needsVerification ? "미검증" : "확인",
        acceptableLevel: null
      })),
      ...Array.from(custom.values(), spec => ({
        method: [...new Set([spec.name, spec.method].filter(Boolean))].join(" · "), rule: customRule(spec), verification: "직접 등록", acceptableLevel: null
      }))
    ]
  });
}

function surveySheet(rows: readonly RiskV0Row[]): XlsxSpecSheet {
  return compactSheet({
    name: V0_SHEET_NAMES[2],
    title: "사전조사·유해위험요인 파악",
    columns: [
      { key: "number", header: "번호", width: 7, align: "center" },
      { key: "location", header: "장소", width: 14, wrap: true },
      { key: "process", header: "공정", width: 14, wrap: true },
      { key: "task", header: "작업", width: 16, wrap: true },
      { key: "equipment", header: "설비·물질", width: 14, wrap: true },
      { key: "hazardCategory", header: "유해위험요인 분류", width: 14, wrap: true },
      { key: "cause", header: "원인", width: 20, wrap: true },
      { key: "accidentType", header: "재해형태", width: 12, wrap: true },
      { key: "hazard", header: "위험한 상황과 결과", width: 36, wrap: true },
      { key: "identificationMethod", header: "파악 방법", width: 14, wrap: true },
      { key: "workerReported", header: "근로자 제보", width: 10 }
    ],
    rows: rows.map((r, index) => ({
      number: index + 1,
      location: r.location,
      process: r.process,
      task: r.task,
      equipment: r.equipment,
      hazardCategory: r.hazardCategory,
      cause: r.cause,
      accidentType: r.accidentType,
      hazard: r.hazard,
      identificationMethod: r.identificationMethod,
      workerReported: yesNo(r.workerReported)
    }))
  }, ["number"]);
}

function assessmentSheet(rows: readonly WorkbookRow[], grades: readonly (string | null)[], rawKeyLabel: (key: string) => string): XlsxSpecSheet {
  const rawKeys = rawKeysOf(rows);
  // Use an unambiguous source heading without changing how external "결과" columns are read.
  const levelKeys = rawKeys.filter(k => k === "riskLevel" || k === "level" || k === "result");
  function sourceHeader(key: string): string {
    if (levelKeys.length === 1 && key === "level") return "위험성 수준";
    if (levelKeys.length === 1 && key === "result") return "위험성 확인 결과";
    return rawKeyLabel(key);
  }
  const methods = rows.map(r => getScale(r.scaleId)?.method ?? r.scaleSpec?.name ?? r.method);
  const commonMethod = methods[0] && methods.every(m => m === methods[0]) ? methods[0] : null;
  const merged = rawKeys.length === 1 && rows.every((r, i) => {
    const value = r.raw[rawKeys[0]];
    return hasValue(value) ? value === grades[i] && ["상", "중", "하"].includes(String(value)) : grades[i] == null;
  });
  // 아직 아무 줄도 위험성을 정하지 않았어도 적을 칸은 있어야 한다
  const blank = rawKeys.length === 0 && grades.every(grade => grade == null);
  // 개선한 뒤 적는 칸이다. 비어 있어도 둔다(안내서 서식에 이 칸이 없는 체크리스트·핵심요인 기술법만 제외)
  const levelled = rows.length === 0 || rows.some(r => r.scaleId !== "checklist_v1" && r.scaleId !== "direct_v1");
  const group = "현재 위험성";
  const columns: XlsxSpecColumn[] = [
    { key: "number", header: "번호", width: 6, align: "center" },
    { key: "process", header: "공정", width: 14, wrap: true, group: "작업" },
    { key: "task", header: "작업", width: 16, wrap: true, group: "작업" },
    { key: "hazard", header: "위험한 상황과 결과", width: 29, wrap: true },
    { key: "currentControls", header: "현재 안전조치", width: 19, wrap: true },
    { key: "method", header: "방법", width: 14, wrap: true, group },
    ...(merged ? [] : rawKeys.map(k => ({
      key: `raw:${k}`, header: sourceHeader(k), width: 12, wrap: true, align: "center" as const, group
    }))),
    { key: "grade", header: merged || blank ? "위험성" : "등급(참고)", width: merged || blank ? 9 : 12, align: "center", wrap: true, group, tones: GRADE_TONES },
    { key: "acceptable", header: "허용 가능 여부", width: 12, align: "center", wrap: true, group },
    { key: "controlMeasure", header: "개선대책", width: 29, wrap: true },
    ...PLAN_COLUMNS.map(c => ({ ...c, group: "개선 계획" })),
    { key: "residualLevel", header: "개선 후 위험성", width: RESIDUAL_WIDTH, align: "center", wrap: true, group: "개선 계획", tones: GRADE_TONES },
    { key: "location", header: "장소", width: 12, wrap: true },
    { key: "controlStage", header: "대책 단계", width: 12, wrap: true },
    { key: "legalRequirement", header: "법령 사항", width: 16, wrap: true },
    { key: "interimMeasure", header: "잠정조치", width: 20, wrap: true },
    { key: "acceptanceCondition", header: "허용 조건", width: 20, wrap: true },
    { key: "sourceAnchor", header: "원문 위치", width: 20, wrap: true }
  ];
  const sheet = compactSheet({
    name: V0_SHEET_NAMES[3], title: "위험성평가표", columns,
    info: [{ label: "위험 수", value: riskSummary(grades) }, ...(commonMethod ? [{ label: "방법", value: commonMethod }] : [])],
    rows: rows.map((r, i) => ({
      number: i + 1,
      process: r.process,
      task: r.task,
      hazard: r.hazard,
      currentControls: r.currentControls,
      method: commonMethod ? null : methods[i],
      ...Object.fromEntries(rawKeys.map(k => [`raw:${k}`, scoreValue(r.raw[k])])),
      grade: grades[i],
      acceptable: ACCEPTABLE_LABELS[r.acceptable],
      controlMeasure: r.controlMeasure,
      owner: r.owner,
      due: r.due,
      completedDate: r.completedDate,
      residualLevel: levelled ? scoreValue(r.residualRaw?.riskLevel ?? r.residualRaw?.level) : null,
      location: r.location,
      controlStage: r.controlStage ? CONTROL_STAGE_LABELS[r.controlStage] : null,
      legalRequirement: r.legalRequirement,
      interimMeasure: r.interimMeasure,
      acceptanceCondition: r.acceptable === "conditional" ? r.acceptanceCondition ?? null : null,
      sourceAnchor: r.sourceAnchor ? anchorText(r.sourceAnchor) : null
    }))
  }, ["number", "hazard", "currentControls", "acceptable", "controlMeasure", ...(blank ? ["grade"] : []), ...PLAN_COLUMNS.map(c => c.key), ...(levelled ? ["residualLevel"] : [])]);
  const dataStart = headerRowNumber(sheet) + 1;
  const width = sheet.columns.reduce((sum, c) => sum + (c.width ?? 9), 0);
  if (width > 170) {
    const fixed = sheet.columns.some(c => c.key === "residualLevel") ? RESIDUAL_WIDTH : 0;
    for (const column of sheet.columns) {
      if (column.key !== "residualLevel") column.width = Math.floor((column.width ?? 9) * (170 - fixed) / (width - fixed));
    }
  }
  const lists: [string, string[]][] = [
    ["acceptable", Object.values(ACCEPTABLE_LABELS)],
    ["method", SCALE_IDS.flatMap(id => getScale(id)?.method ?? [])],
    ["controlStage", Object.values(CONTROL_STAGE_LABELS)]
  ];
  sheet.freeze = `B${dataStart}`;
  sheet.validations = lists.filter(([key]) => sheet.columns.some(c => c.key === key))
    .map(([key, list]) => listValidation(sheet.columns, key, list, dataStart, rows.length));
  return sheet;
}

function actionSheet(rows: readonly RiskV0Row[], rawKeyLabel: (key: string) => string): XlsxSpecSheet {
  const residualKeys = rawKeysOf(rows.map((r) => ({ scaleId: r.scaleId, raw: r.residualRaw })));
  return compactSheet({
    name: V0_SHEET_NAMES[4],
    title: "개선대책 실행",
    columns: [
      { key: "number", header: "번호", width: 7, align: "center" },
      { key: "controlMeasure", header: "개선대책", width: 32, wrap: true },
      { key: "controlStage", header: "대책 단계", width: 12, wrap: true },
      ...PLAN_COLUMNS.map(c => c.key === "owner" ? c : { ...c, header: `개선 ${c.header}` }),
      ...residualKeys.map((k) => ({ key: `residual:${k}`, header: residualKeys.length === 1 && (k === "level" || k === "riskLevel") ? "개선 후 위험성" : `개선 후 ${rawKeyLabel(k)}`, width: 12, wrap: true })),
      { key: "verificationChecker", header: "확인자", width: 12, wrap: true },
      { key: "verificationDate", header: "확인 일자", width: 12 },
      { key: "workerRepConfirmed", header: "근로자대표 확인", width: 12 }
    ],
    rows: rows.map((r, index) => {
      const out: Record<string, FillValue | undefined> = {
        number: index + 1,
        controlMeasure: r.controlMeasure,
        controlStage: r.controlStage ? CONTROL_STAGE_LABELS[r.controlStage] : null,
        owner: r.owner,
        due: r.due,
        completedDate: r.completedDate,
        verificationChecker: r.verificationChecker,
        verificationDate: r.verificationDate,
        workerRepConfirmed: yesNo(r.workerRepConfirmed)
      };
      for (const k of residualKeys) out[`residual:${k}`] = scoreValue(r.residualRaw?.[k]);
      return out;
    })
  }, ["number", ...PLAN_COLUMNS.map(c => c.key)]);
}

function participationSheet(records: XlsxSpecSheet["rows"]): XlsxSpecSheet {
  const base = {
    name: V0_SHEET_NAMES[5],
    title: "근로자 참여 기록(고시 제6조①·시행규칙 제37조의2)",
    columns: [
      { key: "step", header: "참여 단계(고시 제6조①)", width: 36, wrap: true },
      { key: "date", header: "일자", width: 12 },
      { key: "participants", header: "참여 근로자(인원·직무)", width: 24, wrap: true },
      { key: "how", header: "참여 방법(시행규칙 제37조의2)", width: 20, wrap: true },
      { key: "workerRep", header: "근로자대표 요구·참여", width: 16, wrap: true },
      { key: "note", header: "비고", width: 20, wrap: true }
    ]
  };
  const dataStart = headerRowNumber(base) + 1;
  return finishSheet({
    ...base,
    ...(!records?.length && { notes: [EMPTY_RECORD_NOTE] }),
    validations: [listValidation(base.columns, "how", [...PARTICIPATION_METHODS], dataStart, records?.length || PARTICIPATION_STEPS.length)],
    rows: records?.length ? records : PARTICIPATION_STEPS.map((step) => ({ step }))
  });
}

function sharingSheet(records: XlsxSpecSheet["rows"]): XlsxSpecSheet {
  const base = {
    name: V0_SHEET_NAMES[6],
    title: "공유 기록(고시 제17조·시행규칙 제37조의3)",
    columns: [
      { key: "item", header: "공유 내용(시행규칙 제37조의3)", width: 40, wrap: true },
      { key: "date", header: "일자", width: 12 },
      { key: "how", header: "공유 방법(고시 제17조①)", width: 24, wrap: true },
      { key: "audience", header: "대상", width: 20, wrap: true },
      { key: "newWorkers", header: "신규·작업 변경 근로자(고시 제17조②)", width: 18, wrap: true },
      { key: "note", header: "비고", width: 20, wrap: true }
    ]
  };
  const dataStart = headerRowNumber(base) + 1;
  return finishSheet({
    ...base,
    ...(!records?.length && { notes: [EMPTY_RECORD_NOTE] }),
    validations: [listValidation(base.columns, "how", [...SHARING_METHODS], dataStart, records?.length || SHARING_ITEMS.length)],
    rows: records?.length ? records : SHARING_ITEMS.map((item) => ({ item }))
  });
}

function meetingSheet(records: XlsxSpecSheet["rows"]): XlsxSpecSheet {
  // Only the generated meeting labels use these formats. Ledger notes and decisions have their own prefixes.
  const rows = records?.map(record => {
    const { note, decision } = record;
    const rule = typeof note === "string" && QUALITY_RULE_IDS.find(id => note.startsWith(`${id} · `));
    const scale = SCALE_IDS.find(id => decision === `${id} 적용`);
    return {
      ...record,
      ...(rule && typeof note === "string" && { note: "점검 항목" + note.slice(rule.length) }),
      ...(scale && { decision: `${getScale(scale)?.method} 적용` })
    };
  });
  return finishSheet({
    name: V0_SHEET_NAMES[7],
    title: "회의·결정",
    ...(rows?.length ? { rows } : { notes: [EMPTY_RECORD_NOTE] }),
    columns: [
      { key: "date", header: "일자", width: 12 },
      { key: "agenda", header: "안건", width: 28, wrap: true },
      { key: "decision", header: "결정", width: 32, wrap: true },
      { key: "relatedNumbers", header: "관련 번호", width: 20, wrap: true },
      { key: "note", header: "비고", width: 20, wrap: true }
    ]
  });
}

/** 회차 자료로 v0 서식 spec 을 만든다. 입력은 읽기만 한다. */
export function buildV0WorkbookSpec(meta: V0WorkbookMeta, rows: readonly WorkbookRow[]): XlsxSpec {
  const grades = rows.map(workbookGrade);
  const extraLabels = new Map<string, string>();
  function rawKeyLabel(key: string): string {
    if (Object.hasOwn(RAW_KEY_LABELS, key)) return RAW_KEY_LABELS[key];
    const existing = extraLabels.get(key);
    if (existing !== undefined) return existing;
    const label = `추가 항목 ${extraLabels.size + 1}`;
    extraLabels.set(key, label);
    return label;
  }

  return {
    sheets: [
      coverSheet(meta, grades),
      criteriaSheet(rows),
      surveySheet(rows),
      assessmentSheet(rows, grades, rawKeyLabel),
      actionSheet(rows, rawKeyLabel),
      participationSheet(meta.participation),
      sharingSheet(meta.sharing),
      meetingSheet(meta.meetings)
    ]
  };
}
