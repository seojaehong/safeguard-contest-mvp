"use client";

// 점검 결과 목록(TOP5-4)·판독 확인 목록(TOP5-5) — 견본 체험과 원장 화면이 같이 쓴다.
// 항목마다 원본 위치(「평가표!L12」)와 근거 조문을 붙이고, 「이 칸 보기」로 서식 미리보기의 그 칸을 강조한다.
import type { FindingPlace, ReadingCheck } from "@/lib/risk-v0/result-view";

import type { PreviewFocus } from "./RiskSheetPreview";
import styles from "./RiskLedgerWorkspace.module.css";

type FindingLite = { ruleId: string; level: "required" | "warning"; message: string; basis: { ref: string }[] };

export function RiskFindingList({
  findings,
  placeFor,
  onShow,
  limit = 50,
  testId
}: {
  findings: readonly FindingLite[];
  placeFor: (finding: FindingLite, index: number) => FindingPlace | null;
  onShow?: (focus: PreviewFocus) => void;
  limit?: number;
  testId?: string;
}) {
  return (
    <>
      <ul className={styles.findings} data-testid={testId}>
        {findings.slice(0, limit).map((f, i) => {
          const place = placeFor(f, i);
          return (
            <li key={`${f.ruleId}-${i}`} className={`${f.level === "required" ? styles.error : styles.notice} ${styles.findingItem}`}>
              <span className={styles.place} data-testid="finding-place">{place?.label ?? "평가 전체"}</span>
              <span data-rule={f.ruleId}>{f.message}</span>
              {f.basis.length ? <span className={styles.muted}>근거: {f.basis.map((b) => b.ref).join(", ")}</span> : null}
              {place && onShow ? (
                <button type="button" className={styles.quiet} onClick={() => onShow({ row: place.row, col: place.col })} data-testid="show-cell">
                  이 칸 보기
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {findings.length > limit ? <p className={styles.muted}>외 {findings.length - limit}곳</p> : null}
    </>
  );
}

export function RiskReadingChecks({ items, onShow, firstDataRow }: { items: readonly ReadingCheck[]; onShow?: (focus: PreviewFocus) => void; firstDataRow?: number }) {
  return (
    <section className={styles.fieldset} data-testid="reading-checks">
      <p className={styles.headline}>
        판독 확인 <strong>{items.length}</strong>
        <span className={styles.muted}> — 읽은 방법이 확실하지 않은 열과 판단을 미룬 행입니다</span>
      </p>
      {items.length === 0 ? <p className={styles.muted}>모든 열을 머리글로 읽었고, 판단을 미룬 행이 없습니다.</p> : null}
      <ul className={styles.findings}>
        {items.map((item) => {
          const row = item.row ?? firstDataRow ?? null;
          return (
            <li key={item.label} className={`${styles.notice} ${styles.findingItem}`}>
              <span className={styles.place}>{item.label}</span>
              <span>{item.message}</span>
              {onShow && row !== null ? (
                <button type="button" className={styles.quiet} onClick={() => onShow({ row, col: item.col })}>
                  이 칸 보기
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
