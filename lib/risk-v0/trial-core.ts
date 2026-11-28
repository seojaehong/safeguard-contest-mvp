// 저장 없는 점검 코어 — 추출 결과 한 시트분과 그 시트 제안(proposal.ts)으로 행 초안 → 척도 제안 → 품질 점검을 메모리에서 돈다.
// 견본 체험(sample-trial)과 내 서식 점검(브라우저 Worker 결과)이 함께 쓴다. 시트·머리행·끝 행은 고정하지 않고 제안을 따른다.
// 파일에 없는 회차 기록(실시일·담당자·조치·참여·공유)은 비워 둔다 — 그래서 회차 단위 결과는 행 결과와 따로 묶는다.
// 회차 결과 중 참여(RQ-P01)·결과 공유(RQ-S02)는 파일 안 흔적(trial-records)으로 가른다: 흔적이 없으면 「파일에서 확인한 것」,
// 있으면 「기록 위치 확인」 참고. 척도 미등록(RQ-C03)도 파일에서 읽은 결과다. 나머지(실시 시기·담당자 등)는 원장에 남겨야 안다.
// ★ 순수 모듈 — 서버 전용 모듈(ledger-service·office-worker-client·file-store)과 네트워크·저장 API 를 쓰지 않는다.
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";
import { decideSheets, proposeFromExtract, type ProposalSheetInfo, type SheetDecision, type SheetProposal } from "@/lib/risk-v0/proposal";
import { evaluateQuality, type QualityFinding } from "@/lib/risk-v0/quality";
import { evaluateContentQuality } from "@/lib/risk-v0/quality-content";
import { PROCESS_HARM_REFERENCE } from "@/lib/risk-v0/process-harm-reference";
import { BUILTIN_SPECS, suggestScale } from "@/lib/risk-v0/scale-spec";
import { buildRowDrafts, type SheetBinding } from "@/lib/risk-v0/sheet-binding";
import { findRecordTraces, type RecordKind, type RecordTrace } from "@/lib/risk-v0/trial-records";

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
  /** 회차 단위 결과(파일에 없는 회차 기록) — 「빠진 곳」 수에 넣지 않는다. 아래 세 묶음으로 나뉜다 */
  cycleFindings: QualityFinding[];
  /** 파일에서 확인한 회차 결과 — 참여·공유 흔적이 파일 어디에도 없을 때의 RQ-P01·RQ-S02, 척도 미등록 RQ-C03. 행 결과처럼 센다 */
  fileCycleFindings: FileCycleFinding[];
  /** 참여·공유 흔적이 있어 RQ-P01·RQ-S02 대신 남기는 「기록 위치 확인」 참고(세지 않는다) */
  recordNotes: RecordNote[];
  /** 파일로 알 수 없는 회차 결과(실시 시기·담당자·실시 전 공유·신규 근로자 공유) — 로그인해 원장에 남기면 확인. 세지 않는다 */
  ledgerFindings: QualityFinding[];
  /** 내용 점검(RQ-Q*) 후보 — 참고 데이터가 없어 Q04~Q07 만 돈다. findings·missing 에 넣지 않는다(누락이 아니라 의심) */
  contentFindings: QualityFinding[];
  /** 빠진 곳 = 행 결과 건수 */
  missing: number;
  /** 근거 조문 = 결과 전부에 걸린 서로 다른 조문 수 */
  basisCount: number;
};

/** 파일에서 확인한 회차 결과 — evidence 가 그 표식이다 */
export type FileCycleFinding = QualityFinding & { evidence: "file" };
export type RecordNote = { ruleId: "RQ-P01" | "RQ-S02"; kind: RecordKind; trace: RecordTrace };

/** 파일 흔적으로 가르는 회차 결과와, 흔적이 없을 때 쓰는 문장(「없다」가 아니라 「이 파일에서 찾지 못했다」) */
const RECORD_RULES: Record<RecordNote["ruleId"], { kind: RecordKind; message: string }> = {
  "RQ-P01": { kind: "participation", message: "이 파일에서 근로자 참여 기록(참여자·의견 청취·TBM 칸이나 시트)을 찾지 못했습니다. 확인 필요" },
  "RQ-S02": { kind: "sharing", message: "이 파일에서 평가 결과를 근로자에게 알린 기록(공유·게시·교육 칸이나 시트)을 찾지 못했습니다. 확인 필요" }
};
/** 파일에서 읽은 회차 결과(흔적과 무관) */
const FILE_CYCLE_RULES = new Set<string>(["RQ-C03"]);

function splitCycleFindings(cycleFindings: readonly QualityFinding[], traces: readonly RecordTrace[]) {
  const fileCycleFindings: FileCycleFinding[] = [];
  const recordNotes: RecordNote[] = [];
  const ledgerFindings: QualityFinding[] = [];
  for (const f of cycleFindings) {
    const rule = f.ruleId === "RQ-P01" || f.ruleId === "RQ-S02" ? RECORD_RULES[f.ruleId] : null;
    if (rule) {
      const trace = traces.find((t) => t.kind === rule.kind);
      if (trace) recordNotes.push({ ruleId: f.ruleId as RecordNote["ruleId"], kind: rule.kind, trace });
      else fileCycleFindings.push({ ...f, message: rule.message, evidence: "file" });
    } else if (FILE_CYCLE_RULES.has(f.ruleId)) fileCycleFindings.push({ ...f, evidence: "file" });
    else ledgerFindings.push(f);
  }
  return { fileCycleFindings, recordNotes, ledgerFindings };
}

/**
 * 한 시트를 점검한다. 채택 행이 없거나 위험요인 열이 없으면 예외 없이 빈 행 결과를 낸다. today = KST YYYY-MM-DD.
 * otherSheets = 같은 파일의 다른 시트(참여·공유 흔적만 본다).
 */
export function runTrialCore(extract: ExtractXlsxRowsResult, sheetInfo: ProposalSheetInfo, proposal: SheetProposal, today: string, otherSheets: readonly TrialSheet[] = []): TrialCoreResult {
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
  const traces = findRecordTraces([
    { name: sheetInfo.name, extract, adoptedRows: proposal.rows.adopted },
    ...otherSheets.map((s) => ({ name: s.info.name, extract: s.extract }))
  ]);
  return {
    sheet: sheetInfo.name,
    binding,
    scaleId: suggestion?.id ?? null,
    rowCount: drafts.length,
    findings,
    rowFindings,
    cycleFindings,
    ...splitCycleFindings(cycleFindings, traces),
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
  const others = sheets.filter((_, i) => i !== index);
  return { proposals, decisions, adopted: { sheet: info.name, proposal: proposals[index], result: runTrialCore(extract, info, proposals[index], today, others) } };
}
