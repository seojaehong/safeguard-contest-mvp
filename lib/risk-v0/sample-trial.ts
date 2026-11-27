// 로그인 전 견본 체험 — 우리 견본 서식(천장크레인 모델 사업장 사례 A, 교육용 예시·실명 없음)을 실제 판독·점검 경로로 돌린다.
// 저장하지 않는다: 판독(머리글 → 원장 칸 제안)·척도 제안·품질 점검을 전부 메모리에서 하고, 결과는 숫자 한 줄과
// 같은 서식(머리글·열 순서·원래 값 그대로) 오른쪽에 「점검 결과」 열을 더한 표로 돌려준다. 파일로 만드는 일은 화면이 한다.
// 견본 행은 tests/fixtures/risk-v0/crane-cases.ts CASE_A_ROWS 와 같다(시험이 대조한다).
import type { ExtractXlsxRowsResult, ExtractedXlsxCell, XlsxRaw } from "@/lib/risk-v0/office-contract";
import { proposeFromExtract } from "@/lib/risk-v0/proposal";
import { evaluateQuality, type QualityFinding } from "@/lib/risk-v0/quality";
import { BUILTIN_SPECS, suggestScale } from "@/lib/risk-v0/scale-spec";
import { bindingForHeaderRows, buildRowDrafts, numberToCol, type SheetBinding } from "@/lib/risk-v0/sheet-binding";

export const SAMPLE_SHEET = { name: "위험성평가표", dims: "A1:L13" } as const;
export const SAMPLE_FILE_NAME = "견본_천장크레인_위험성평가표.xlsx";

export const SAMPLE_HEADERS = ["No", "작업", "유해·위험요인", "재해형태", "관련 근거", "현재 안전조치", "가능성", "중대성", "위험성", "감소대책", "개선 후 가능·중대·위험", "담당·기한"] as const;

export const SAMPLE_ROWS: readonly (readonly XlsxRaw[])[] = [
  [1,"입고·하역(줄걸이)","마모·절단·소선 단선된 섬유벨트·와이어로프 슬링을 그대로 사용","맞음·깔림","안전보건규칙 제163·166·169조","작업자 육안 확인(기록 없음)",4,4,16,"사용 전 점검표·월별 색상 태그 도입, 폐기기준 게시, 불량 슬링 즉시 절단 폐기","1·4·4","생산팀장\n12. 15."],
  [2,"양중(No.1)","훅 해지장치가 파손된 채 사용 → 슬링 이탈","맞음","제137조, 별표3","없음(파손 방치)",3,4,12,"해지장치 교체, 작업시작 전 점검표에 해지장치 항목 추가","1·4·4","설비보전\n11. 30."],
  [3,"양중이동","인양 하물 아래·이동경로로 근로자가 지나감","깔림·맞음","제146조","구두 주의",4,4,16,"주행구역 바닥 표시·출입금지, 인양 중 경광등·경보음, 신호수가 이동경로 통제","2·4·8","관리감독자\n12. 15."],
  [4,"장척물 양중","짧은 슬링으로 줄걸이 각도 90° 이상 → 슬링 과부하 파단","맞음","제163조","작업자 경험에 의존",3,4,12,"부재 길이별 슬링 선정표 게시, 각도 60° 이내 원칙, 장척물은 리프팅빔 사용","1·4·4","생산팀장\n'27. 1. 31."],
  [5,"신호","신호수 미지정, 작업자마다 수신호가 다름","끼임·맞음","제40조","관행적 수신호",3,3,9,"크레인별 신호수 지정(조끼), 표준 신호방법 게시·교육, 무전기 지급","1·3·3","안전관리자\n12. 15."],
  [6,"설비상태","권과방지·과부하방지·비상정지·제동장치 확인이 서명만으로 끝남","맞음·충돌","제134·135조, 별표3","안전검사 합격(2025), 점검표 서명",2,4,8,"작업시작 전 실제 작동시험 후 서명, 점검표 크레인별 현장 비치","1·4·4","운전원\n즉시"],
  [7,"리모컨 조작","크레인 번호 표시 없는 무선 리모컨 혼동·오조작","끼임·충돌","산안법 제38조","리모컨 공용 보관",2,4,8,"리모컨·크레인 번호·색상 일치 표시, 사용 후 키 회수, 비상정지 시험","1·4·4","설비보전\n11. 30."],
  [8,"조립정반","하물 흔들림·회전으로 주변 작업자·적치물과 충돌","부딪힘","산안법 제38조, 제146조","손으로 하물을 잡아 유도",3,3,9,"보조로프(태그라인) 사용, 저속 주행, 이동경로 적치물 정리","1·3·3","관리감독자\n12. 15."],
  [9,"적치·하강","받침목 없이 내린 뒤 슬링을 빼다가 손·발 끼임","끼임","산안법 제38조","없음",3,3,9,"받침목 미리 배치, 슬링 회수용 갈고리 사용, 하강 중 손 넣지 않기","1·3·3","관리감독자\n12. 15."],
  [10,"완료품 이동","바닥의 하물을 비스듬히 끌어올림(사선인양) → 진자운동·와이어로프 난권","맞음·부딪힘","제146조","없음",3,4,12,"훅을 무게중심 바로 위로 옮긴 뒤 인양, 사선인양 금지 교육","1·4·4","운전원\n즉시"],
  [11,"3동 양중(5t)","중량을 모르고 인양 → 정격하중 초과","맞음·전도","제133·135조","과부하방지장치 설치",2,4,8,"부재 중량표 비치·부재에 중량 표기, 5t 초과품은 10t 크레인 동에서 처리","1·4·4","생산팀장\n12. 31."],
  [12,"출하상차","트레일러 적재함 위 고박 작업자와 하강 하물 사이 협착·추락","끼임·떨어짐","제146조, 제187조","없음",3,3,9,"하물 하강 중 적재함 탑승 금지, 고박은 지상 또는 승강설비에서","1·3·3","출하반장\n12. 15."]
];

export function sampleExtract(): ExtractXlsxRowsResult {
  return {
    ok: true,
    sheet: SAMPLE_SHEET.name,
    headers: [...SAMPLE_HEADERS],
    warnings: [],
    rows: SAMPLE_ROWS.map((values, r) => {
      const cells: Record<string, ExtractedXlsxCell> = {};
      values.forEach((raw, i) => (cells[SAMPLE_HEADERS[i]] = { cell: `${numberToCol(i + 1)}${r + 2}`, raw }));
      return { rowNumber: r + 2, cells };
    })
  } as ExtractXlsxRowsResult;
}

export type SampleResult = {
  binding: SheetBinding;
  scaleId: string | null;
  rowCount: number;
  findings: QualityFinding[];
  /** 빠진 곳 = 점검 결과 건수(필수+경고) */
  missing: number;
  /** 근거 조문 = 결과에 걸린 서로 다른 조문 수 */
  basisCount: number;
};

/** 견본을 실제 경로로 점검한다. today = KST YYYY-MM-DD */
export function runSampleCheck(today: string): SampleResult {
  const extract = sampleExtract();
  // 로그인 경로와 같은 시트 제안 조합(proposal.ts). 머리행 [1]·끝 행은 견본 고정값이다(조각 3 에서 일반화).
  const proposal = proposeFromExtract({ ...SAMPLE_SHEET, merges: [] }, extract, { binding: bindingForHeaderRows(SAMPLE_SHEET, extract, [1]) });
  const binding: SheetBinding = { ...proposal.binding, dataEndRow: SAMPLE_ROWS.length + 1 };
  const drafts = buildRowDrafts(extract, binding, { fileSha256: "0".repeat(64), adoptedRows: proposal.rows.adopted });
  const samples = (col: string) => drafts.map((d) => d.cells[col]?.raw ?? null);
  const suggestion = suggestScale(binding.columns.map((c) => ({ header: c.header, target: c.target, samples: samples(c.col) })));
  const spec = suggestion && suggestion.id in BUILTIN_SPECS ? BUILTIN_SPECS[suggestion.id as keyof typeof BUILTIN_SPECS] : null;
  const findings = evaluateQuality({
    cycle: { conductedFrom: null, personInCharge: null },
    scales: spec ? [{ id: "sample-scale", formula: spec.formula, axes: spec.axes, scaleKey: spec.key }] : [],
    rows: drafts.map((d) => ({
      id: `row-${d.anchor.row}`,
      hazardId: null,
      anchorRow: d.anchor.row,
      scaleId: spec ? "sample-scale" : null,
      acceptable: "unknown" as const,
      fields: { ...d.fields },
      scale: { ...d.scale }
    })),
    actions: [],
    participation: [],
    sharing: [],
    today
  });
  return {
    binding,
    scaleId: suggestion?.id ?? null,
    rowCount: drafts.length,
    findings,
    missing: findings.length,
    basisCount: new Set(findings.flatMap((f) => f.basis.map((b) => b.ref))).size
  };
}

export function sampleResultLine(result: Pick<SampleResult, "missing" | "basisCount">): string {
  return `빠진 곳 ${result.missing} · 근거 조문 ${result.basisCount} · 같은 서식 내려받기`;
}

/** 같은 서식 + 「점검 결과」 열. 회차 전체에 걸린 결과는 표 아래 줄로 붙인다 */
export function sampleWorkbookRows(result: SampleResult): XlsxRaw[][] {
  const byRow = new Map<number, string[]>();
  const cycleNotes: string[] = [];
  for (const f of result.findings) {
    const note = `${f.message}${f.basis.length ? ` (${f.basis.map((b) => b.ref).join(", ")})` : ""}`;
    if (f.target.kind === "row" && f.target.anchorRow) byRow.set(f.target.anchorRow, [...(byRow.get(f.target.anchorRow) ?? []), note]);
    else cycleNotes.push(note);
  }
  const rows: XlsxRaw[][] = [[...SAMPLE_HEADERS, "점검 결과"]];
  SAMPLE_ROWS.forEach((values, i) => rows.push([...values, (byRow.get(i + 2) ?? []).join("\n")]));
  if (cycleNotes.length) {
    rows.push([]);
    for (const note of cycleNotes) rows.push(["", "평가 전체", note]);
  }
  return rows;
}
