// 품질 점검(FR-12) — 확정 전 원장을 결정적 규칙으로 훑어 「확인 필요」 목록을 낸다. AI 없음, 순수 함수.
//   · 규칙마다 ID·수준·대상(회차/행/조치)·근거를 붙인다. 근거 문구는 PRD v1.1 §3 원문 대조표의 구절만 쓴다
//     (tests/fixtures/risk-v0/prd-v1.1-section3.md 에서 굵게 표시 ** 를 뺀 글의 부분 문자열인지 시험이 고정한다). §3 에 근거가 없는 규칙은 basis 가 빈 배열이다.
//   · 「적법/위법」 판정 문구는 쓰지 않는다. 메시지는 모두 「확인 필요」로 끝난다.
//   · level: required = 필수 항목 누락(제37조의4 기록 항목 + 과제가 필수로 정한 담당·기한), warning = 그 밖.
//     확정 때 required 가 남으면 정책(QUALITY_POLICIES)에 따라 사유를 받거나 막는다 — PRD §13-2 미결.
import type { XlsxRaw } from "@/lib/risk-v0/office-contract";
import { splitHierarchyMeasures, writtenScore } from "@/lib/risk-v0/multi-value";
import { evaluateContentQuality, type ContentQualityInput } from "@/lib/risk-v0/quality-content";
import { BUILTIN_SPECS, computeLevel, shapeOf, withinBoundary, type ScaleShape, type ScaleSpec } from "@/lib/risk-v0/scale-spec";
import { isScaleId } from "@/lib/risk-v0/scale-registry";
import { isNonRoutineTask, TASK_CLASS_FIELDS, TASK_CLASSIFICATION, type LedgerField, type ScaleAxis } from "@/lib/risk-v0/sheet-binding";

export type QualityBasis = { ref: string; quote: string };

/** PRD §3 원문 대조표의 구절(글자 그대로) */
export const QUALITY_BASIS = {
  record37_4: { ref: "산업안전보건법 시행규칙 제37조의4제1항", quote: "실시 시기·담당자 / 참여 근로자·근로자대표 / 제37조의3제2호 사항" },
  share37_3After: { ref: "산업안전보건법 시행규칙 제37조의3", quote: "실시 후: 파악한 요인·위험성 결정·개선대책 수립 내용 및 이행 결과" },
  share37_3Before: { ref: "산업안전보건법 시행규칙 제37조의3", quote: "실시 전: 일정" },
  participation6: { ref: "고용노동부고시 제2026-73호 제6조", quote: "①유해·위험요인 파악 ②위험성 결정 ③개선대책 수립 ④이행 후 허용 수준 확인 — 네 단계에 실제 종사 근로자 참여" },
  walkthrough37_2: { ref: "산업안전보건법 시행규칙 제37조의2", quote: "사업장 순회 점검이 기본, 설문·면담 병행 가능, 순회가 불가한 특별한 사정이면 그 방법 중 하나 이상" },
  workerRep36_3: { ref: "산업안전보건법 제36조제3항", quote: "법 제36조제3항(요구 시), 고시 제7조(일정·범위·방법 협의)" },
  share17: { ref: "고용노동부고시 제2026-73호 제17조", quote: "교육·설명회·게시·문서·작업 전 회의·전자적 방법·그 밖에 입증 가능한 방법 중 하나 이상" },
  share17_2: { ref: "고용노동부고시 제2026-73호 제17조②", quote: "② 신규 채용·작업 변경 근로자는 작업 시작 전" },
  order12: { ref: "고용노동부고시 제2026-73호 제12조", quote: "위험성 수준과 조치 방안을 순차 고려" }
} as const satisfies Record<string, QualityBasis>;

/** 고시 제6조① 네 단계(§3 표 구절 그대로) */
export const PARTICIPATION_STAGES = [
  { key: "hazard_identification", label: "유해·위험요인 파악" },
  { key: "risk_determination", label: "위험성 결정" },
  { key: "control_planning", label: "개선대책 수립" },
  { key: "post_control_check", label: "이행 후 허용 수준 확인" }
] as const;
export type ParticipationStage = (typeof PARTICIPATION_STAGES)[number]["key"];

export type QualityLevel = "required" | "warning";

export type QualityTarget =
  | { kind: "cycle" }
  | { kind: "row"; assessmentId: string; anchorRow: number | null; hazardId: string | null }
  | { kind: "action"; actionId: string; assessmentId: string };

/** field = 행 점검 항목이 가리키는 원장 칸(시트·칸 위치를 찾는 데 쓴다 — result-view.placeOf). 회차·조치 항목·허용 여부(R09)는 없음 */
export type QualityFinding = { ruleId: QualityRuleId; level: QualityLevel; target: QualityTarget; message: string; basis: QualityBasis[]; field?: LedgerField | ScaleAxis };

export type QualityCycleInput = { conductedFrom: string | null; personInCharge: string | null };
/** scaleKey = ra_scales.scale_key(내장 척도는 등록부 id). 모양(OPS 등)은 scale-spec.shapeOf 로 읽는다 */
/** spec = 회차 척도 전체(구간·행렬표·허용 경계). 없으면 내장 척도는 BUILTIN_SPECS 로, 그 밖은 산식·축만으로 본다 */
export type QualityScaleInput = { id: string; formula: "product" | "sum" | "matrix" | null; axes: unknown; scaleKey?: string; spec?: ScaleSpec };
export type QualityRowInput = {
  id: string;
  hazardId: string | null;
  anchorRow: number | null;
  scaleId: string | null;
  acceptable: "acceptable" | "unacceptable" | "conditional" | "unknown";
  fields: Partial<Record<LedgerField, string>>;
  scale: Partial<Record<ScaleAxis, XlsxRaw>>;
  /** True for unanswered/unknown presence; situation for a confirmed hazard without a reviewed description. */
  needsFieldCheck?: boolean | "situation";
  /** 처음 만든 평가표에 넣은 추천값(raw_values.origin.recommended) — 지금 값과 같으면 사람 확인 전 */
  recommended?: { riskLevel: XlsxRaw; acceptable: "acceptable" | "unacceptable" } | null;
  /** 「처음 만들어요」로 만든 행 — 고른 일을 공종(process) 칸에 담고 작업 칸은 비워 둔다 */
  firstTime?: boolean;
  /** 핵심요인 기술법(OPS) 원값 — 추가 개선 필요 여부(보존 항목 「위험성 결정 결과」 확인용) */
  ops?: { needsImprovement?: "yes" | "no" | null };
};
export type QualityActionInput = {
  id: string;
  assessmentId: string;
  measure: string;
  controlStage: "elimination" | "engineering" | "administrative" | "ppe" | null;
  owner: string;
  dueOn: string | null;
  status: string;
};
/** participantCount 0 인 기록은 참여로 세지 않는다(없으면 옛 호출 — 센다) */
export type QualityParticipationInput = { stage: string; method: string; walkthroughExceptionReason: string | null; workerRepRequested: boolean | null; workerRepParticipated?: boolean | null; participantCount?: number };
export type QualitySharingInput = { timing: string; forNewOrChangedWorkers: boolean; resultSharingMethod?: boolean };

export type QualityInput = {
  cycle: QualityCycleInput;
  checkTaskClassification?: boolean;
  scales: QualityScaleInput[];
  rows: QualityRowInput[];
  actions: QualityActionInput[];
  participation: QualityParticipationInput[];
  sharing: QualitySharingInput[];
  /** KST 오늘(YYYY-MM-DD) — 호출하는 쪽이 준다 */
  today: string;
  /** 내용 점검(RQ-Q*) 입력. 없으면 내용 점검을 돌지 않는다(지금까지와 같은 결과) */
  content?: ContentQualityInput;
};

/** 규칙 ID 전부(시험이 양성·음성 표본을 하나씩 갖는지 이 목록으로 센다) */
export const QUALITY_RULE_IDS = [
  "RQ-C01", // 실시 시기 미기재
  "RQ-C02", // 담당자 미기재
  "RQ-C03", // 척도 미등록
  "RQ-C04", // 회차에 비정형 작업으로 표시한 행이 없음(청소·수리 등 확인)
  "RQ-P01", // 근로자 참여 기록 없음
  "RQ-P02", // 단계별 참여 기록 없음
  "RQ-P03", // 순회 점검 기록·예외 사유 없음
  "RQ-P04", // 근로자대표 요구 여부 미기록
  "RQ-P05", // 근로자대표 요구 후 참여 미확인(안내서 28~29쪽)
  "RQ-S01", // 실시 전 공유 기록 없음
  "RQ-S02", // 실시 후 공유 기록 없음
  "RQ-S03", // 신규·작업 변경 근로자 공유 기록 없음
  "RQ-R01", // 위험성 수준 미기재
  "RQ-R02", // 감소대책 없음(허용 가능으로 표시되지 않은 행)
  "RQ-R03", // 감소대책 담당 미기재
  "RQ-R04", // 감소대책 기한 미기재
  "RQ-R05", // 척도 범위 밖 값
  "RQ-R06", // 허용 불가 행의 대책이 개인보호구 단계뿐
  "RQ-R07", // 개선 후 위험성 미기재
  "RQ-R08", // 기한 지난 조치
  "RQ-R09", // 허용 여부 미정
  "RQ-R10", // 기한을 날짜로 읽을 수 없음(연도 없는 「12. 15.」·「즉시」 등) — 기한 경과 점검(RQ-R08)에서 빠지는 행
  "RQ-R11", // 계산 척도인데 개선 후 가능성·중대성 없이 개선 후 위험성만 있음(계산하지 못함)
  "RQ-R12", // 서식에 적힌 위험성 점수가 가능성·중대성 계산값(곱·합)과 다름
  "RQ-R13", // 감소대책 뒤 개선 후 위험성이 여전히 허용 기준 밖(척도 허용 경계, 경계 없는 척도는 서식이 허용으로 표시한 최고 점수)
  "RQ-R14", // 처음 만들어요에서 「있는지 모르겠음」으로 답했거나 답하지 않은 위험 — 현장 확인 필요
  "RQ-R15", // 공종 또는 작업 칸 빈칸(분류 확인)
  "RQ-R17", // Interim measures
  "RQ-R18", // Post-implementation verification
  "RQ-R16", // 처음 만든 평가표의 추천 위험성·허용 여부를 아직 확인하지 않음(값이 추천값 그대로, 261201)
  // ── 내용 점검(quality-content.ts) — 전부 warning·근거 없음. content 를 줄 때만 돈다 ──
  "RQ-Q01", // 업종·공정에서 흔한 재해형태가 서식에 없음(누락 후보, 회차 1건)
  "RQ-Q02", // 중대성이 높게 잡히는 재해형태인데 중대성이 척도 아래쪽(과소평가 의심)
  "RQ-Q03", // 직전 회차 대비 날짜만 바뀐 행이 90% 이상(회차 1건)
  "RQ-Q04", // 감소대책이 80% 이상 같은 문장(회차 1건) · 다른 위험요인 2행 이상에 같은 문장(행마다)
  "RQ-Q05", // 개선 후 위험성이 전부 같은 값(회차 1건)
  "RQ-Q06", // 위험요인 문장이 일반어뿐
  "RQ-Q07", // 감소대책이 일반어뿐
  "RQ-Q08", // 위험요인에 높이 2m 이상 떨어짐이 있는데 중대성이 척도 최대의 절반 이하(라이브러리 없이 · RQ-Q02 와 같은 행이면 안 냄)
  "RQ-Q09" // 공정 칸 낱말(프레스·지게차 등)의 흔한 재해형태가 그 공정 행에 없음(오프라인 표 · 라이브러리 참고 데이터가 없을 때만, 공정마다 1건)
] as const;

/** 내용 점검(RQ-Q*) 결과인가 — 화면에서 「내용 점검(후보)」로 따로 묶고, 「빠진 곳」 수에 넣지 않는다 */
export function isContentFinding(finding: { ruleId: string }): boolean {
  return finding.ruleId.startsWith("RQ-Q");
}
export type QualityRuleId = (typeof QUALITY_RULE_IDS)[number];

const blank = (value: unknown) => value === null || value === undefined || String(value).trim() === "";
const DATE = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?$/u;

// 엔진이 엑셀 날짜 칸을 주는 모양 「2026-12-31T00:00:00.000Z」(시각·시간대 붙은 ISO)
const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/u;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * ISO 시각 → KST 연월일. 시·분·초가 범위 밖이면 null.
 * 엔진(labor-law-guide src/lib/office/xlsx/extract.ts toRaw)은 ExcelJS Date 를 toISOString() 으로 싣는데,
 * ExcelJS 는 엑셀 일련값(벽시계)을 UTC 로 읽는다 — Z 는 엑셀에 적힌 시각이므로 시각과 무관하게 적힌 연월일을 쓴다.
 * 시간대 없는 표기도 적힌 날짜 그대로. 명시적 오프셋(+09:00·-05:00·+00:00)만 KST 로 옮긴다
 */
function isoInstantToKstDate(text: string): string | null {
  const match = ISO_INSTANT.exec(text);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss, zone] = match;
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss ?? "0") > 59) return null;
  const written = `${y}-${m}-${d}`;
  const check = new Date(`${written}T00:00:00Z`);
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== written) return null;
  if (!zone || zone === "Z") return written;
  const instant = new Date(text);
  if (Number.isNaN(instant.getTime())) return null;
  return new Date(instant.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * 'YYYY-MM-DD'·'YYYY.MM.DD'·'YYYY/M/D'·엔진 ISO('…T00:00:00.000Z') → 'YYYY-MM-DD'(KST). 그 밖은 null(날짜로 읽지 않는다).
 * 한 칸에 날짜가 여럿이면(대책마다 기한) 가장 이른 날짜 — 하나라도 지났으면 기한 경과(R08). 하나라도 날짜가 아니면 null
 */
/** 연도 없는 월·일(「12. 15.」「12/15」) — 실제 있는 날짜일 때만(2/30·4/31 제외, 2/29 허용) */
function isMonthDay(value: unknown): boolean {
  const match = /^\s*(0?[1-9]|1[0-2])\s*[./]\s*(0?[1-9]|[12]\d|3[01])\.?\s*$/u.exec(String(value ?? ""));
  if (!match) return false;
  const [m, d] = [Number(match[1]), Number(match[2])];
  return d <= new Date(Date.UTC(2024, m, 0)).getUTCDate();
}

export function parseLooseDate(value: unknown): string | null {
  // 날짜 끝과 다음 연도 사이의 「/」만 구분자로 본다(YYYY/M/D 안의 「/」는 그대로)
  const separator = /(?<=[\d.Z])\s*\/\s*(?=\d{4}[-./])|[\s,，、;]+/u;
  const parts = String(value ?? "").trim().split(separator).filter(Boolean);
  let earliest: string | null = null;
  for (const part of parts) {
    const date = parseOneDate(part);
    if (date === null) return null;
    if (earliest === null || date < earliest) earliest = date;
  }
  return earliest;
}

function parseOneDate(text: string): string | null {
  if (text.includes("T")) return isoInstantToKstDate(text);
  const match = DATE.exec(text);
  if (!match) return null;
  const [, y, m, d] = match;
  const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

type Axis = { key: string; values?: unknown[] };

function axesOf(scale: QualityScaleInput | undefined): Axis[] {
  if (scale?.scaleKey === "checklist_v1" && scale.spec) return scale.spec.axes;
  if (!scale || !Array.isArray(scale.axes)) return [];
  return (scale.axes as unknown[]).filter((a): a is Axis => typeof a === "object" && a !== null && typeof (a as Axis).key === "string");
}

function shapeOfInput(scale: QualityScaleInput | undefined): ScaleShape {
  if (!scale) return "unregistered";
  return shapeOf({ key: scale.scaleKey ?? "", formula: scale.formula, axes: axesOf(scale) as ScaleSpec["axes"] });
}

/** 개선 후 칸은 같은 축 값 목록으로 본다 */
/**
 * 칸 전체가 OPS 「추가 조치 없음」·「현재 조치 유지」(KOSHA OPS 가이드 ②-2 기재 예)이거나
 * 「현 수준 유지 (허용 가능)」·「현 상태 유지」인 경우(하인리히·가람정밀 허용 행, 교차시험 261128). 괄호 안은 「허용 (가능)」만.
 * 「방호장치 설치 전까지 현재 조치 유지」·「…사용 유지, …」 같은 대책 문장은 아니다(검수 261128 2번)
 */
export const NO_FURTHER_ACTION = /^\s*(?:추가\s*조치\s*없음|현재\s*조치\s*유지|현\s*(?:수준|상태)\s*유지)\s*(?:\(\s*허용\s*(?:가능)?\s*\))?\s*\.?\s*$/u;

const PPE_WORD =
  /(?:개인\s*)?보호구|안전모|안전대|안전화|안전벨트|안전\s*장갑|절연\s*(?:장갑|장화|화)|차광\s*보안경|보안경|보안면|보호\s*(?:안경|복|장갑|면)|용접\s*(?:면|마스크)|(?:방진|방독|송기)\s*마스크|마스크|귀마개|귀덮개|방열복|토시|장갑/gu;
/** 보호구 낱말을 지운 뒤 남아도 되는 말(착용·지급 같은 동작과 강조) — 하나라도 다른 말이 남으면 보호구뿐이 아니다 */
const PPE_FILLER = /^(?:착용|지급|비치|사용|철저|의무화|의무|필수|반드시|상시|항상|준수|작업|시|중|및|등)+(?:을|를|은|는|이|가|와|과|도)?$/u;
const BRACKET_TAG = /\[([^\]]*)\]/gu;

/**
 * 대책 칸 글자가 개인보호구 착용뿐인가(조치 행이 없을 때 RQ-R06 이 쓴다).
 * 보호구 낱말이 있고, 그 낱말과 착용·지급·철저 같은 말을 지우면 아무것도 남지 않을 때만 참이다 — 설비·작업 방법·교육 같은 말이 하나라도 있으면 거짓.
 * 줄 앞 ①~④ 위계 표시는 전부 ④일 때, [공학적]·[관리적] 같은 꼬리표는 전부 [보호구]일 때만 참이 될 수 있다.
 */
export function ppeOnlyMeasure(text: unknown): boolean {
  const s = String(text ?? "").trim();
  if (!s) return false;
  const staged = splitHierarchyMeasures(s);
  if (staged) return staged.every((m) => m.controlStage === "ppe");
  const tags = [...s.matchAll(BRACKET_TAG)].map((m) => m[1].replace(/\s/gu, ""));
  if (tags.some((t) => t !== "보호구" && t !== "개인보호구")) return false;
  const body = s.replace(BRACKET_TAG, " ");
  const residue = body.replace(PPE_WORD, " ");
  if (residue === body) return false;
  return residue
    .split(/[\s·ㆍ,、/;:()+]+/u)
    .filter(Boolean)
    .every((token) => PPE_FILLER.test(token));
}

/** 화면 문구용 척도 축 이름(영문 키를 사용자에게 보이지 않는다) */
export const AXIS_LABEL: Record<ScaleAxis, string> = {
  likelihood: "가능성(빈도)",
  severity: "중대성(강도)",
  riskLevel: "위험성",
  residualLikelihood: "개선 후 가능성",
  residualSeverity: "개선 후 중대성",
  residualRiskLevel: "개선 후 위험성"
};

const RESIDUAL_OF: Record<string, ScaleAxis> = { likelihood: "residualLikelihood", severity: "residualSeverity", riskLevel: "residualRiskLevel" };

/** 계산 척도(곱·합·행렬표 + 가능성 축 값) — scale-spec.computes 와 같은 판단을 입력 모양으로 */
function computesInput(scale: QualityScaleInput | undefined): boolean {
  return shapeOfInput(scale) === "frequency_severity" && scale?.formula != null && Boolean(axesOf(scale).find((a) => a.key === "likelihood")?.values?.length);
}

const PURE_NUMBER = /^-?\d+(?:\.\d+)?$/u;

/**
 * 적힌 위험성 점수와 가능성·중대성 계산값을 견준다. 한 칸에 여러 값을 적은 것(「9\n(Ⅲ)」·「1 · 4 · 4」·「5 × 2 = 10 높은 위험」)은
 * 점수를 나눠 본다(원값은 그대로). 곱·합 척도는 숫자 하나도 보고, 행렬표 척도는 칸이 글자라 점수를 함께 적은 경우만 곱으로 본다.
 */
function scoreMismatch(scale: QualityScaleInput | undefined, l: unknown, s: unknown, written: unknown): { written: string; computed: number } | null {
  if (!scale || !scale.formula || blank(written)) return null;
  const text = String(written).trim();
  if (scale.formula === "matrix" && PURE_NUMBER.test(text)) return null;
  const score = writtenScore(text);
  if (score === null) return null;
  const axes = axesOf(scale);
  const pick = (key: string, v: unknown) => axes.find((a) => a.key === key)?.values?.find((x) => String(x).trim() === String(v ?? "").trim());
  const ln = Number(pick("likelihood", l));
  const sn = Number(pick("severity", s));
  if (blank(l) || blank(s) || !Number.isFinite(ln) || !Number.isFinite(sn)) return null;
  const computed = scale.formula === "sum" ? ln + sn : ln * sn;
  return score === computed ? null : { written: text.replace(/\s*\r?\n\s*/gu, " "), computed };
}

/** 입력 척도의 전체 명세 — 준 것 → 내장 척도 → 산식·축만(경계 없음) */
function specOfInput(scale: QualityScaleInput): ScaleSpec {
  if (scale.spec) return scale.spec;
  if (scale.scaleKey && isScaleId(scale.scaleKey)) return BUILTIN_SPECS[scale.scaleKey];
  return { key: scale.scaleKey ?? "", name: "", method: "", formula: scale.formula, axes: axesOf(scale) as ScaleSpec["axes"], bands: [], matrix: null, gradeLabels: [], acceptableBoundary: null };
}

/** 곱·합 점수(행렬표·계산 못 함은 null) */
function scoreOf(spec: ScaleSpec, l: unknown, s: unknown): number | null {
  if (spec.formula === "matrix") return null;
  const value = computeLevel(spec, l, s);
  return typeof value === "number" ? value : null;
}

/**
 * 척도에 허용 경계가 없을 때 — 그 서식에서 사람이 「허용」으로 표시한 행의 위험성 최고 점수.
 * 허용·불가 행이 둘 다 있고 점수로 깔끔히 갈릴 때만(허용 최고 < 불가 최저) 낸다. 판단이 섞이면 null(규칙을 돌리지 않는다)
 */
function acceptedCeiling(spec: ScaleSpec, rows: QualityRowInput[]): number | null {
  const scores = (kind: QualityRowInput["acceptable"]) =>
    rows.filter((r) => r.acceptable === kind).map((r) => scoreOf(spec, r.scale.likelihood, r.scale.severity)).filter((n): n is number => n !== null);
  const accepted = scores("acceptable");
  const unaccepted = scores("unacceptable");
  if (!accepted.length || !unaccepted.length) return null;
  const ceiling = Math.max(...accepted);
  return ceiling < Math.min(...unaccepted) ? ceiling : null;
}

const DONE_STATUS = new Set(["effect_verified"]);

/** 안내서 53~55쪽 이행 증거 — 오늘까지의 완료일(연도 없는 월·일도 실제 있는 날짜면 인정) · 오늘까지이고 완료일보다 앞서지 않는 확인일 */
export function implementationEvidence(fields: QualityRowInput["fields"], today: string): { completed: boolean; verified: boolean; implemented: boolean } {
  const completedOn = parseLooseDate(fields.completedDate);
  const completed = (completedOn !== null && completedOn <= today) || isMonthDay(fields.completedDate);
  const verifiedOn = parseLooseDate(fields.verificationDate);
  const verified = verifiedOn !== null && verifiedOn <= today && (completedOn === null || completedOn <= verifiedOn);
  return { completed, verified, implemented: completed || verified };
}

/**
 * OPS ②-2 「추가 조치 없음」·「현재 조치 유지」는 결정 기록이다 — 감소대책 담당·기한 누락으로 보지 않는다.
 * 등급 있는 척도는 허용으로 표시된 행, 또는 허용 여부가 미정이지만 현재 위험성이 척도 허용 경계 안인 행만.
 * 미정·조건부·불가인 고위험 행이 「현 수준 유지」만 적었으면 그대로 누락으로 본다(검수 261128 2번)
 */
function isNoFurtherAction(row: QualityRowInput, scale: QualityScaleInput | undefined, actions: readonly QualityActionInput[]): boolean {
  const levelless = shapeOfInput(scale) === "none";
  const decidedNoAction =
    levelless || row.acceptable === "acceptable" || (row.acceptable === "unknown" && scale !== undefined && withinBoundary(specOfInput(scale), { likelihood: row.scale.likelihood, severity: row.scale.severity, level: row.scale.riskLevel }) === true);
  return decidedNoAction && actions.length === 0 && NO_FURTHER_ACTION.test(row.fields.controlMeasure ?? "");
}

/**
 * 노동부 안내서(2026.12.) 61쪽 — 평가 결과로 남길 다섯 항목이 저장된 칸으로 채워졌는지.
 * 품질 점검과 같은 입력·같은 판정(현재 척도·허용 경계·이행 날짜)을 쓴다. 명단·서명부 같은 사람 확인은 하지 않는다.
 */
export function retentionProgress(input: QualityInput): { label: string; recorded: boolean }[] {
  const scaleById = new Map(input.scales.map((s) => [s.id, s]));
  const actionsByRow = new Map<string, QualityActionInput[]>();
  for (const a of input.actions) actionsByRow.set(a.assessmentId, [...(actionsByRow.get(a.assessmentId) ?? []), a]);
  const people = input.participation.filter((p) => (p.participantCount ?? 0) > 0);
  // 대표 요구 여부는 0명 기록까지 본다(RQ-P04·P05 와 같은 기록 집합)
  const represented = input.participation.some((p) => typeof p.workerRepRequested === "boolean")
    && !input.participation.some((p) => p.workerRepRequested && p.workerRepParticipated !== true);
  const rows = input.rows;
  const every = (predicate: (row: QualityRowInput) => boolean) => rows.length > 0 && rows.every(predicate);
  const scaleOf = (row: QualityRowInput) => (row.scaleId ? scaleById.get(row.scaleId) : undefined);
  return [
    { label: "실시 시기·담당자", recorded: !blank(input.cycle.conductedFrom) && !blank(input.cycle.personInCharge) },
    { label: "참여 근로자·근로자대표", recorded: represented && PARTICIPATION_STAGES.every((s) => people.some((p) => p.stage === s.key)) },
    { label: "유해·위험 요인", recorded: every((r) => !blank(r.fields.hazard)) },
    // 지금 척도 기준 — OPS(수준 칸 없음)면 추가 개선 필요 여부, 등급 있는 척도면 위험성 수준
    { label: "위험성 수준 결정 결과", recorded: every((r) => shapeOfInput(scaleOf(r)) === "none" ? Boolean(r.ops?.needsImprovement) : !blank(r.scale.riskLevel)) },
    { label: "개선대책 수립 내용·이행 결과", recorded: every((r) => {
      const actions = actionsByRow.get(r.id) ?? [];
      if (actions.length) return actions.every((a) => !blank(a.measure) && ["evidence_submitted", "effect_verified"].includes(a.status));
      if (blank(r.fields.controlMeasure)) return false;
      return isNoFurtherAction(r, scaleOf(r), actions) || implementationEvidence(r.fields, input.today).implemented;
    }) }
  ];
}

export function evaluateQuality(input: QualityInput): QualityFinding[] {
  const findings: QualityFinding[] = [];
  const add = (ruleId: QualityRuleId, level: QualityLevel, target: QualityTarget, message: string, basis: QualityBasis[] = [], field?: LedgerField | ScaleAxis) =>
    findings.push({ ruleId, level, target, message, basis, ...(field ? { field } : {}) });
  const cycle = { kind: "cycle" } as const;
  const B = QUALITY_BASIS;

  // ── 회차 ──
  if (blank(input.cycle.conductedFrom)) add("RQ-C01", "required", cycle, "위험성평가 실시 시기가 비어 있습니다. 확인 필요", [B.record37_4]);
  if (blank(input.cycle.personInCharge)) add("RQ-C02", "required", cycle, "위험성평가 담당자가 비어 있습니다. 확인 필요", [B.record37_4]);
  const scaleById = new Map(input.scales.map((s) => [s.id, s]));
  // 3단계·체크리스트·핵심요인 기술법(OPS)은 산식이 없어도 등록된 척도다(scale-spec 모양으로 본다)
  const unregistered = input.rows.filter((r) => !r.scaleId || shapeOfInput(scaleById.get(r.scaleId)) === "unregistered").length;
  if (unregistered > 0) add("RQ-C03", "warning", cycle, `척도(산식)가 등록되지 않은 행이 ${unregistered}개 있습니다 — 원값만 보존하고 회차 비교는 하지 않습니다. 확인 필요`);

  if (input.checkTaskClassification && input.rows.length && !input.rows.some((r) => isNonRoutineTask(r.fields.taskType))) {
    add("RQ-C04", "warning", cycle, "비정형 작업으로 표시한 행이 없습니다. 청소·수리처럼 평소와 다른 작업이 있는지 확인 필요");
  }

  // ── 참여 ── 참여 인원 0명 기록은 참여가 아니다
  const participation = input.participation.filter((p) => p.participantCount === undefined || p.participantCount > 0);
  if (participation.length === 0) {
    add("RQ-P01", "required", cycle, "근로자 참여 기록이 없습니다. 확인 필요", [B.record37_4, B.participation6]);
  } else {
    for (const stage of PARTICIPATION_STAGES) {
      if (!participation.some((p) => p.stage === stage.key)) add("RQ-P02", "warning", cycle, `「${stage.label}」 단계의 근로자 참여 기록이 없습니다. 확인 필요`, [B.participation6]);
    }
    const walk = participation.some((p) => p.method === "site_walkthrough");
    const excused = participation.some((p) => !blank(p.walkthroughExceptionReason));
    if (!walk && !excused) add("RQ-P03", "warning", cycle, "사업장 순회 점검 참여 기록도, 순회 점검을 못 한 사정도 없습니다. 확인 필요", [B.walkthrough37_2]);
    // 0명 기록의 요구 여부도 본다 — RQ-P05 와 같은 기록 집합
    if (input.participation.every((p) => p.workerRepRequested === null)) add("RQ-P04", "warning", cycle, "근로자대표의 참여 요구 여부가 기록되지 않았습니다. 확인 필요", [B.workerRep36_3, B.record37_4]);
  }

  // MOEL guide pp. 28–29: a representative's request is independent of the worker headcount.
  if (input.participation.some(p => p.workerRepRequested && p.workerRepParticipated !== true))
    add("RQ-P05", "warning", cycle, "근로자대표가 참여를 요구했으나 참여가 확인되지 않았습니다. 참여와 일정·범위·방법 협의 증빙 확인 필요", [B.workerRep36_3]);

  // ── 공유 ──
  if (!input.sharing.some((s) => s.timing === "before")) add("RQ-S01", "warning", cycle, "실시 전 공유(일정) 기록이 없습니다. 확인 필요", [B.share37_3Before, B.share17]);
  const after = input.sharing.filter(s => s.timing === "after");
  if (!after.some(s => s.resultSharingMethod === true))
    add("RQ-S02", "warning", cycle, after.length
      ? "이번 회차의 네 항목을 모두 공유했는지 기록에서 알 수 없습니다. 결과 공유 확인 필요"
      : "실시 후 공유(결과) 기록이 없습니다. 확인 필요", [B.share37_3After, B.share17]);
  if (!input.sharing.some((s) => s.forNewOrChangedWorkers)) add("RQ-S03", "warning", cycle, "신규 채용·작업 변경 근로자에 대한 공유 기록이 없습니다(해당자가 없으면 무시). 확인 필요", [B.share17_2]);

  // ── 행 ──
  const actionsByRow = new Map<string, QualityActionInput[]>();
  for (const action of input.actions) actionsByRow.set(action.assessmentId, [...(actionsByRow.get(action.assessmentId) ?? []), action]);
  const ceilingByScale = new Map<string, number | null>();

  for (const row of input.rows) {
    const target: QualityTarget = { kind: "row", assessmentId: row.id, anchorRow: row.anchorRow, hazardId: row.hazardId };
    const where = row.anchorRow ? `${row.anchorRow}행` : "추가한 행";
    const actions = actionsByRow.get(row.id) ?? [];
    const hasMeasure = !blank(row.fields.controlMeasure) || actions.length > 0;

    // 핵심요인 기술법(OPS)처럼 위험성 수준 칸이 없는 척도는 수준 공란을 누락으로 보지 않는다(개선 전·후 모두)
    const scale = row.scaleId ? scaleById.get(row.scaleId) : undefined;
    const levelless = shapeOfInput(scale) === "none";
    if (!levelless && blank(row.scale.riskLevel)) add("RQ-R01", "required", target, `${where}: 위험성 수준(결정 결과)이 비어 있습니다. 확인 필요`, [B.record37_4, B.share37_3After], "riskLevel");
    if (input.checkTaskClassification) {
      // 세부작업은 나눠 적을 때만 쓰는 칸이라 빈칸을 경고하지 않는다(공종·작업만)
      // 「처음 만들어요」 행은 고른 일이 공종 칸에 있어 작업 칸이 늘 비므로, 공종이 있으면 작업 빈칸을 알리지 않는다(261223)
      const missing = TASK_CLASS_FIELDS.filter((key) => key !== "taskDetail" && blank(row.fields[key])
        && !(key === "task" && row.firstTime && !blank(row.fields.process)));
      if (missing.length) add("RQ-R15", "warning", target, `${where}의 ${missing.map((key) => TASK_CLASSIFICATION[key]).join("·")} 칸이 비어 있습니다. 분류 확인 필요`, [], missing[0]);
    }
    if (row.recommended && String(row.scale.riskLevel ?? "") === String(row.recommended.riskLevel) && row.acceptable === row.recommended.acceptable) {
      add("RQ-R16", "warning", target, `${where}: 위험성 「${String(row.recommended.riskLevel)}」·허용 여부가 추천값 그대로입니다. 현장 사정에 맞는지 확인 필요`, [], "riskLevel");
    }
    if (row.needsFieldCheck) {
      const message = row.needsFieldCheck === "situation"
        ? `${where}: 위험이 생기는 상황을 현장에서 확인해 적어 주세요.`
        : `${where}: 「${String(row.fields.hazard ?? "").slice(0, 40)}」 위험이 실제로 있는지 아직 모릅니다. 현장에서 확인 필요`;
      add("RQ-R14", "warning", target, message, [], "hazard");
    }
    if (row.acceptable === "unknown") add("RQ-R09", "warning", target, `${where}: 허용 가능 여부가 정해지지 않았습니다. 확인 필요`);
    if (row.acceptable !== "acceptable" && !hasMeasure) add("RQ-R02", "required", target, `${where}: 허용 가능으로 표시되지 않았는데 감소대책이 없습니다. 확인 필요`, [B.record37_4, B.share37_3After], "controlMeasure");
    // OPS ②-2 「추가 조치 없음」·「현재 조치 유지」는 결정 기록이다 — 감소대책 담당·기한 누락으로 보지 않는다.
    // 등급 있는 척도는 허용으로 표시된 행, 또는 허용 여부가 미정이지만 현재 위험성이 척도 허용 경계 안인 행만.
    // 미정·조건부·불가인 고위험 행이 「현 수준 유지」만 적었으면 그대로 누락으로 본다(검수 261128 2번)
    const noFurtherAction = isNoFurtherAction(row, scale, actions);
    if (hasMeasure && !noFurtherAction) {
      const ownerKnown = !blank(row.fields.owner) || (actions.length > 0 && actions.every((a) => !blank(a.owner)));
      const dueKnown = !blank(row.fields.due) || (actions.length > 0 && actions.every((a) => !blank(a.dueOn)));
      if (!ownerKnown) add("RQ-R03", "required", target, `${where}: 감소대책 담당이 비어 있습니다. 확인 필요`, [], "owner");
      if (!dueKnown) add("RQ-R04", "required", target, `${where}: 감소대책 기한이 비어 있습니다. 확인 필요`, [], "due");
      if (!levelless && blank(row.scale.residualRiskLevel)) add("RQ-R07", "warning", target, `${where}: 개선 후 위험성이 비어 있습니다. 확인 필요`, [], "residualRiskLevel");
    }

    for (const axis of axesOf(scale)) {
      if (!Array.isArray(axis.values) || axis.values.length === 0) continue;
      const allowed = axis.values.map((v) => String(v).trim());
      for (const key of [axis.key, RESIDUAL_OF[axis.key]].filter(Boolean)) {
        const value = row.scale[key as ScaleAxis];
        if (blank(value)) continue;
        if (!allowed.includes(String(value).trim())) add("RQ-R05", "warning", target, `${where}: ${AXIS_LABEL[key as ScaleAxis] ?? key} 값 「${String(value)}」이(가) 척도 범위(${allowed.join("·")}) 밖입니다. 확인 필요`, [], key as ScaleAxis);
      }
    }

    // 계산 척도에서 개선 후 위험성만 적고 개선 후 가능성·중대성이 없으면 계산하지 못한 값이다(적힌 값은 보존한다)
    if (computesInput(scale) && !blank(row.scale.residualRiskLevel) && blank(row.scale.residualLikelihood) && blank(row.scale.residualSeverity)) {
      add("RQ-R11", "warning", target, `${where}: 개선 후 위험성 「${String(row.scale.residualRiskLevel).trim()}」은(는) 적혀 있지만 개선 후 가능성·중대성이 없어 척도로 계산하지 못했습니다. 확인 필요`, [], "residualRiskLevel");
    }
    for (const phase of [
      { word: "위험성", axis: "riskLevel" as const, l: row.scale.likelihood, s: row.scale.severity, level: row.scale.riskLevel },
      { word: "개선 후 위험성", axis: "residualRiskLevel" as const, l: row.scale.residualLikelihood, s: row.scale.residualSeverity, level: row.scale.residualRiskLevel }
    ]) {
      const mismatch = scoreMismatch(scale, phase.l, phase.s, phase.level);
      if (mismatch) add("RQ-R12", "warning", target, `${where}: 서식에 적힌 ${phase.word} 「${mismatch.written}」이(가) 가능성·중대성으로 계산한 값(${mismatch.computed})과 다릅니다. 확인 필요`, [], phase.axis);
    }

    // 감소대책 뒤에도 개선 후 위험성이 허용 기준 밖 — 척도 허용 경계(조건부 등급은 사람이 판단 → 넘긴다), 경계가 없으면 서식의 허용 표시로
    if (scale && !blank(row.scale.residualLikelihood) && !blank(row.scale.residualSeverity)) {
      const spec = specOfInput(scale);
      const residual = { likelihood: row.scale.residualLikelihood, severity: row.scale.residualSeverity };
      const shown = blank(row.scale.residualRiskLevel) ? String(computeLevel(spec, residual.likelihood, residual.severity) ?? "") : String(row.scale.residualRiskLevel).trim();
      if (spec.acceptableBoundary) {
        if (withinBoundary(spec, residual) === false) {
          add("RQ-R13", "warning", target, `${where}: 감소대책 뒤 개선 후 위험성 「${shown}」이(가) 척도의 허용 기준보다 높아요. 추가 대책이나 판단이 있는지 확인 필요`, [], "residualRiskLevel");
        }
      } else {
        if (!ceilingByScale.has(scale.id)) ceilingByScale.set(scale.id, acceptedCeiling(spec, input.rows.filter((r) => r.scaleId === scale.id)));
        const ceiling = ceilingByScale.get(scale.id) ?? null;
        const score = scoreOf(spec, residual.likelihood, residual.severity);
        if (ceiling !== null && score !== null && score > ceiling) {
          add("RQ-R13", "warning", target, `${where}: 감소대책 뒤 개선 후 위험성 「${shown}」이(가) 이 서식에서 허용으로 표시한 가장 높은 위험성(${ceiling})보다 높아요. 추가 대책이나 판단이 있는지 확인 필요`, [], "residualRiskLevel");
        }
      }
    }

    // 조치 행이 있으면 사람이 고른 대책 단계로, 없으면(체험 경로·파일만 올린 회차) 대책 칸 글자로 본다
    const staged = actions.filter((a) => a.controlStage !== null);
    const ppeOnly = actions.length > 0 ? staged.length > 0 && staged.every((a) => a.controlStage === "ppe") : ppeOnlyMeasure(row.fields.controlMeasure);
    if (row.acceptable === "unacceptable" && ppeOnly) {
      add("RQ-R06", "warning", target, `${where}: 허용 불가 위험인데 감소대책이 개인보호구뿐이에요. 설비를 고치거나 작업 방법을 바꾸는 대책(공학적·관리적)이 있는지 확인 필요`, [B.order12], "controlMeasure");
    }

    // 안내서 53~55쪽 — 늦어지는 개선에는 잠정조치를, 이행 뒤에는 위험 감소 확인을 요구한다(경고만)
    // 이행 증거 = 오늘까지의 완료일(연도 없는 월·일도 실제 있는 날짜면 인정) · 오늘까지이고 완료일보다 앞서지 않는 확인일
    const { verified, implemented } = implementationEvidence(row.fields, input.today);
    const pending = actions.length ? actions.some(a => !["effect_verified", "evidence_submitted"].includes(a.status)) : !implemented;
    if (row.acceptable === "unacceptable" && pending && blank(row.fields.interimMeasure)) {
      add("RQ-R17", "warning", target, `${where}: 개선에 상당한 시간이 걸리면 잠정조치를 하고 작업 재개 전 근로자와 위험 감소 여부 확인 필요`, [], "interimMeasure");
    }
    const verify = actions.length ? actions.some(a => a.status === "evidence_submitted" || a.status === "redo")
      : implemented && (!verified || (!levelless && blank(row.scale.residualRiskLevel)));
    const unchanged = !levelless && !blank(row.scale.residualRiskLevel) && String(row.scale.riskLevel).trim() === String(row.scale.residualRiskLevel).trim();
    if (!noFurtherAction && (verify || (row.acceptable !== "acceptable" && unchanged && (implemented || actions.some(a => a.status === "effect_verified"))))) {
      add("RQ-R18", "warning", target, `${where}: 이행 후 위험이 허용 가능한 수준으로 줄었는지, 줄지 않았다면 추가 조치했는지 확인 필요`, [], "verificationDate");
    }

    // 조치 행이 없을 때만 원장 칸의 기한·완료일로 본다(조치 행이 있으면 조치마다 아래에서 본다)
    // 완료 증거 = 완료일 또는 이행 확인 일자(완료일 열 없이 「이행 확인 / 확인 일자」만 있는 서식)
    if (actions.length === 0) {
      const due = parseLooseDate(row.fields.due);
      const done = !blank(row.fields.completedDate) || !blank(row.fields.verificationDate);
      if (due && due < input.today && !done) add("RQ-R08", "warning", target, `${where}: 감소대책 기한(${due})이 지났는데 완료일·확인 일자가 없습니다. 확인 필요`, [], "due");
      // 연도를 짐작해 날짜로 바꾸지 않는다 — 기한 경과 점검에서 조용히 빠지지 않게 따로 알린다
      if (!due && !blank(row.fields.due) && !done) {
        add("RQ-R10", "warning", target, `${where}: 감소대책 기한 「${String(row.fields.due).trim()}」을(를) 날짜(연·월·일)로 읽을 수 없어 기한 경과를 점검하지 못했습니다. 기한 형식 확인 필요`, [], "due");
      }
    }
  }

  // 보류(on_hold)도 끝난 것이 아니다 — 기한이 지나면 그대로 경고한다(멈춘 사실을 메시지에 밝힌다)
  for (const action of input.actions) {
    if (action.dueOn && action.dueOn < input.today && !DONE_STATUS.has(action.status)) {
      const held = action.status === "on_hold" ? "(보류 중)" : "";
      add("RQ-R08", "warning", { kind: "action", actionId: action.id, assessmentId: action.assessmentId }, `조치 「${action.measure.slice(0, 40)}」의 기한(${action.dueOn})이 지났는데 효과 확인 전입니다${held}. 확인 필요`);
    }
  }
  if (input.content) findings.push(...evaluateContentQuality(input.rows, input.scales, input.content));
  return findings;
}

// ── 확정 정책(PRD §13-2 미결) ───────────────────────────────

/** reason = 필수 누락이 있으면 사유를 적어야 확정(기본) · block = 필수 누락이 있으면 확정 불가 */
export const QUALITY_POLICIES = ["reason", "block"] as const;
export type QualityPolicy = (typeof QUALITY_POLICIES)[number];
export const DEFAULT_QUALITY_POLICY: QualityPolicy = "reason";

/** 설정 한 줄로 바꾼다: SAFECLAW_RISK_CONFIRM_POLICY=reason|block (모르는 값은 기본) */
export function qualityPolicyFromEnv(env: Record<string, string | undefined>): QualityPolicy {
  const value = env.SAFECLAW_RISK_CONFIRM_POLICY;
  return (QUALITY_POLICIES as readonly string[]).includes(value ?? "") ? (value as QualityPolicy) : DEFAULT_QUALITY_POLICY;
}

export type QualityGate = { allowed: true; reasonRequired: boolean } | { allowed: false; code: "QUALITY_BLOCKED" | "QUALITY_REASON_REQUIRED" };

export function qualityGate(findings: QualityFinding[], policy: QualityPolicy, reason: string | null | undefined): QualityGate {
  const required = findings.some((f) => f.level === "required");
  if (!required) return { allowed: true, reasonRequired: false };
  if (policy === "block") return { allowed: false, code: "QUALITY_BLOCKED" };
  return blank(reason) ? { allowed: false, code: "QUALITY_REASON_REQUIRED" } : { allowed: true, reasonRequired: true };
}

export function summarize(findings: QualityFinding[]) {
  return { required: findings.filter((f) => f.level === "required").length, warning: findings.filter((f) => f.level === "warning").length };
}
