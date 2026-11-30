"use client";

// 점검 결과 화면(RiskResultBoard)·판독 확인 목록(TOP5-5) — 견본 체험과 원장 화면이 같이 쓴다.
// 결과 화면(261128 시안): 맨 위 숫자 하나 「남은 확인 N곳」, 단계 셋(꼭 고칠 것·확인해 볼 것·참고) 색만.
//   넓은 화면(B) = 원본 서식 격자를 크게 + 옆 카드 목록. 짚은 칸은 격자에 단계 색, 「이 칸 보기」로 그 칸을 강조한다.
//   좁은 화면(≤720px)·「하나씩 보기」(A) = 카드 한 장씩(이전·다음, n / N), 격자는 「원본에서 보기」로 접어 둔다.
//   남은 확인 0곳(D) = 전후 요약과 같은 서식 내려받기를 앞으로.
// 숫자·묶음·단계는 전부 result-view 의 순수 함수(buildResultCards·resultSummary)에서 온다. 화면은 세지 않는다.
import { useEffect, useState } from "react";

import {
  CONTENT_FINDING_NOTE,
  DOWNLOAD_NOTE,
  gridMarks,
  RESULT_TIERS,
  resultSummary,
  TIER_LABEL,
  ZERO_NOTE,
  type ReadingCheck,
  type ResultCard,
  type ResultTier
} from "@/lib/risk-v0/result-view";

import { RiskSheetPreview, type PreviewFocus } from "./RiskSheetPreview";
import styles from "./RiskLedgerWorkspace.module.css";

const TIER_CLASS: Record<ResultTier, string | undefined> = { fix: styles.tierFix, check: styles.tierCheck, note: styles.tierNote };

export type BoardPreview = {
  sheet: string;
  columns: readonly { col: string; header: string }[];
  rows: readonly { row: number; cells: Readonly<Record<string, unknown>> }[];
};
/** when = 언제 내려받기 단추를 보일지(견본 체험은 늘, 원장은 남은 확인 0곳일 때만 — 원장은 확정 칸에 단추가 따로 있다) */
export type BoardDownload = { label: string; onClick: () => void; href?: string | null; disabled?: boolean; when: "always" | "zero" };

function whereOf(card: ResultCard): string {
  if (card.rows > 1) return `${card.rows}개 행`;
  return card.places[0]?.label ?? (card.scope === "action" ? "조치" : "평가 전체");
}

type CardActions = { onShow: (focus: PreviewFocus) => void; onEdit?: (id: string) => void };

function ResultCardItem({ card, onShow, onEdit }: { card: ResultCard } & CardActions) {
  const first = card.places[0] ?? null;
  const editRows = card.editRows ?? [];
  const firstEdit = editRows[0];
  return (
    <li className={`${styles.card} ${TIER_CLASS[card.tier] ?? ""}`} data-testid="result-card">
      <p className={styles.cardHead}>
        <span className={styles.tierDot} aria-hidden="true" />
        <span>{TIER_LABEL[card.tier]}</span>
        <span className={styles.place} data-testid="finding-place">{whereOf(card)}</span>
      </p>
      <p className={styles.cardText}>{onEdit && firstEdit ? (
        <button type="button" className={styles.link} onClick={() => onEdit(firstEdit.id)} data-testid="edit-finding">{card.text}</button>
      ) : card.text}</p>
      {card.content || (card.fromFile && card.tier !== "note") ? (
        <p className={styles.cardTags}>
          {card.content ? <span className={styles.tag}>내용 의심</span> : null}
          {card.fromFile && card.tier !== "note" ? <span className={styles.tag}>파일 전체에서 확인</span> : null}
        </p>
      ) : null}
      {card.rows > 1 ? (
        <details className={styles.groupRows}>
          <summary>{card.rows}개 행에서 같은 내용 — 행 보기</summary>
          <ul>
            {card.places.map((p) => (
              <li key={p.label}>
                <span className={styles.place}>{p.label}</span>
                <button type="button" className={styles.quiet} onClick={() => onShow({ row: p.row, col: p.col })}>
                  이 칸 보기
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {onEdit && editRows.length > 1 ? (
        <details className={styles.groupRows}>
          <summary>고칠 행 선택</summary>
          <ul>{editRows.map(({ id, label }, index) => (
            <li key={id}><button type="button" className={styles.quiet} onClick={() => onEdit(id)}>
              {label === "추가행" ? `추가행 ${index + 1}` : label} 고치기
            </button></li>
          ))}</ul>
        </details>
      ) : null}
      {first ? (
        <button type="button" className={styles.quiet} onClick={() => onShow({ row: first.row, col: first.col })} data-testid="show-cell">
          이 칸 보기
        </button>
      ) : null}
      {card.basis.length ? <p className={styles.basis}>근거: {card.basis.join(", ")}</p> : null}
    </li>
  );
}

function TierSection({ tier, cards, onShow, onEdit }: { tier: ResultTier; cards: readonly ResultCard[] } & CardActions) {
  if (!cards.length) return null;
  return (
    <section className={styles.tierSection} aria-label={TIER_LABEL[tier]}>
      <h3 className={styles.tierHead}>
        <span className={`${styles.tierDot} ${TIER_CLASS[tier] ?? ""}`} aria-hidden="true" />
        {TIER_LABEL[tier]} {cards.length}
      </h3>
      <ul className={styles.cards}>
        {cards.map((card) => (
          <ResultCardItem key={card.key} card={card} onShow={onShow} onEdit={onEdit} />
        ))}
      </ul>
    </section>
  );
}

function DownloadAction({ download, primary }: { download: BoardDownload; primary: boolean }) {
  return (
    <div className={styles.boardDownload}>
      <div className={styles.bar}>
        <button type="button" className={primary ? undefined : styles.quiet} onClick={download.onClick} disabled={download.disabled} data-testid="board-download">
          {download.label}
        </button>
        {download.href ? <a href={download.href} className={styles.download}>내려받기</a> : null}
      </div>
      <p className={styles.muted}>{DOWNLOAD_NOTE}</p>
    </div>
  );
}

export function RiskResultBoard({
  cards,
  baseline = null,
  preview,
  focus,
  onFocus,
  onEdit,
  download,
  ledgerLine,
  initialMode = "list",
  testId = "result-board"
}: {
  cards: readonly ResultCard[];
  /** 이 회차 첫 점검의 남은 확인(재점검일 때만) */
  baseline?: number | null;
  preview: BoardPreview | null;
  focus: PreviewFocus | null;
  onFocus: (focus: PreviewFocus) => void;
  onEdit?: CardActions["onEdit"];
  download?: BoardDownload;
  /** 파일로 알 수 없어 세지 않은 회차 결과 한 줄(견본 체험) */
  ledgerLine?: string | null;
  initialMode?: "list" | "deck";
  testId?: string;
}) {
  const [mode, setMode] = useState<"list" | "deck">(initialMode);
  const [index, setIndex] = useState(0);
  const [gridOpen, setGridOpen] = useState(false);
  // 좁은 화면은 한 장씩이 기본(시안 A) — 결과는 누른 뒤에 그려지므로 첫 그림과 어긋나지 않는다
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 720px)").matches) setMode("deck");
  }, []);

  const summary = resultSummary(cards, baseline);
  const active = cards.filter((c) => c.tier !== "note");
  const notes = cards.filter((c) => c.tier === "note");
  const at = Math.min(index, Math.max(active.length - 1, 0));
  const marks = gridMarks(cards);
  const showDownload = download && (download.when === "always" || summary.zero) ? download : null;
  const show = (target: PreviewFocus) => {
    if (mode === "deck") setGridOpen(true);
    onFocus(target);
  };
  const grid = preview ? <RiskSheetPreview {...preview} focus={focus} marks={marks} /> : null;

  return (
    <section className={styles.board} data-testid={testId} data-mode={mode}>
      <div className={styles.summary}>
        <div className={styles.summaryCount}>
          <p className={styles.summaryLabel}>남은 확인</p>
          <p className={styles.bigNumber}>
            <strong data-testid="remaining">{summary.remaining}</strong>
            <span>곳</span>
          </p>
        </div>
        <div className={styles.summaryMeta}>
          <p className={styles.tierLine}>
            {RESULT_TIERS.map((tier) => (
              <span key={tier}>
                <span className={`${styles.tierDot} ${TIER_CLASS[tier] ?? ""}`} aria-hidden="true" />
                {TIER_LABEL[tier]} {summary.byTier[tier]}
              </span>
            ))}
          </p>
          {summary.change && !summary.zero ? <p className={styles.change}>{summary.change}</p> : null}
          {active.length > 1 ? (
            <button type="button" className={styles.quiet} onClick={() => setMode(mode === "list" ? "deck" : "list")} data-testid="board-mode">
              {mode === "list" ? "하나씩 보기" : "목록으로 보기"}
            </button>
          ) : null}
        </div>
      </div>

      {summary.zero ? (
        <div className={styles.zero} data-testid="result-zero">
          <p className={styles.zeroLine}>{summary.change ?? ZERO_NOTE}</p>
          {showDownload ? <DownloadAction download={showDownload} primary /> : null}
        </div>
      ) : showDownload ? (
        <DownloadAction download={showDownload} primary={false} />
      ) : null}

      {cards.some((c) => c.content) ? <p className={styles.muted}>{CONTENT_FINDING_NOTE}</p> : null}

      {mode === "list" ? (
        <div className={styles.boardBody}>
          {grid ? <div className={styles.gridPane}>{grid}</div> : null}
          <div className={styles.listPane} data-testid="result-list">
            {RESULT_TIERS.map((tier) => (
              <TierSection key={tier} tier={tier} cards={cards.filter((c) => c.tier === tier)} onShow={show} onEdit={onEdit} />
            ))}
          </div>
        </div>
      ) : (
        <div className={styles.deckBody}>
          {active.length ? (
            <div className={styles.deck} data-testid="result-deck">
              <p className={styles.deckCount} data-testid="deck-count">
                {at + 1} / {active.length}
              </p>
              <ul className={styles.cards}>
                <ResultCardItem card={active[at]} onShow={show} onEdit={onEdit} />
              </ul>
              <div className={styles.bar}>
                <button type="button" className={styles.quiet} onClick={() => setIndex(Math.max(at - 1, 0))} disabled={at === 0}>
                  이전
                </button>
                <button type="button" onClick={() => setIndex(Math.min(at + 1, active.length - 1))} disabled={at >= active.length - 1}>
                  다음
                </button>
              </div>
            </div>
          ) : null}
          <TierSection tier="note" cards={notes} onShow={show} onEdit={onEdit} />
          {grid ? (
            <details className={styles.gridFold} open={gridOpen} onToggle={(e) => setGridOpen(e.currentTarget.open)} data-testid="grid-fold">
              <summary>원본에서 보기</summary>
              {grid}
            </details>
          ) : null}
        </div>
      )}

      {ledgerLine ? (
        <p className={styles.muted} data-testid="ledger-line">
          {ledgerLine}
        </p>
      ) : null}
    </section>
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
