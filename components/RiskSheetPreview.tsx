"use client";

// 서식 미리보기(원본 격자) — 올린 서식의 열 문자·머리글·원래 값을 그대로 보이고, 「이 칸 보기」로 고른 칸·행을 강조해 스크롤한다.
// 파일을 다시 읽지 않는다: 견본은 견본 자료, 원장은 저장된 원본 칸 값(raw_values.cells)으로 그린다.
import { useEffect, useRef } from "react";

import styles from "./RiskLedgerWorkspace.module.css";

export type PreviewFocus = { row: number; col: string | null };

const show = (value: unknown) => (value === null || value === undefined ? "" : String(value));

export function RiskSheetPreview({
  sheet,
  columns,
  rows,
  focus
}: {
  sheet: string;
  columns: readonly { col: string; header: string }[];
  rows: readonly { row: number; cells: Readonly<Record<string, unknown>> }[];
  focus: PreviewFocus | null;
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
              <td className={styles.rowHead}>{r.row}</td>
              {columns.map((c) => {
                const focused = focus?.row === r.row && focus.col === c.col;
                return (
                  <td key={c.col} data-cell={`${c.col}${r.row}`} className={focused ? styles.focusCell : undefined} aria-current={focused ? "true" : undefined}>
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
