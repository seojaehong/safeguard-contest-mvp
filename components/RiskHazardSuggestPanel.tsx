"use client";

import { useState } from "react";

import type { HazardSuggestResult } from "@/lib/risk-v0/hazard-suggest";
import { presentSuggestions, type SuggestionsView } from "@/lib/risk-v0/hazard-suggest-view";

import styles from "./RiskLedgerWorkspace.module.css";

// 참고 위험요인 — 건설 공종·서비스 업종 이름으로 우리 위험요인 참고표를 본다. 원장에 자동으로 넣지 않는다(사람이 고른다).
// 화면 글은 hazard-suggest-view 가 만든다(근거 조문 링크·중대성 짧은 말, 내부 값 미노출).

type Kind = "construction" | "service";
export type SuggestQuery = Record<string, string>;

export function RiskHazardSuggestPanel({ fetchSuggestions, disabled }: { fetchSuggestions: (query: SuggestQuery) => Promise<HazardSuggestResult>; disabled?: boolean }) {
  const [kind, setKind] = useState<Kind>("construction");
  const [draft, setDraft] = useState({ constructionType: "", constructionUnit: "", constructionTask: "", serviceArea: "" });
  const [view, setView] = useState<SuggestionsView | null>(null);
  const [state, setState] = useState<{ loading: boolean; error: string }>({ loading: false, error: "" });

  const ready = kind === "service" || Boolean(draft.constructionType.trim() || draft.constructionUnit.trim() || draft.constructionTask.trim());

  async function look() {
    const query: SuggestQuery =
      kind === "service"
        ? { sector: "service", ...(draft.serviceArea.trim() ? { serviceArea: draft.serviceArea.trim() } : {}) }
        : Object.fromEntries(
            (["constructionType", "constructionUnit", "constructionTask"] as const).map((k) => [k, draft[k].trim()]).filter(([, v]) => v !== "")
          );
    setState({ loading: true, error: "" });
    try {
      setView(presentSuggestions(await fetchSuggestions(query)));
      setState({ loading: false, error: "" });
    } catch (error) {
      setState({ loading: false, error: error instanceof Error ? error.message : "참고 위험요인을 불러오지 못했습니다." });
    }
  }

  return (
    <section className={styles.block} data-testid="risk-hazard-suggest">
      <h2>참고 위험요인</h2>
      <p className={styles.muted}>빠뜨린 위험요인이 없는지 견줘 보는 참고표입니다. 평가표에 자동으로 넣지 않고, 현장 평가가 우선합니다.</p>
      <div className={styles.bar} role="radiogroup" aria-label="찾는 방법">
        <label className={styles.choice}>
          <input type="radio" name="suggest-kind" checked={kind === "construction"} onChange={() => setKind("construction")} /> 건설 공사
        </label>
        <label className={styles.choice}>
          <input type="radio" name="suggest-kind" checked={kind === "service"} onChange={() => setKind("service")} /> 서비스업
        </label>
      </div>
      <div className={styles.bar}>
        {kind === "construction" ? (
          <>
            <label className={styles.field}><span>공종</span><input value={draft.constructionType} maxLength={100} onChange={(e) => setDraft({ ...draft, constructionType: e.target.value })} placeholder="예: 철근콘크리트 공사" /></label>
            <label className={styles.field}><span>단위작업</span><input value={draft.constructionUnit} maxLength={100} onChange={(e) => setDraft({ ...draft, constructionUnit: e.target.value })} placeholder="예: 거푸집 작업" /></label>
            <label className={styles.field}><span>세부작업</span><input value={draft.constructionTask} maxLength={100} onChange={(e) => setDraft({ ...draft, constructionTask: e.target.value })} /></label>
          </>
        ) : (
          <label className={styles.field}><span>업종 갈래(비우면 전체)</span><input value={draft.serviceArea} maxLength={40} onChange={(e) => setDraft({ ...draft, serviceArea: e.target.value })} placeholder="예: 편의점" /></label>
        )}
        <button type="button" onClick={() => void look()} disabled={!ready || state.loading || disabled}>참고 위험요인 보기</button>
      </div>
      {state.loading ? <p className={styles.notice}>찾는 중입니다…</p> : null}
      {state.error ? <p className={styles.error} role="status">{state.error}</p> : null}
      {view ? (
        <>
          <p className={styles.notice}>{view.summary}</p>
          {view.items.length === 0 ? <p className={styles.muted}>맞는 참고 위험요인이 없습니다. 이름을 줄이거나 다른 갈래로 찾아 보십시오.</p> : null}
          <ul className={styles.findings}>
            {view.items.map((item) => (
              <li key={item.key} className={styles.suggestion}>
                <p className={styles.suggestionHead}>
                  <strong>{item.hazard}</strong>
                  {item.severity ? <span className={styles.tag}>중대성 참고 · {item.severity}</span> : null}
                  {item.pending ? <span className={styles.tag}>확인 중</span> : null}
                </p>
                {item.about ? <p className={styles.muted}>{item.about}</p> : null}
                {item.measures.length ? (
                  <ul className={styles.measureList}>
                    {item.measures.map((m) => <li key={m}>{m}</li>)}
                  </ul>
                ) : null}
                {item.legal.length ? (
                  <p className={styles.muted}>
                    근거 조문:{" "}
                    {item.legal.map((l, i) => (
                      <span key={`${l.text}-${i}`}>
                        {i > 0 ? " · " : null}
                        {l.href ? <a href={l.href} target="_blank" rel="noopener noreferrer">{l.text}</a> : l.text}
                      </span>
                    ))}
                  </p>
                ) : null}
                {item.sources.length ? (
                  <p className={styles.muted}>
                    출처:{" "}
                    {item.sources.map((s, i) => (
                      <span key={`${s.text}-${i}`}>
                        {i > 0 ? " · " : null}
                        {s.href ? <a href={s.href} target="_blank" rel="noopener noreferrer">{s.text}</a> : s.text}
                      </span>
                    ))}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
