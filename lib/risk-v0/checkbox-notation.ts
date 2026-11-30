// 체크 칸 표기(KOSHA 3단계 기록 양식 「☑□□ 상 중 하」) — 읽을 때는 체크된 낱말로, 쓸 때는 원래 모양을 지킨 채 체크만 옮긴다.
// 지원 모양: 「☑□□ 상 중 하」(칸 먼저) · 「☑상 □중 □하」(칸마다 낱말). 칸 수와 낱말 수가 같아야 표기로 본다.
import type { XlsxRaw } from "@/lib/risk-v0/office-contract";

const ON = ["☑", "■", "▣", "✔", "✓"];
const OFF = ["□", "☐"];
const BOX = new RegExp(`[${[...ON, ...OFF].join("")}]`, "gu");

export type CheckboxNotation = { labels: string[]; checked: number[]; on: string };

export function parseCheckbox(value: XlsxRaw | undefined): CheckboxNotation | null {
  if (typeof value !== "string") return null;
  const boxes = value.match(BOX) ?? [];
  if (boxes.length < 2) return null;
  const labels = value.replace(BOX, " ").split(/\s+/u).filter(Boolean);
  if (labels.length !== boxes.length) return null;
  const checked = boxes.flatMap((box, i) => (ON.includes(box) ? [i] : []));
  return { labels, checked, on: checked.length > 0 ? boxes[checked[0]] : "☑" };
}

/** 체크 칸 표기면 체크된 낱말(없으면 빈 칸 null, 둘 이상이면 원문 그대로). 표기가 아니면 원값. */
export function readCheckbox(value: XlsxRaw): XlsxRaw {
  const parsed = parseCheckbox(value);
  if (!parsed) return value;
  if (parsed.checked.length === 0) return null;
  if (parsed.checked.length > 1) return value;
  return parsed.labels[parsed.checked[0]];
}

/**
 * 원래 체크 칸 표기에서 next 낱말 칸만 체크한 글을 돌려준다(빈 값이면 모두 해제).
 * same(a, b) 는 같은 등급 판정(예: 상 ↔ 고). 낱말을 못 찾으면 null — 쓰지 않고 충돌로 돌린다.
 */
export function writeCheckbox(original: string, next: XlsxRaw, same: (a: string, b: string) => boolean = (a, b) => a === b): string | null {
  const parsed = parseCheckbox(original);
  if (!parsed) return null;
  const target = next === null || next === "" ? -1 : parsed.labels.findIndex((label) => same(label, String(next).trim()));
  if (target === -1 && !(next === null || next === "")) return null;
  const off = (original.match(BOX) ?? []).find((box) => OFF.includes(box)) ?? OFF[0];
  let index = 0;
  return original.replace(BOX, (box) => (index++ === target ? parsed.on : OFF.includes(box) ? box : off));
}
