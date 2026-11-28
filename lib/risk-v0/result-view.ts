// 사용성 TOP5(docs/risk-v0/UX설계명세_사용성정확성_261125.md 8절 1~5번) — 화면이 쓰는 순수 함수. AI 없음.
//   1 회차 기본 이름 · 2 결과 머리 줄(빠진 곳 N → M) · 3 시트 자동 분류 · 4 점검 항목의 시트·칸 위치 · 5 판독 확인 목록
// 화면 문구에는 내부 값(enum·영문 키)을 내보내지 않는다 — 이름은 TARGET_LABEL 로만.
import { AXIS_LABEL, isContentFinding, type QualityFinding } from "@/lib/risk-v0/quality";
import type { CycleRow } from "@/lib/risk-v0/ledger-store";
import type { RiskV0Acceptable } from "@/lib/risk-v0/row";
import { columnReading, LEDGER_FIELDS, SCALE_AXES, type LedgerField, type ScaleAxis, type TargetKey } from "@/lib/risk-v0/sheet-binding";

const FIELD_LABEL: Record<LedgerField, string> = {
  location: "장소",
  process: "공정",
  task: "작업",
  equipment: "설비·기구",
  hazardCategory: "위험 분류",
  cause: "원인",
  accidentType: "재해 형태",
  hazard: "유해·위험요인",
  identificationMethod: "파악 방법",
  currentControls: "현재 안전조치",
  legalRequirement: "관련 법령",
  controlMeasure: "감소대책",
  interimMeasure: "임시 조치",
  owner: "담당자",
  due: "완료 예정일",
  checkCycle: "확인주기",
  completedDate: "완료일",
  verificationChecker: "확인자",
  verificationDate: "확인일"
};

/** 원장 칸 이름(화면용) */
export const TARGET_LABEL: Record<TargetKey, string> = {
  unbound: "묶지 않음(원값 보존)",
  acceptable: "허용 여부(허용·불가)",
  check: "점검 결과 체크 열(√ — 머리글이 결과)",
  clear: "옮기지 않음(서명 등)",
  hazard_id: "위험요인 ID 열",
  ...(Object.fromEntries(LEDGER_FIELDS.map((f) => [`field:${f}`, FIELD_LABEL[f]])) as Record<`field:${LedgerField}`, string>),
  ...(Object.fromEntries(SCALE_AXES.map((a) => [`scale:${a}`, `척도 · ${AXIS_LABEL[a]}`])) as Record<`scale:${ScaleAxis}`, string>)
};

// ── 0 허용 여부 칸 ──

/** 원장 허용 여부(RISK_V0_ACCEPTABLE) 선택지 — 파일에서 읽은 「조건부」도 고를 수 있어야 한다. 화면에는 이름만 */
export const ACCEPTABLE_OPTIONS: readonly { key: RiskV0Acceptable; label: string }[] = [
  { key: "unknown", label: "미정" },
  { key: "acceptable", label: "허용 가능" },
  { key: "conditional", label: "조건부 허용" },
  { key: "unacceptable", label: "허용 불가" }
];

/** 확정 회차 표시 글자. 모르는 값은 영문 값 대신 「미정」 */
export function acceptableLabel(key: string): string {
  return ACCEPTABLE_OPTIONS.find((o) => o.key === key)?.label ?? "미정";
}

// ── 1 회차 기본 이름 ──

/** 평가 종류(최초·정기·수시·상시). 값은 원장 칸(013 assessment_type)과 같다 — 화면에는 이름만 내보낸다 */
export const ASSESSMENT_TYPES = ["initial", "regular", "ad_hoc", "continuous"] as const satisfies readonly CycleRow["assessment_type"][];
export type AssessmentType = (typeof ASSESSMENT_TYPES)[number];
export const ASSESSMENT_TYPE_LABEL: Record<CycleRow["assessment_type"], string> = { initial: "최초", regular: "정기", ad_hoc: "수시", continuous: "상시" };

/** 「YYYY 종류」(today = KST YYYY-MM-DD, 종류 기본 = 정기). 같은 이름이 있으면 「 (2)」·「 (3)」 */
export function defaultCycleLabel(today: string, existing: readonly string[], type: AssessmentType = "regular"): string {
  const base = `${today.slice(0, 4)} ${ASSESSMENT_TYPE_LABEL[type]}`;
  const taken = new Set(existing.map((s) => s.trim()));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} (${n})`)) return `${base} (${n})`;
}

/** 평가 종류 칸의 기본값. 회차를 만든 뒤에도 이 값으로 돌아간다(최초가 남아 또 만들어지지 않게) */
export const DEFAULT_ASSESSMENT_TYPE: AssessmentType = "regular";

/** 새 회차 이름 칸 예시 문구 — 고른 종류로 저절로 만들어질 이름과 같다 */
export function cycleLabelPlaceholder(today: string, existing: readonly string[], type: AssessmentType): string {
  return `예: ${defaultCycleLabel(today, existing, type)}`;
}

/** 회차 만들기 요청 본문. 최초는 전 회차를 달지 않고, 나머지는 확정 회차(목록 첫째)를 전 회차로 단다 */
export function newCycleRequest(input: { label: string; type: AssessmentType; cycles: readonly { id: string; status: string }[] }) {
  const previous = input.type === "initial" ? undefined : input.cycles.find((c) => c.status === "confirmed");
  return { cycleLabel: input.label.trim(), assessmentType: input.type, previousCycleId: previous?.id ?? null };
}

/** 회차 고르기 칸의 한 줄 — 「이름 (종류 · 상태)」. 모르는 종류 값은 내보내지 않는다 */
export function cycleOptionText(cycle: { cycle_label: string; assessment_type: string; status: string }): string {
  const kind = (ASSESSMENT_TYPES as readonly string[]).includes(cycle.assessment_type) ? ASSESSMENT_TYPE_LABEL[cycle.assessment_type as AssessmentType] : "";
  const status = cycle.status === "confirmed" ? "확정" : "초안";
  return `${cycle.cycle_label} (${kind ? `${kind} · ` : ""}${status})`;
}

// ── 2 결과 머리 줄 ──

/**
 * 빠진 곳 = 점검 결과 건수(필수+경고 — 견본 체험과 같은 정의), 근거 조문 = 결과에 걸린 서로 다른 조문 수.
 * baseline = 이 회차 첫 점검의 빠진 곳 수(재점검일 때만). 첫 점검이면 null.
 */
export function resultHeadline(input: { missing: number; basisCount: number; baseline: number | null }): string {
  const missing = input.baseline === null ? `${input.missing}` : `${input.baseline} → ${input.missing}`;
  return `빠진 곳 ${missing} · 근거 조문 ${input.basisCount}`;
}

export function basisCountOf(findings: readonly { basis: readonly { ref: string }[] }[]): number {
  return new Set(findings.flatMap((f) => f.basis.map((b) => b.ref))).size;
}

// ── 3 시트 자동 분류 ──

export type SheetDecision = { name: string; status: "adopted" | "excluded" | "unknown"; reason?: string };
export const NO_ROWS_REASON = "평가 행이 없습니다(자동 제외 — 바꿀 수 있습니다)";

/**
 * 점수가 가장 높은 시트(3 이상)는 채택, 평가 행(위험요인 문장이 있는 행)이 0인 시트는 사유와 함께 제외,
 * 그 밖(행이 있는 다른 시트·읽지 않은 시트)은 미확인 — 사람이 고른다.
 */
export function proposeSheetDecisions(sheetNames: readonly string[], proposals: readonly { sheet: string; score: number; adopted: number }[]): SheetDecision[] {
  const best = [...proposals].sort((a, b) => b.score - a.score)[0];
  return sheetNames.map((name) => {
    if (name === best?.sheet && best.score >= 3) return { name, status: "adopted" };
    const proposal = proposals.find((p) => p.sheet === name);
    if (proposal && proposal.adopted === 0) return { name, status: "excluded", reason: NO_ROWS_REASON };
    return { name, status: "unknown" };
  });
}

// ── 4 점검 항목의 시트·칸 위치 ──

/** 한 칸에 두 값을 적은 서식 — 따로 묶인 열이 없으면 이 열에서 읽었다(sheet-binding.splitCombinedCells 와 같은 짝) */
const COMBINED_FROM: Partial<Record<TargetKey, TargetKey>> = {
  "field:owner": "field:due",
  "field:due": "field:owner",
  "scale:likelihood": "scale:riskLevel",
  "scale:severity": "scale:riskLevel",
  "scale:residualLikelihood": "scale:residualRiskLevel",
  "scale:residualSeverity": "scale:residualRiskLevel"
};

export type FindingPlace = { sheet: string | null; row: number; col: string | null; label: string };
type BindingLite = { sheet: string; columns: readonly { col: string; target: TargetKey | string }[] };

function targetOf(field: LedgerField | ScaleAxis): TargetKey {
  return ((SCALE_AXES as readonly string[]).includes(field) ? `scale:${field}` : `field:${field}`) as TargetKey;
}

/**
 * 행 점검 항목 → 「시트!칸」(예 「평가표!L12」). 칸이 묶여 있지 않으면 「시트!12행」까지만(칸을 지어내지 않는다).
 * 원본 행이 없는 행(사람이 더한 행·이월 행)과 회차·조치 항목은 null.
 */
export function placeOf(finding: Pick<QualityFinding, "target" | "field">, bindings: readonly BindingLite[], anchorSheet: string | null): FindingPlace | null {
  if (finding.target.kind !== "row" || !finding.target.anchorRow) return null;
  const row = finding.target.anchorRow;
  const binding = bindings.find((b) => b.sheet === anchorSheet) ?? (anchorSheet ? undefined : bindings[0]);
  const sheet = anchorSheet ?? binding?.sheet ?? null;
  let col: string | null = null;
  if (finding.field && binding) {
    const target = targetOf(finding.field);
    const fallback = COMBINED_FROM[target];
    col = binding.columns.find((c) => c.target === target)?.col ?? (fallback ? binding.columns.find((c) => c.target === fallback)?.col : undefined) ?? null;
  }
  const at = col ? `${col}${row}` : `${row}행`;
  return { sheet, row, col, label: sheet ? `${sheet}!${at}` : at };
}

// ── 5 판독 확인 ──

export type ReadingCheck = { kind: "column" | "row"; sheet: string; col: string | null; row: number | null; label: string; message: string };

/** 번호 열은 원장 칸이 없는 것이 맞다 — 판독 확인에 올리지 않는다 */
const NUMBER_HEADER = /^(no\.?|번호|순번|연번|순)$/iu;

/**
 * 확신이 낮은 열(추정·겹쳐서 묶지 않음·못 읽음)과 판단 보류 행을 한 목록으로. 이전 회차 연결을 불러온 제안이면
 * 사전과 다른 열은 사람이 지난번에 확정한 것으로 본다(previous — 목록에 올리지 않는다).
 */
export function readingChecks(input: {
  sheet: string;
  columns: readonly { col: string; header: string; target: TargetKey }[];
  unresolved: readonly { row: number; reason: string }[];
  reusedPrevious?: boolean;
}): ReadingCheck[] {
  const previous = input.reusedPrevious ? new Map(input.columns.map((c) => [c.col, c.target])) : undefined;
  const items: ReadingCheck[] = [];
  for (const c of input.columns) {
    const reading = columnReading(c, previous);
    const head = `「${c.header.replace(/ \/ /gu, " ")}」`;
    const message =
      reading === "guess"
        ? `${head} 열을 「${TARGET_LABEL[c.target]}」(으)로 읽었습니다(머리글이 사전과 바로 맞지 않아 추정). 맞는지 확인해 주십시오.`
        : reading === "duplicate"
          ? `${head} 열은 원장 칸 후보가 다른 열과 겹쳐 묶지 않았습니다(원래 값은 그대로 둡니다). 필요하면 원장 칸을 골라 주십시오.`
          : reading === "unread" && !NUMBER_HEADER.test(c.header.trim())
            ? `${head} 열은 맞는 원장 칸을 찾지 못해 묶지 않았습니다(원래 값은 그대로 둡니다). 필요하면 원장 칸을 골라 주십시오.`
            : null;
    if (message) items.push({ kind: "column", sheet: input.sheet, col: c.col, row: null, label: `${input.sheet}!${c.col}열`, message });
  }
  for (const r of input.unresolved) {
    items.push({ kind: "row", sheet: input.sheet, col: null, row: r.row, label: `${input.sheet}!${r.row}행`, message: `판단 보류 — ${r.reason}. 평가 행이면 자료 영역·위험요인 열을 확인해 주십시오.` });
  }
  return items;
}

// ── 6 내용 점검(후보) 묶음 ──

export const CONTENT_FINDING_TITLE = "내용 점검(후보)";
export const CONTENT_FINDING_NOTE = "빠진 칸이 아니라 적힌 내용이 형식적이거나 낮게 평가된 것으로 의심되는 곳입니다. 규칙·참고 라이브러리로만 고른 후보이고, 「빠진 곳」 수에는 넣지 않습니다.";

/** 점검 결과를 칸 점검(빠진 곳)과 내용 점검(RQ-Q*, 후보)으로 나눈다. 순서는 그대로 */
export function splitContentFindings<T extends { ruleId: string }>(findings: readonly T[]): { main: T[]; content: T[] } {
  const main: T[] = [];
  const content: T[] = [];
  for (const f of findings) (isContentFinding(f) ? content : main).push(f);
  return { main, content };
}

/** 사용 기록 quality_run 의 경고 수 — 내용 점검 후보(RQ-Q*, 전부 warning)를 빼고 센다. 화면 「확인할 곳」·023 이전 일별 합계와 같은 뜻 */
export function usageWarningCount(quality: { summary: { warning: number }; findings: readonly { ruleId: string; level?: string }[] }): number {
  return quality.summary.warning - quality.findings.filter((f) => isContentFinding(f) && f.level === "warning").length;
}
