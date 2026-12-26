import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import styles from "../RiskLedgerWorkspace.module.css";

type Group<T> = { name: string; rows: T[] };

export function WorkGroups<T extends { id: string }>({ groups, editing, summary, action, render, focus, keep, collapse }: {
  groups: Group<T>[];
  editing?: string | null;
  keep?: string[]; collapse?: () => void;
  focus?: { id: string; field?: string } | null;
  summary: (group: Group<T>) => ReactNode;
  action?: (group: Group<T>, header: boolean) => ReactNode;
  render: (row: T, hidden?: boolean) => ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(() =>
    groups[0] && (!groups[0].name || (groups.length === 1 && groups[0].rows.length <= 6)) ? groups[0].name : null);
  const [all, setAll] = useState(false);
  const [more, setMore] = useState<string[]>([]);
  const anchor = useRef<{ button: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    const previous = anchor.current;
    if (!previous) return;
    const list = previous.button.closest<HTMLElement>("." + styles.groupList);
    if (list) list.scrollTop += previous.button.getBoundingClientRect().top - previous.top;
    window.scrollBy({ top: previous.button.getBoundingClientRect().top - previous.top, behavior: "instant" });
    anchor.current = null;
  }, [open, all]);
  useLayoutEffect(() => {
    if (!focus) return;
    const card = document.getElementById("first-risk-" + focus.id);
    const input = Array.from(card?.querySelectorAll<HTMLElement>("label") ?? []).find(label =>
      label.textContent?.includes(focus.field || "위험성"))?.querySelector<HTMLElement>("input, textarea, select");
    (input ?? card)?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "center" });
  }, [focus]);

  return <>
    {groups.length > 1 && <button type="button" className={styles.expandAll + " " + styles.quiet}
      onClick={() => { collapse?.(); setOpen(null); setAll(!all); }}>{all ? "모두 접기" : "모두 펼치기"}</button>}
    <div className={styles.groupList}>
      {groups.map(group => {
        const { rows, name } = group;
        const pinned = rows.some(row => row.id === editing);
        const expanded = pinned || all || open === name;
        const limit = name ? 10 : 3;
        const visible = more.includes(name) || all || rows.slice(limit).some(row => row.id === editing) ? rows : rows.slice(0, limit);
        return <section key={name}>
          <div className={styles.groupHead}>
            <button type="button" className={styles.rowCard} aria-expanded={expanded}
              onClick={event => {
                anchor.current = { button: event.currentTarget, top: event.currentTarget.getBoundingClientRect().top };
                if (pinned) collapse?.();
                setAll(false);
                setOpen(expanded ? null : name);
              }}>
              <strong>{name ? name + " · 위험 " : "현장에서 적을 위험 "}{rows.length}개</strong>
              <span className={styles.rowCardMeta}>{summary(group)}</span>
            </button>
            {action?.(group, true)}
          </div>
          {expanded && action?.(group, false)}
          {rows.map((row, index) => {
            if (expanded && index < visible.length) return render(row);
            return keep?.includes(row.id) ? render(row, true) : null;
          })}
          {expanded && visible.length < rows.length && <button type="button" className={styles.quiet} onClick={event => {
            const section = event.currentTarget.closest("section");
            setMore([...more, name]);
            requestAnimationFrame(() => section?.querySelectorAll<HTMLElement>("article")[limit]?.querySelector("button")?.focus());
          }}>나머지 {rows.length - visible.length}줄 보기</button>}
        </section>;
      })}
    </div>
  </>;
}
