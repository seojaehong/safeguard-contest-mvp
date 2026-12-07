"use client";

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  markCategory, proposalCategories, proposalSummary,
  type PreviewRow, type ProposalCategory, type ProposalMark
} from "@/lib/risk-v0/first-time/proposal";
import f from "./RiskFirstTimeFlow.module.css";

type Marks = Record<string, ProposalMark>;
type MarkControls = { marks: Marks; setMarks: Dispatch<SetStateAction<Marks>>; disabled: boolean };

function CategoryCard({ category, initiallyOpen, marks, setMarks, disabled }: MarkControls & {
  category: ProposalCategory; initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  // Short previews group by concept ID. Use the corresponding question as the visible title.
  const title = category.label.startsWith("C-") ? category.rows[0].question : category.label.replace(/^harm:/u, "");
  const apply = (mark: ProposalMark) => setMarks(previous => markCategory(category, previous, mark));
  return <section className={f.proposalCard}>
    <h4><button type="button" className={f.categoryTitle} aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>{title} · {category.rows.length}개</span><span aria-hidden="true">{open ? "−" : "+"}</span>
    </button></h4>
    {open && <>
      <div className={f.markButtons} role="group" aria-label={title + " 묶음 표시"}>
        <button type="button" disabled={disabled} onClick={() => apply("present")}>우리 사업장에 있어요</button>
        <button type="button" disabled={disabled} onClick={() => apply("removed")}>모두 빼기</button>
      </div>
      {category.rows.map(row => {
        const mark = marks[row.key] ?? "suggested";
        const toggle = (value: ProposalMark) => setMarks(previous => ({
          ...previous, [row.key]: previous[row.key] === value ? "suggested" : value
        }));
        return <article className={f.proposalRow} key={row.key}>
          <small>{row.job} · {mark === "removed" ? "뺌" : mark === "present" ? "있어요" : "제안"}</small>
          <p>{row.hazard}</p>
          <details><summary>대책 보기</summary><p>{row.controlMeasure || "현장에서 대책을 확인해 주세요."}</p></details>
          <div className={f.markButtons}>
            <button type="button" disabled={disabled} aria-pressed={mark === "present"} onClick={() => toggle("present")}>있어요</button>
            <button type="button" disabled={disabled} aria-pressed={mark === "removed"} onClick={() => toggle("removed")}>빼기</button>
          </div>
        </article>;
      })}
    </>}
  </section>;
}

export function RiskFirstTimeProposal({ rows, marks, setMarks, disabled, guest, onEditJobs, onQuestions, onCreate }: MarkControls & {
  rows: PreviewRow[]; guest?: boolean; onEditJobs: () => void; onQuestions: () => void; onCreate: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const title = heading.current;
    if (!title) return;
    title.focus({ preventScroll: true });
    if (title.getBoundingClientRect().top < 80 || title.getBoundingClientRect().bottom > window.innerHeight) {
      title.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, []);
  const categories = useMemo(() => proposalCategories(rows), [rows]);
  const { kept, needsCheck, removed } = proposalSummary(rows, marks);
  return <div className={f.flow}>
    <h3 ref={heading} tabIndex={-1} className={f.question}>위험 {rows.length}개를 제안했어요.</h3>
    <p className={f.sub}>없는 것은 빼고, 있는 것은 표시해 주세요.</p>
    <p className={f.checkSummary} aria-live="polite"><span>남긴 위험 {kept}개</span> · <span>현장 확인 {needsCheck}개</span> · <span>뺀 위험 {removed}개</span></p>
    <button type="button" className={f.skip} onClick={onEditJobs} disabled={disabled}>일 고치기</button>
    {categories.map((category, i) => <CategoryCard key={category.id} category={category} initiallyOpen={i < 3}
      marks={marks} setMarks={setMarks} disabled={disabled} />)}
    {!kept && <p className={f.sub} role="status">{rows.length ? "하나 이상 남겨 주세요." : "제안할 위험이 없어요. 일을 고치거나 질문으로 확인해 주세요."}</p>}
    <button type="button" className={f.primary} onClick={onCreate} disabled={disabled || !kept}>{guest ? "평가표 초안 보기" : "평가표 만들기"}</button>
    <button type="button" className={f.skip} onClick={onQuestions} disabled={disabled}>질문으로 하나씩 확인하기</button>
  </div>;
}
