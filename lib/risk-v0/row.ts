// 위험성평가 v0 행 모델 — 방법 공통 칸(scaleId·허용 여부)과 방법 고유 칸(raw)을 나눈다(사양 §2).
// hazardId 는 controlId 와 다른 새 칸이다. controlId 는 기존 게이트가 덮어쓰므로 옮기기만 한다.
import type { RiskAssessmentRow } from "@/lib/risk-assessment-schema";
import { getScale, type RawValues, type ScaleId } from "@/lib/risk-v0/scale-registry";

/**
 * 허용 가능 여부는 사람이 정한다. 점수로 만들지 않는다.
 * conditional = 조건부 허용(사전에 정한 판단 기준이 「조건부」로 둔 등급을 사람이 그렇게 판단한 것) · unknown = 아직 정하지 않음
 */
export const RISK_V0_ACCEPTABLE = ["acceptable", "unacceptable", "conditional", "unknown"] as const;
export type RiskV0Acceptable = (typeof RISK_V0_ACCEPTABLE)[number];

/** 대책 단계 ①제거·대체 ②공학적 ③관리적 ④개인보호구. */
export type RiskV0ControlStage = "elimination" | "engineering" | "administrative" | "ppe";

/**
 * 원본 행 앵커 — 파일 sha256(64자)·시트·행 번호, 칸 주소는 엔진이 준 그대로(선택).
 * 원장의 ra_assessments.anchor_sha256·anchor_sheet·anchor_row·anchor_cell 과 같은 모양이다.
 */
export type SourceAnchor = { fileSha256: string; sheet: string; row: number; cell?: string };

const SHA256_PATTERN = /^[0-9a-f]{64}$/u;

export function isSha256(value: string): boolean {
  return SHA256_PATTERN.test(value);
}

/** 사람이 읽는 앵커 키 `sha12:시트:행`. 같은 파일·시트·행이면 같다. 위험요인 id 가 아니다. */
export function anchorKey(anchor: SourceAnchor): string {
  return `${anchor.fileSha256.slice(0, 12)}:${anchor.sheet}:${anchor.row}`;
}

/** 표시용 원문 위치 `sha12:시트!칸`(칸이 없으면 `R행`). */
export function anchorText(anchor: SourceAnchor): string {
  return `${anchor.fileSha256.slice(0, 12)}:${anchor.sheet}!${anchor.cell ?? `R${anchor.row}`}`;
}

/** 회차 안에서 행을 가리키는 키 — 위험요인 id(확정 때 발급)가 있으면 그것, 없으면 앵커 키. 둘 다 없으면 오류. */
export function rowKey(row: Pick<RiskV0Row, "hazardId" | "sourceAnchor">): string {
  if (row.hazardId) return row.hazardId;
  if (row.sourceAnchor) return anchorKey(row.sourceAnchor);
  throw new Error("행 식별 불가 — 위험요인 id 도 원본 앵커도 없다");
}

export type RiskV0Row = {
  // 식별
  /** 위험요인 고정 id(uuid). 회차 확정 때 원장(ra_hazards)이 발급한다. 초안 행에는 없다. */
  hazardId?: string;
  sourceAnchor?: SourceAnchor;
  controlId?: string;
  // 대상
  location: string;
  process: string;
  task: string;
  equipment: string;
  // 파악
  hazardCategory: string;
  cause: string;
  accidentType: string;
  /** 위험한 상황과 결과 */
  hazard: string;
  identificationMethod: string;
  workerReported: boolean | null;
  // 현재 조치
  currentControls: string;
  // 결정 공통
  method: string;
  scaleId: ScaleId;
  acceptable: RiskV0Acceptable;
  // 결정 고유 — 원값 그대로
  raw: RawValues;
  // 대책
  controlMeasure: string;
  controlStage: RiskV0ControlStage | null;
  legalRequirement: string;
  interimMeasure: string;
  // 실행
  owner: string;
  due: string;
  completedDate: string;
  // Export-only metadata. Kept separate from the assessment used for revision comparison.
  execution?: {
    actions: Pick<import("@/lib/risk-v0/ledger-store").ActionRow, "measure" | "control_stage" | "owner" | "due_on" | "status" | "effect_checked_on" | "effect_checked_by">[];
    from?: string | null;
    today: string;
  };
  /** 개선 후 결정(같은 척도의 원값) */
  residualRaw?: RawValues;
  verificationChecker: string;
  verificationDate: string;
  workerRepConfirmed: boolean | null;
  // 근거(선택)
  evidenceRefs?: string[];
};

const GENERATED_SCALE: ScaleId = "safeclaw_5x5";

/** 기존 5×5 생성 행을 v0 행으로 옮긴다. 입력은 읽기만 한다. */
export function fromGeneratedRow(row: RiskAssessmentRow, hazardId?: string): RiskV0Row {
  const scale = getScale(GENERATED_SCALE);
  const hasResidual =
    row.residualLikelihood !== undefined || row.residualSeverity !== undefined || row.residualRiskLevel !== undefined;

  const converted: RiskV0Row = {
    ...(hazardId !== undefined ? { hazardId } : {}),
    location: row.location,
    process: row.process,
    task: row.task,
    equipment: row.equipment,
    hazardCategory: row.fourM,
    cause: "",
    accidentType: row.accidentType,
    hazard: row.hazard,
    identificationMethod: "",
    workerReported: null,
    currentControls: row.currentControls,
    method: scale?.method ?? "",
    scaleId: GENERATED_SCALE,
    acceptable: "unknown",
    raw: { likelihood: row.likelihood, severity: row.severity, riskLevel: row.riskLevel },
    controlMeasure: row.additionalControls,
    controlStage: null,
    legalRequirement: "",
    interimMeasure: "",
    owner: row.owner,
    due: row.due,
    completedDate: "",
    verificationChecker: row.verificationChecker,
    verificationDate: row.verificationDate,
    workerRepConfirmed: null,
    evidenceRefs: [...row.evidenceRefs]
  };
  if (row.controlId !== undefined) converted.controlId = row.controlId;
  if (hasResidual) {
    converted.residualRaw = {
      likelihood: row.residualLikelihood,
      severity: row.residualSeverity,
      riskLevel: row.residualRiskLevel
    };
  }
  return converted;
}
