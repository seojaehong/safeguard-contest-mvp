// 회차 비교 — 짝은 hazardId 로만 맞춘다. 수치 증감은 같은 scaleId 이고 양쪽 원값이 숫자일 때만(사양 §1).
import type { RiskV0Acceptable, RiskV0Row } from "@/lib/risk-v0/row";
import { getScale, type RawValues } from "@/lib/risk-v0/scale-registry";

export type NumericChange = { field: string; from: number; to: number; delta: number };

export type RevisionCompareItem = {
  hazardId: string;
  kind: "new" | "removed" | "changed" | "unchanged";
  numeric?: NumericChange[];
  notCompared?: string;
  acceptableChange?: { from: RiskV0Acceptable; to: RiskV0Acceptable };
};

const NOT_COMPARED_SCALE = "척도 다름";
const NOT_COMPARED_NON_NUMERIC = "원값이 숫자 아님";

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function rawKeysOf(prev: RawValues, next: RawValues, scaleId: RiskV0Row["scaleId"]): string[] {
  const keys = new Set<string>(getScale(scaleId)?.rawKeys ?? []);
  for (const key of Object.keys(prev)) keys.add(key);
  for (const key of Object.keys(next)) keys.add(key);
  return [...keys];
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 원문 위치(sourceAnchor)만 빼고 모든 칸을 본다 — 행이 다른 칸으로 옮겨져도 changed 가 아니다. */
function differs(prev: RiskV0Row, next: RiskV0Row): boolean {
  const { sourceAnchor: _a, ...prevRest } = prev;
  const { sourceAnchor: _b, ...nextRest } = next;
  const keys = new Set([...Object.keys(prevRest), ...Object.keys(nextRest)]);
  for (const key of keys) {
    if (!sameValue((prevRest as Record<string, unknown>)[key], (nextRest as Record<string, unknown>)[key])) return true;
  }
  return false;
}

function compareMatched(prev: RiskV0Row, next: RiskV0Row): RevisionCompareItem {
  const item: RevisionCompareItem = {
    hazardId: next.hazardId,
    kind: differs(prev, next) ? "changed" : "unchanged"
  };

  if (prev.scaleId !== next.scaleId) {
    item.notCompared = NOT_COMPARED_SCALE;
    item.acceptableChange = { from: prev.acceptable, to: next.acceptable };
    return item;
  }

  if (prev.acceptable !== next.acceptable) {
    item.acceptableChange = { from: prev.acceptable, to: next.acceptable };
  }

  const numeric: NumericChange[] = [];
  let comparable = 0;
  for (const field of rawKeysOf(prev.raw, next.raw, next.scaleId)) {
    const from = prev.raw[field];
    const to = next.raw[field];
    if (!isNumber(from) || !isNumber(to)) continue;
    comparable += 1;
    if (from !== to) numeric.push({ field, from, to, delta: to - from });
  }
  if (numeric.length > 0) item.numeric = numeric;
  if (comparable === 0 && !sameValue(prev.raw, next.raw)) item.notCompared = NOT_COMPARED_NON_NUMERIC;
  return item;
}

/** 전 회차와 이번 회차를 hazardId 로 짝지어 비교한다. 입력은 읽기만 한다. 순서 = 이번 회차 순서, 빠진 항목은 뒤에. */
export function compareRevisions(prev: readonly RiskV0Row[], next: readonly RiskV0Row[]): RevisionCompareItem[] {
  const prevById = new Map<string, RiskV0Row>();
  for (const row of prev) prevById.set(row.hazardId, row);
  const nextIds = new Set<string>();

  const items: RevisionCompareItem[] = [];
  for (const row of next) {
    nextIds.add(row.hazardId);
    const before = prevById.get(row.hazardId);
    items.push(before ? compareMatched(before, row) : { hazardId: row.hazardId, kind: "new" });
  }
  for (const row of prev) {
    if (!nextIds.has(row.hazardId)) items.push({ hazardId: row.hazardId, kind: "removed" });
  }
  return items;
}
