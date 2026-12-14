import type { CycleRow, ParticipationRow, SharingRow, DecisionRow } from "@/lib/risk-v0/ledger-store";
import { PARTICIPATION_STAGES, PARTICIPATION_METHODS as METHODS, SHARING_METHODS as CHANNELS, hasAudience, isResultSharingMethod, sharingInPeriod, TBM_LOG_LABEL } from "@/lib/risk-v0/legal-records";
import { actionFields, implementationResults } from "@/lib/risk-v0/meeting-export";
import { ACTION_STATUS_LABELS, CONTROL_STAGE_LABELS } from "@/lib/risk-v0/action-status";
// 위험성평가 v0 표준 서식 사양 — k-labor make_xlsx_from_spec_bytes 에 넘길 spec(JSON)만 만든다(사양 §3).
// 파일은 여기서 만들지 않는다. 원값(raw)은 글자 그대로, 허용 여부는 사람이 정한 값만 싣는다.
import type { FillValue, MeetingStatus, XlsxSpec, XlsxSpecColumn, XlsxSpecSheet } from "@/lib/risk-v0/office-contract";
import { anchorText, type RiskV0Acceptable, type RiskV0Row } from "@/lib/risk-v0/row";
import { SCALE_IDS, getScale, gradeOf, type ScaleId } from "@/lib/risk-v0/scale-registry";

export const V0_SHEET_NAMES = [
  "0 표지·결재",
  "1 판단기준·허용수준",
  "2 사전조사",
  "3 위험성평가표",
  "4 감소대책 실행",
  "5 참여 기록",
  "6 공유 기록",
  "7 회의·결정"
] as const;

export type V0WorkbookMeta = {
  siteName: string;
  cycle: string;
  /** 데이터 기준시점 */
  basisAt: string;
  status: MeetingStatus;
};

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
  checklist_v1: "등급 없음(원값 적정·미흡·O·X·보완·해당없음·적합·부적합이 결과)",
  three_level_v1: "등급 = 원값(상·중·하 — 고·빨강은 상, 노랑은 중, 저·초록은 하로 읽음)",
  kosha_3x3_v1: "곱 6~9 높음 · 3~4 보통 · 1~2 낮음",
  safeclaw_5x5: "기존 생성기 규칙(곱 10 이상 상 · 5 이상 중 · 그 외 하)",
  kras_5x4: "곱 16~20 매우높음 · 15 높음 · 9~12 약간높음 · 8 보통 · 4~6 낮음 · 1~3 매우낮음(KOSHA GUIDE X-14-2014 표4 후보 — 원문 대조 전)",
  direct_v1: "값 없음(허용 여부만)",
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

const PRINT = { orientation: "landscape", paper: "A4", fitToWidth: 1 } as const;

function statusText(status: MeetingStatus): string {
  return status.label === "확정" ? `확정 v${status.version}` : "초안";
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

function yesNo(value: boolean | null): FillValue {
  return value === null ? null : value ? "예" : "아니오";
}

/** 행 배치: 1행 제목 → headerRows → 열 머리행 → 자료. 열 머리행 번호를 돌려준다. */
function headerRowNumber(sheet: Pick<XlsxSpecSheet, "title" | "headerRows">): number {
  return (sheet.title ? 1 : 0) + (sheet.headerRows?.length ?? 0) + 1;
}

function finishSheet(base: Omit<XlsxSpecSheet, "print">): XlsxSpecSheet {
  const head = headerRowNumber(base);
  return { ...base, print: { ...PRINT, printTitlesRows: `${head}:${head}` } };
}

/** 여러 행의 raw 키를 처음 나온 순서대로(척도 rawKeys 먼저). */
function rawKeysOf(sources: ReadonlyArray<{ scaleId: ScaleId; raw: Readonly<Record<string, unknown>> | undefined }>): string[] {
  const keys: string[] = [];
  const add = (k: string) => {
    if (!keys.includes(k)) keys.push(k);
  };
  for (const s of sources) {
    if (!s.raw) continue;
    for (const k of getScale(s.scaleId)?.rawKeys ?? []) if (k in s.raw) add(k);
    for (const k of Object.keys(s.raw)) add(k);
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

// MOEL guide p. 61: preserve the input template for a blank workbook.
type WorkbookRecords = {
  cycle: CycleRow; participation: ParticipationRow[]; sharing: SharingRow[];
  decisions: DecisionRow[]; assessmentIds: string[];
};
const journalDate = (stamp: string) => new Date(stamp).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

function coverSheet(meta: V0WorkbookMeta, cycle?: CycleRow): XlsxSpecSheet {
  const status = statusText(meta.status);
  return finishSheet({
    name: V0_SHEET_NAMES[0],
    title: `위험성평가 ${meta.cycle} — ${status}`,
    headerRows: [
      ["사업장", meta.siteName, null, null],
      ["데이터 기준시점", meta.basisAt, null, null],
      ["상태", status, null, null],
      ...(cycle ? [
        ["실시 시작일", cycle.conducted_from, "실시 종료일", cycle.conducted_to],
        ["평가 담당자", cycle.person_in_charge, "개선대책 수립 완료일", cycle.measures_completed_on],
        ["보존 만료일", cycle.retention_until, "수립일 확인", "기존 입력값은 현장 조치일과 구분해 원본 대조"]
      ] : []),
      ["기록 항목", RECORD_ITEMS, null, null],
      ["보존", RETENTION_TEXT, null, null]
    ],
    columns: [
      { key: "author", header: "작성 담당자", width: 18 },
      { key: "reviewer", header: "검토자", width: 18 },
      { key: "workerRep", header: "근로자대표", width: 18 },
      { key: "approver", header: "승인자", width: 18 }
    ],
    // 서명 칸 — 값을 넣지 않는다(원본 서명·도장은 다시 쓰지 않는다).
    rows: [{ author: null, reviewer: null, workerRep: null, approver: null }]
  });
}

// MOEL guide pp. 55, 61: include action-only plans in both sheets.
function stageText(row: RiskV0Row) {
  const stages = [row.controlStage, ...(row.execution?.actions.map(a => a.control_stage) ?? [])];
  return [...new Set(stages.flatMap(s => s ? [CONTROL_STAGE_LABELS[s]] : []))].join("\n") || null;
}

function criteriaSheet(rows: readonly RiskV0Row[]): XlsxSpecSheet {
  const used = SCALE_IDS.filter((id) => rows.some((r) => r.scaleId === id));
  return finishSheet({
    name: V0_SHEET_NAMES[1],
    title: "판단기준·허용수준",
    columns: [
      { key: "method", header: "방법", width: 18 },
      { key: "rule", header: "등급 규칙", width: 40, wrap: true },
      { key: "verification", header: "규칙 검증", width: 12 },
      { key: "acceptableLevel", header: "허용 가능 위험성 수준(사람 기입)", width: 30, wrap: true }
    ],
    rows: used.map((id) => ({
      method: getScale(id)?.method ?? "",
      rule: SCALE_RULE_TEXT[id],
      verification: getScale(id)?.needsVerification ? "미검증" : "확인",
      acceptableLevel: null
    }))
  });
}

function surveySheet(rows: readonly RiskV0Row[]): XlsxSpecSheet {
  return finishSheet({
    name: V0_SHEET_NAMES[2],
    title: "사전조사·유해위험요인 파악",
    columns: [
      { key: "number", header: "번호", width: 14 },
      { key: "location", header: "장소", width: 14 },
      { key: "process", header: "공정", width: 14 },
      { key: "task", header: "작업", width: 16 },
      { key: "equipment", header: "설비·물질", width: 14 },
      { key: "hazardCategory", header: "유해위험요인 분류", width: 14 },
      { key: "cause", header: "원인", width: 20, wrap: true },
      { key: "accidentType", header: "사고유형", width: 12 },
      { key: "hazard", header: "위험한 상황과 결과", width: 36, wrap: true },
      { key: "identificationMethod", header: "파악 방법", width: 14 },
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
  });
}

function assessmentSheet(rows: readonly RiskV0Row[], rawKeyLabel: (key: string) => string): XlsxSpecSheet {
  const rawKeys = rawKeysOf(rows);
  const columns: XlsxSpecColumn[] = [
    { key: "number", header: "번호", width: 14 },
    { key: "location", header: "장소", width: 12 },
    { key: "process", header: "공정", width: 12 },
    { key: "task", header: "작업", width: 14 },
    { key: "hazard", header: "위험한 상황과 결과", width: 36, wrap: true },
    { key: "currentControls", header: "현재 안전조치", width: 28, wrap: true },
    { key: "method", header: "방법", width: 14 },
    ...rawKeys.map((k) => ({ key: `raw:${k}`, header: rawKeyLabel(k), width: 12 })),
    { key: "grade", header: "척도 등급(참고)", width: 10 },
    { key: "acceptable", header: "허용 여부", width: 10 },
    { key: "controlMeasure", header: "감소대책", width: 32, wrap: true },
    { key: "controlStage", header: "대책 단계", width: 12 },
    { key: "legalRequirement", header: "법령 사항", width: 20, wrap: true },
    { key: "interimMeasure", header: "잠정조치", width: 20, wrap: true },
    { key: "sourceAnchor", header: "원문 위치", width: 20 }
  ];
  const base = { name: V0_SHEET_NAMES[3], title: "위험성평가표", columns };
  const dataStart = headerRowNumber(base) + 1;
  return finishSheet({
    ...base,
    freeze: `B${dataStart}`,
    validations: [
      listValidation(columns, "acceptable", Object.values(ACCEPTABLE_LABELS), dataStart, rows.length),
      listValidation(
        columns,
        "method",
        SCALE_IDS.flatMap((id) => getScale(id)?.method ?? []),
        dataStart,
        rows.length
      ),
      listValidation(columns, "controlStage", Object.values(CONTROL_STAGE_LABELS), dataStart, rows.length)
    ],
    rows: rows.map((r, index) => {
      const out: Record<string, FillValue | undefined> = {
        number: index + 1,
        location: r.location,
        process: r.process,
        task: r.task,
        hazard: r.hazard,
        currentControls: r.currentControls,
        method: getScale(r.scaleId)?.method ?? r.method,
        grade: gradeOf(r.scaleId, r.raw).grade,
        acceptable: ACCEPTABLE_LABELS[r.acceptable],
        controlMeasure: actionFields(r).controlMeasure,
        controlStage: stageText(r),
        legalRequirement: r.legalRequirement,
        interimMeasure: r.interimMeasure,
        sourceAnchor: r.sourceAnchor ? anchorText(r.sourceAnchor) : null
      };
      for (const k of rawKeys) out[`raw:${k}`] = toFillValue(r.raw[k]);
      return out;
    })
  });
}

function actionSheet(rows: readonly RiskV0Row[], rawKeyLabel: (key: string) => string): XlsxSpecSheet {
  const residualKeys = rawKeysOf(rows.map((r) => ({ scaleId: r.scaleId, raw: r.residualRaw })));
  return finishSheet({
    name: V0_SHEET_NAMES[4],
    title: "감소대책 실행",
    columns: [
      { key: "number", header: "번호", width: 14 },
      { key: "controlMeasure", header: "감소대책", width: 32, wrap: true },
      { key: "controlStage", header: "대책 단계", width: 12 },
      { key: "owner", header: "담당", width: 12 },
      { key: "due", header: "예정일", width: 12 },
      { key: "completedDate", header: "현장 조치 완료일", width: 16 },
      { key: "results", header: "개선대책 이행 결과", width: 38, wrap: true },
      ...residualKeys.map((k) => ({ key: `residual:${k}`, header: `개선 후 ${rawKeyLabel(k)}(이행 전은 예상)`, width: 12 })),
      { key: "verificationChecker", header: "확인자", width: 12 },
      { key: "verificationDate", header: "확인 일자", width: 12 },
      { key: "workerRepConfirmed", header: "근로자대표 확인", width: 12 }
    ],
    rows: rows.map((r, index) => {
      const fields = actionFields(r);
      const out: Record<string, FillValue | undefined> = {
        number: index + 1,
        controlMeasure: [r.controlMeasure, ...(r.execution?.actions.map(a => a.measure + " · " + ACTION_STATUS_LABELS[a.status]) ?? [])].filter(Boolean).join("\n"),
        controlStage: stageText(r),
        owner: fields.owner,
        due: fields.due,
        completedDate: r.completedDate,
        results: implementationResults(r).join("\n"),
        verificationChecker: fields.verificationChecker,
        verificationDate: fields.verificationDate,
        workerRepConfirmed: yesNo(r.workerRepConfirmed)
      };
      for (const k of residualKeys) out[`residual:${k}`] = toFillValue(r.residualRaw?.[k]);
      return out;
    })
  });
}

function participationSheet(records: ParticipationRow[] = []): XlsxSpecSheet {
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
    validations: [listValidation(base.columns, "how", [...PARTICIPATION_METHODS], dataStart, records.length || PARTICIPATION_STEPS.length)],
    rows: records.length ? records.map(p => ({
      step: PARTICIPATION_STEPS[PARTICIPATION_STAGES.findIndex(s => s.key === p.stage)],
      date: journalDate(p.held_at),
      participants: [p.participant_count + "명", p.participant_roles,
        p.principal_worker_count != null && `도급인 ${p.principal_worker_count}명`,
        p.contractor_worker_count != null && `수급인 ${p.contractor_worker_count}명`].filter(Boolean).join(" · "),
      how: PARTICIPATION_METHODS[METHODS.findIndex(m => m.key === p.method)],
      workerRep: `요구 ${yesNo(p.worker_rep_requested) ?? "미기재"} · 참여 ${yesNo(p.worker_rep_participated) ?? "미기재"}`,
      note: [p.method_detail, p.walkthrough_exception_reason, p.note].filter(Boolean).join("\n")
    })) : PARTICIPATION_STEPS.map((step) => ({ step }))
  });
}

function sharingSheet(records: SharingRow[] = [], cycle?: CycleRow): XlsxSpecSheet {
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
    validations: [listValidation(base.columns, "how", [...SHARING_METHODS], dataStart, records.length || SHARING_ITEMS.length)],
    rows: records.length ? records.map(s => ({
      item: s.method_detail === TBM_LOG_LABEL ? "작업 전 공유 · 개별 위험" : !sharingInPeriod(s, cycle) ? "공유일 확인 필요"
        : s.timing === "before" ? SHARING_ITEMS[0] : isResultSharingMethod(s, cycle) ? SHARING_ITEMS[1] : "실시 후 공유 · 네 항목 확인 필요",
      date: journalDate(s.shared_at),
      how: SHARING_METHODS[CHANNELS.findIndex(m => m.key === s.method)],
      audience: s.audience + (s.audience_count === null ? "" : ` · ${s.audience_count}명`),
      newWorkers: yesNo(s.for_new_or_changed_workers),
      note: [s.method_detail, s.note, ...(Array.isArray(s.evidence_refs) ? s.evidence_refs : [])].filter(Boolean).join("\n")
    })) : SHARING_ITEMS.map((item) => ({ item }))
  });
}

function meetingSheet(records?: WorkbookRecords): XlsxSpecSheet {
  const numbers = new Map(records?.assessmentIds.map((id, i) => [id, i + 1]));
  const status = { adopted: "채택", modified: "수정 채택", rejected: "기각", deferred: "보류" };
  return finishSheet({
    name: V0_SHEET_NAMES[7],
    title: "회의·결정",
    rows: records?.decisions.map(d => ({
      date: d.meeting_on, agenda: status[d.status], decision: d.decision,
      relatedNumbers: d.assessment_id ? numbers.get(d.assessment_id) : "회차 전체", note: d.basis
    })),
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
export function buildV0WorkbookSpec(meta: V0WorkbookMeta, rows: readonly RiskV0Row[], records?: WorkbookRecords): XlsxSpec {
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
      coverSheet(meta, records?.cycle),
      criteriaSheet(rows),
      surveySheet(rows),
      assessmentSheet(rows, rawKeyLabel),
      actionSheet(rows, rawKeyLabel),
      participationSheet(records?.participation.filter(p => p.participant_count > 0)),
      sharingSheet(records?.sharing.filter(hasAudience), records?.cycle),
      meetingSheet(records)
    ]
  };
}
