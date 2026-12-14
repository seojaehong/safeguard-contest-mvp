// TBM 스냅숏 — k-labor pptx.tbm(make_tbm_pptx_bytes)에 넘길 입력만 만든다. 카드(덱)는 엔진이 만든다.
// 모양 = 엔진 src/lib/office/pptx/tbm.ts 의 TbmSnapshot. 문장은 원장 원문 그대로(지어 쓰지 않음), 실명 칸 없음.
// 고르는 순서(허용 불가 → 조건부 → 신규·변경 …)와 3개 이내 자르기는 엔진이 한다 — 여기서는 작업별로 묶어 다 넘긴다.
import { sharedMeasures, tbmTaskLabel } from "@/lib/risk-v0/meeting-export";
export { tbmTaskLabel };
import { compareRevisions } from "@/lib/risk-v0/compare";
import { rowKey, type RiskV0Row } from "@/lib/risk-v0/row";

export type TbmHazardInput = {
  id: string;
  situation: string;
  cause?: string;
  consequence?: string;
  measures: string[];
  acceptability?: "unacceptable" | "conditional" | "acceptable";
  kind?: "new" | "changed" | "unchanged";
  frequency?: number;
  severity?: number;
};

export type TbmTaskInput = { id: string; process: string; place?: string; hazards: TbmHazardInput[]; questions?: string[] };

export type TbmSnapshot = { site: string; workDate: string; basisDate: string; cycle?: string; revision?: string; tasks: TbmTaskInput[] };

export type TbmSnapshotInput = {
  site: string;
  workDate: string;
  basisDate: string;
  cycle?: string;
  revision?: string;
  rows: readonly RiskV0Row[];
  /** 전 회차 행 — 비면 신규·변경 표시를 하지 않는다 */
  prevRows: readonly RiskV0Row[];
};

const t = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\d+(\.\d+)?$/u.test(v.trim())) return Number(v.trim());
  return undefined;
}

export function buildTbmSnapshot(input: TbmSnapshotInput): TbmSnapshot {
  const kindByKey = input.prevRows.length ? new Map(compareRevisions(input.prevRows, input.rows).map((item) => [item.key, item.kind])) : null;
  const groups = new Map<string, TbmTaskInput>();
  for (const row of input.rows) {
    const situation = t(row.hazard);
    if (!situation) continue;
    const place = t(row.location);
    const label = tbmTaskLabel(row.process, row.task);
    const key = `${place}\u0000${label}`;
    let task = groups.get(key);
    if (!task) {
      task = { id: `T-${groups.size + 1}`, process: label || "작업 미기재", ...(place ? { place } : {}), hazards: [] };
      groups.set(key, task);
    }
    const id = rowKey(row);
    // MOEL guide pp. 58–60: include current results on both TBM cards and education slides.
    const kind = kindByKey?.get(id);
    const frequency = num(row.raw?.likelihood);
    const severity = num(row.raw?.severity);
    const hazard: TbmHazardInput = { id, situation, measures: sharedMeasures(row) };
    if (t(row.cause)) hazard.cause = t(row.cause);
    if (t(row.accidentType)) hazard.consequence = t(row.accidentType);
    if (row.acceptable !== "unknown") hazard.acceptability = row.acceptable;
    if (kind === "new" || kind === "changed" || kind === "unchanged") hazard.kind = kind;
    if (frequency !== undefined) hazard.frequency = frequency;
    if (severity !== undefined) hazard.severity = severity;
    task.hazards.push(hazard);
  }
  return {
    site: input.site,
    workDate: input.workDate,
    basisDate: input.basisDate,
    ...(input.cycle ? { cycle: input.cycle } : {}),
    ...(input.revision ? { revision: input.revision } : {}),
    tasks: [...groups.values()]
  };
}
