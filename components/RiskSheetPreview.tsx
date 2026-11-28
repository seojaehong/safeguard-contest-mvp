"use client";

// 서식 미리보기(원본 격자) — 올린 서식의 열 문자·머리글·원래 값을 그대로 보이고, 「이 칸 보기」로 고른 칸·행을 강조해 스크롤한다.
// 파일을 다시 읽지 않는다: 견본은 견본 자료, 원장은 저장된 원본 칸 값(raw_values.cells)으로 그린다.
// marks = 점검이 짚은 칸의 단계(「C12」 → 꼭 고칠 것 등, 칸을 모르면 「row:12」 → 행 번호 칸). 색은 단계 색만 쓴다.
import { useEffect, useRef } from "react";

import type { ResultTier } from "@/lib/risk-v0/result-view";

import styles from "./RiskLedgerWorkspace.module.css";

export type PreviewFocus = { row: number; col: string | null };

const show = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const MARK_CLASS: Record<ResultTier, string | undefined> = { fix: styles.markFix, check: styles.markCheck, note: styles.markNote };

export function RiskSheetPreview({
  sheet,
  columns,
  rows,
  focus,
  marks
}: {
  sheet: string;
  columns: readonly { col: string; header: string }[];
  rows: readonly { row: number; cells: Readonly<Record<string, unknown>> }[];
  focus: PreviewFocus | null;
  marks?: Readonly<Record<string, ResultTier>>;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus || !box.current) return;
    const target = box.current.querySelector<HTMLElement>(focus.col ? `[data-cell="${focus.col}${focus.row}"]` : `[data-row="${focus.row}"]`);
    (target ?? box.current).scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  }, [focus]);

  return (
    <div className={styles.preview} ref={box} data-testid="sheet-preview" aria-label={`서식 미리보기 — ${sheet}`}>
      <table>
        <thead>
          <tr>
            <th scope="col">행</th>
            {columns.map((c) => (
              <th key={c.col} scope="col">
                {c.col}
                <br />
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.row} data-row={r.row} className={focus?.row === r.row ? styles.focusRow : undefined}>
              <td className={[styles.rowHead, marks?.[`row:${r.row}`] ? MARK_CLASS[marks[`row:${r.row}`]] : undefined].filter(Boolean).join(" ")} data-mark={marks?.[`row:${r.row}`]}>
                {r.row}
              </td>
              {columns.map((c) => {
                const focused = focus?.row === r.row && focus.col === c.col;
                const mark = marks?.[`${c.col}${r.row}`];
                return (
                  <td
                    key={c.col}
                    data-cell={`${c.col}${r.row}`}
                    data-mark={mark}
                    className={[mark ? MARK_CLASS[mark] : undefined, focused ? styles.focusCell : undefined].filter(Boolean).join(" ") || undefined}
                    aria-current={focused ? "true" : undefined}
                  >
                    {show(r.cells[c.col])}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
