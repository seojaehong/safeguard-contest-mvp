// 위험성평가 v0 행 모델 — 방법 공통 칸(scaleId·허용 여부)과 방법 고유 칸(raw)을 나눈다(사양 §2).
// hazardId 는 controlId 와 다른 새 칸이다. controlId 는 기존 게이트가 덮어쓰므로 옮기기만 한다.
import type { RiskAssessmentRow } from "@/lib/risk-assessment-schema";
import { getScale, type RawValues, type ScaleId } from "@/lib/risk-v0/scale-registry";

/** 허용 가능 여부는 사람이 정한다. 점수로 만들지 않는다. */
export type RiskV0Acceptable = "acceptable" | "unacceptable" | "unknown";

/** 대책 단계 ①제거·대체 ②공학적 ③관리적 ④개인보호구. */
export type RiskV0ControlStage = "elimination" | "engineering" | "administrative" | "ppe";

/** 원문 위치 — 파일 sha256 앞 12자·시트·칸(엔진이 준 주소 그대로). */
export type SourceAnchor = { fileSha12: string; sheet: string; cell: string };

export type RiskV0Row = {
  // 식별
  hazardId: string;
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
export function fromGeneratedRow(row: RiskAssessmentRow, hazardId: string): RiskV0Row {
  const scale = getScale(GENERATED_SCALE);
  const hasResidual =
    row.residualLikelihood !== undefined || row.residualSeverity !== undefined || row.residualRiskLevel !== undefined;

  const converted: RiskV0Row = {
    hazardId,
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
