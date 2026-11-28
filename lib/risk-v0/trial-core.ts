// 저장 없는 점검 코어 — 추출 결과 한 시트분과 그 시트 제안(proposal.ts)으로 행 초안 → 척도 제안 → 품질 점검을 메모리에서 돈다.
// 견본 체험(sample-trial)과 내 서식 점검(브라우저 Worker 결과)이 함께 쓴다. 시트·머리행·끝 행은 고정하지 않고 제안을 따른다.
// 파일에 없는 회차 기록(실시일·담당자·조치·참여·공유)은 비워 둔다 — 그래서 회차 단위 결과는 행 결과와 따로 묶는다.
// ★ 순수 모듈 — 서버 전용 모듈(ledger-service·office-worker-client·file-store)과 네트워크·저장 API 를 쓰지 않는다.
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import { decideSheets, proposeFromExtract, type ProposalSheetInfo, type SheetDecision, type SheetProposal } from "@/lib/risk-v0/proposal";
import { evaluateQuality, type QualityFinding } from "@/lib/risk-v0/quality";
import { evaluateContentQuality } from "@/lib/risk-v0/quality-content";
import { PROCESS_HARM_REFERENCE } from "@/lib/risk-v0/process-harm-reference";
import { BUILTIN_SPECS, suggestScale } from "@/lib/risk-v0/scale-spec";
import { buildRowDrafts, type SheetBinding } from "@/lib/risk-v0/sheet-binding";

/** 저장하지 않으므로 원본 해시 자리는 0 으로 채운다 */
const NO_FILE_SHA = "0".repeat(64);
const TRIAL_SCALE_ID = "trial-scale";

export type TrialCoreResult = {
  sheet: string;
  binding: SheetBinding & { score: number };
  scaleId: string | null;
  rowCount: number;
  /** evaluateQuality 가 낸 순서 그대로 전부 */
  findings: QualityFinding[];
  /** 행에 걸린 결과 */
  rowFindings: QualityFinding[];
  /** 회차 단위 결과(파일에 없는 회차 기록) — 「빠진 곳」 수에 넣지 않는다 */
  cycleFindings: QualityFinding[];
  /** 내용 점검(RQ-Q*) 후보 — 참고 데이터가 없어 Q04~Q07 만 돈다. findings·missing 에 넣지 않는다(누락이 아니라 의심) */
  contentFindings: QualityFinding[];
  /** 빠진 곳 = 행 결과 건수 */
  missing: number;
  /** 근거 조문 = 결과 전부에 걸린 서로 다른 조문 수 */
  basisCount: number;
};

/** 한 시트를 점검한다. 채택 행이 없거나 위험요인 열이 없으면 예외 없이 빈 행 결과를 낸다. today = KST YYYY-MM-DD */
export function runTrialCore(extract: ExtractXlsxRowsResult, sheetInfo: ProposalSheetInfo, proposal: SheetProposal, today: string): TrialCoreResult {
  const binding = proposal.binding;
  const hasHazard = binding.columns.some((c) => c.target === "field:hazard");
  const drafts = hasHazard && proposal.rows.adopted.length ? buildRowDrafts(extract, binding, { fileSha256: NO_FILE_SHA, adoptedRows: proposal.rows.adopted }) : [];
  const samples = (col: string) => drafts.map((d) => d.cells[col]?.raw ?? null);
  const suggestion = suggestScale(binding.columns.map((c) => ({ header: c.header, target: c.target, samples: samples(c.col) })));
  const spec = suggestion ? BUILTIN_SPECS[suggestion.id] : null;
  const scales = spec ? [{ id: TRIAL_SCALE_ID, formula: spec.formula, axes: spec.axes, scaleKey: spec.key }] : [];
  const rows = drafts.map((d) => ({
    id: `row-${d.anchor.row}`,
    hazardId: null,
    anchorRow: d.anchor.row,
    scaleId: spec ? TRIAL_SCALE_ID : null,
    // 서식의 허용 여부 열이 묶였으면 그 값, 없으면 unknown(교차시험 261128 C3)
    acceptable: d.acceptable,
    fields: { ...d.fields },
    scale: { ...d.scale }
  }));
  const findings = evaluateQuality({ cycle: { conductedFrom: null, personInCharge: null }, scales, rows, actions: [], participation: [], sharing: [], today });
  // 내용 점검은 따로 — 익명 체험에는 라이브러리 참고 데이터·직전 회차가 없어 Q01~Q03 은 건너뛰고, 공정별 흔한 위험은 오프라인 표(Q09)로 본다
  const contentFindings = evaluateContentQuality(rows, scales, { processReference: PROCESS_HARM_REFERENCE });
  const rowFindings = findings.filter((f) => f.target.kind === "row");
  const cycleFindings = findings.filter((f) => f.target.kind !== "row");
  return {
    sheet: sheetInfo.name,
    binding,
    scaleId: suggestion?.id ?? null,
    rowCount: drafts.length,
    findings,
    rowFindings,
    cycleFindings,
    contentFindings,
    missing: rowFindings.length,
    basisCount: new Set(findings.flatMap((f) => f.basis.map((b) => b.ref))).size
  };
}

export type TrialSheet = { info: ProposalSheetInfo; extract: ExtractXlsxRowsResult };

export type TrialSheetsResult = {
  proposals: SheetProposal[];
  decisions: SheetDecision[];
  /** 채택 시트가 없거나 채택 시트에 평가 행이 없으면 null */
  adopted: { sheet: string; proposal: SheetProposal; result: TrialCoreResult } | null;
};

/** 파일 전체 — 시트마다 로그인 경로와 같은 제안(proposeFromExtract)·시트 결정(decideSheets)으로 고른 시트를 점검한다 */
export function runTrialSheets(sheets: readonly TrialSheet[], today: string): TrialSheetsResult {
  const proposals = sheets.map((s) => proposeFromExtract(s.info, s.extract));
  const decisions = decideSheets(sheets.map((s) => s.info.name), proposals);
  const index = sheets.findIndex((s) => decisions.find((d) => d.name === s.info.name)?.status === "adopted");
  if (index < 0 || proposals[index].rows.adopted.length === 0) return { proposals, decisions, adopted: null };
  const { info, extract } = sheets[index];
  return { proposals, decisions, adopted: { sheet: info.name, proposal: proposals[index], result: runTrialCore(extract, info, proposals[index], today) } };
}
