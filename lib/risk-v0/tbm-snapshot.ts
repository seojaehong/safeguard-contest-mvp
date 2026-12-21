// TBM 스냅숏 — k-labor pptx.tbm(make_tbm_pptx_bytes)에 넘길 입력만 만든다. 카드(덱)는 엔진이 만든다.
// 모양 = 엔진 src/lib/office/pptx/tbm.ts 의 TbmSnapshot. 문장은 원장 원문 그대로(지어 쓰지 않음), 실명 칸 없음. 칸을 넘는 대책 줄만 빼고 뺀 수를 적는다.
// 고르는 순서(허용 불가 → 조건부 → 신규·변경 …)와 3개 이내 자르기는 엔진이 한다 — 여기서는 작업별로 묶어 다 넘긴다.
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

/** longTitle 보다 긴 위험 문장은 제목이 한 줄 더 차지하므로 대책을 한 줄 줄인다 */
export type MeasureFit = { width: number; lines: number; longTitle?: number };
/** 카드·교안 표에서 대책이 잘리거나 바닥글을 덮지 않는 크기(엔진 배치를 파워포인트로 열어 잰 값) */
export const TBM_MEASURE_FIT: MeasureFit = { width: 34, lines: 2, longTitle: 46 };
export const EDUCATION_MEASURE_FIT: MeasureFit = { width: 21, lines: 3 };

export type TbmSnapshotInput = {
  site: string;
  workDate: string;
  basisDate: string;
  cycle?: string;
  revision?: string;
  rows: readonly RiskV0Row[];
  /** 전 회차 행 — 비면 신규·변경 표시를 하지 않는다 */
  prevRows: readonly RiskV0Row[];
  /** 대책 칸에 들어가는 크기 — 한 줄 글자 수와 줄 수 */
  measureFit?: MeasureFit;
};

const t = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\d+(\.\d+)?$/u.test(v.trim())) return Number(v.trim());
  return undefined;
}

/** 앞 대책부터 줄 단위로 담는다. 첫 대책은 길어도 자르지 않고, 못 실은 수를 끝에 적는다. */
export function fitMeasure(text: string, fit: MeasureFit, title = ""): string {
  const { width } = fit;
  const lines = fit.longTitle && title.length > fit.longTitle ? fit.lines - 1 : fit.lines;
  const items = text.split(/\r?\n/u).map(item => item.trim()).filter(Boolean);
  const height = (item: string) => Math.ceil(item.length / width);
  const withRest = (count: number) => {
    const kept = items.slice(0, count);
    if (count < items.length) kept[count - 1] += ` (외 ${items.length - count}가지)`;
    return kept;
  };
  let count = items.length;
  while (count > 1 && withRest(count).reduce((sum, item) => sum + height(item), 0) > lines) count--;
  return items.length ? withRest(count).join("\n") : "";
}

export function tbmTaskLabel(...parts: string[]): string {
  return parts.map(t).filter(Boolean).join(" · ");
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
    const measure = t(row.controlMeasure) || t(row.currentControls);
    const kind = kindByKey?.get(id);
    const frequency = num(row.raw?.likelihood);
    const severity = num(row.raw?.severity);
    const hazard: TbmHazardInput = { id, situation, measures: measure ? [input.measureFit ? fitMeasure(measure, input.measureFit, situation) : measure] : [] };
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
