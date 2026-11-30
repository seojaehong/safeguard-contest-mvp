// 체험 경로 — 파일 안에 근로자 참여·결과 공유 기록의 흔적(이름표)이 있는지 본다. 회차 결과 RQ-P01·RQ-S02 를 파일로 가르는 데 쓴다.
// 체험은 회차 기록(참여·공유)을 비워 점검하므로 두 결과가 파일과 무관하게 늘 났다(결함 ⑩ 을 셀 수 없었다).
// 보는 곳 = 채택 시트의 평가 행 밖 칸(머리 정보란·머리글·표 아래) + 1행 머리글 + 다른 시트의 이름과 칸.
// 평가 행 본문은 보지 않는다 — 감소대책의 「게시·교육」, 현재 조치의 「점검표 서명」은 대책 문장이지 기록이 아니다.
// 이름표처럼 짧은 칸만 본다 — 사례·대책 설명 같은 긴 문장 속 「교육 실시」도 기록이 아니다.
// 결재란(작성·검토·승인·서명·확인자)은 근로자 낱말이 없어 걸리지 않는다. 「서명」·「확인」은 근로자·참여 낱말과 붙을 때만 센다.
// 「확인자」는 넣지 않는다 — 서식 판독에서 조치 완료 확인자(원장 칸 verificationChecker)로 읽는 머리글이다.
// ★ 순수 모듈 — 저장·네트워크를 쓰지 않는다.
import type { ExtractXlsxRowsResult } from "@/lib/risk-v0/office-contract";

export type RecordKind = "participation" | "sharing";
/** cell = 칸 주소(예 「A2」). 시트 이름·1행 머리글에서 찾았으면 null */
export type RecordTrace = { kind: RecordKind; sheet: string; cell: string | null; text: string };
export type RecordScanSheet = { name: string; extract: ExtractXlsxRowsResult; /** 채택 시트의 평가 행(본문은 보지 않는다) */ adoptedRows?: readonly number[] };

/** 이름표로 보는 칸 길이(공백을 한 칸으로 줄인 뒤). 이보다 길면 문장으로 보고 건너뛴다 */
export const RECORD_LABEL_MAX = 24;

// 좁게 시작한다. 근로자·참여 낱말이 붙어야 센다(결재란과 구분)
const TBM = /TBM|작업\s*전\s*(?:안전\s*)?(?:점검\s*)?회의|툴\s*박스\s*미팅/iu;
const PATTERNS: Record<RecordKind, readonly RegExp[]> = {
  participation: [
    /근로자\s*(?:의\s*)?(?:참여|참석|의견|대표|확인|서명)/u,
    /작업자\s*(?:의\s*)?(?:참여|참석|의견|확인|서명)/u,
    /(?:참여|참석)\s*(?:자|인원|근로자|작업자|명단|현황|기록|서명)/u,
    /의견\s*(?:청취|수렴|조사|제출)/u,
    TBM
  ],
  sharing: [/공유/u, /게시/u, /회람/u, /주지/u, /전달\s*교육|교육\s*(?:실시|일지|일자|일시|확인|결과|기록|대상)|(?:결과|평가)\s*교육/u, TBM]
};
const KINDS: readonly RecordKind[] = ["participation", "sharing"];

const squash = (value: unknown) => String(value ?? "").replace(/\s+/gu, " ").trim();

function tracesOf(sheet: string, cell: string | null, raw: unknown): RecordTrace[] {
  const text = squash(raw);
  if (!text || text.length > RECORD_LABEL_MAX) return [];
  return KINDS.filter((kind) => PATTERNS[kind].some((re) => re.test(text))).map((kind) => ({ kind, sheet, cell, text }));
}

/** 시트 순서대로 — 시트 이름 → 1행 머리글 → 평가 행 밖 칸(병합 복제 칸은 한 번만) */
export function findRecordTraces(sheets: readonly RecordScanSheet[]): RecordTrace[] {
  const out: RecordTrace[] = [];
  for (const sheet of sheets) {
    out.push(...tracesOf(sheet.name, null, sheet.name));
    for (const header of sheet.extract.headers) out.push(...tracesOf(sheet.name, null, header));
    const adopted = new Set(sheet.adoptedRows ?? []);
    for (const row of sheet.extract.rows) {
      if (adopted.has(row.rowNumber)) continue;
      for (const cell of Object.values(row.cells)) if (!cell.mergedFrom) out.push(...tracesOf(sheet.name, cell.cell, cell.raw));
    }
  }
  return out;
}
