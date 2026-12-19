"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  proposalCategories, proposalMark, proposalSummary,
  type PreviewRow, type ProposalCategory, type ProposalMark
} from "@/lib/risk-v0/first-time/proposal";
import { answerOf, type RowAnswers } from "@/lib/risk-v0/first-time/row-answers";
import { canAcceptHazardPhotoCandidate, type HazardPhotoGenerationCandidate } from "@/lib/operation-improvements";
import { photoKey, RiskPhotoCard, RiskPhotoPicker, type useRiskPhotoAnalysis } from "./RiskPhotoHazardPanel";
import f from "./RiskFirstTimeFlow.module.css";

type MarkControls = { answers: RowAnswers; onMark: (rows: PreviewRow[], mark: ProposalMark) => void; disabled: boolean };

function CategoryCard({ category, initiallyOpen, answers, onMark, disabled }: MarkControls & {
  category: ProposalCategory; initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  // 긴 미리보기는 재해형태 이름(harmLabel)으로, 짧은 미리보기는 개념 ID 로 묶인다 — 개념 ID(C-·F- 등)는 화면에 내지 않고 그 질문 문구를 제목으로 쓴다.
  const harmLabel = category.rows[0].harmLabel?.trim();
  const title = harmLabel || (category.label.startsWith("harm:") ? category.label.slice("harm:".length) : category.rows[0].question);
  const apply = (mark: ProposalMark) => onMark(category.rows, mark);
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
        const answer = answerOf(answers, row.key);
        const mark = proposalMark(answer);
        const toggle = (value: ProposalMark) => onMark([row], mark === value ? "suggested" : value);
        return <article className={f.proposalRow} key={row.key}>
          <small>{row.job} · {mark === "removed" ? "뺌" : mark === "present" ? "있어요" : answer.value === "unknown" ? "현장 확인" : "제안"}
            {"legacy" in answer && answer.legacy && " · 이어서 가져온 표시"}</small>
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

export function RiskFirstTimeProposal({ rows, answers, onMark, fieldJobs, customJobs, disabled, guest, siteName, onEditJobs, onQuestions, onCreate,
  canAnalyzePhotos, readAccessToken, photo, photoMarks, keptPhotos, onPhotoMark }: MarkControls & {
  canAnalyzePhotos?: boolean; readAccessToken?: () => Promise<string | null>;
  photo: ReturnType<typeof useRiskPhotoAnalysis>;
  photoMarks: Record<string, ProposalMark>;
  keptPhotos: HazardPhotoGenerationCandidate[];
  onPhotoMark: (marks: Record<string, ProposalMark>) => void;
  fieldJobs: number; customJobs: number; siteName?: string;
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
  const marks = Object.fromEntries(rows.map(({ key }) => [key, proposalMark(answerOf(answers, key))]));
  const { kept, needsCheck, removed } = proposalSummary(rows, marks);
  const showPhotos = !guest && canAnalyzePhotos && readAccessToken;
  const canCreate = kept + fieldJobs + customJobs > 0 || keptPhotos.some(canAcceptHazardPhotoCandidate);
  const markAllPhotos = (mark: ProposalMark) => onPhotoMark(Object.fromEntries(
    photo.analysis.candidates.map(candidate => [photoKey(candidate), mark])
  ));
  return <div className={f.flow}>
    <h3 ref={heading} tabIndex={-1} className={f.question}>위험 {rows.length}개를 제안했어요.</h3>
    <p className={f.sub}>없는 것은 빼고, 있는 것은 표시해 주세요.</p>
    <p className={f.checkSummary} aria-live="polite"><span>남긴 위험 {kept + keptPhotos.length}개</span> · <span>현장 확인 {needsCheck}개</span> · <span>뺀 위험 {removed}개</span>
      {fieldJobs > 0 && <span> · 현장 확인할 일 {fieldJobs}개</span>}
      {customJobs > 0 && <span> · 직접 적은 일 {customJobs}개(현장 확인)</span>}
    </p>
    {showPhotos && <section aria-label="사진으로 위험 더하기">
      <h4>사진으로 위험 더하기</h4>
      <RiskPhotoPicker photo={photo} disabled={disabled} readAccessToken={readAccessToken} />
      <RiskPhotoCard photo={photo} actions={<>
        <button type="button" disabled={disabled} onClick={() => markAllPhotos("present")}>모두 넣기</button>
        <button type="button" disabled={disabled} onClick={() => markAllPhotos("removed")}>모두 빼기</button>
      </>} mark={key => photoMarks[key] === "removed" ? "뺌" : photoMarks[key] === "present" ? "있어요" : "제안"}
        controls={(_, key) => {
          const toggle = (mark: ProposalMark) => onPhotoMark({ ...photoMarks, [key]: photoMarks[key] === mark ? "suggested" : mark });
          return <>
            <button type="button" disabled={disabled} aria-pressed={photoMarks[key] === "present"} onClick={() => toggle("present")}>있어요</button>
            <button type="button" disabled={disabled} aria-pressed={photoMarks[key] === "removed"} onClick={() => toggle("removed")}>빼기</button>
          </>;
        }} />
    </section>}
    <button type="button" className={f.skip} onClick={onEditJobs} disabled={disabled}>일 고치기</button>
    {categories.map((category, i) => <CategoryCard key={category.id} category={category}
      initiallyOpen={i < 3 || category.rows.some(row => marks[row.key] === "present" || marks[row.key] === "removed")}
      answers={answers} onMark={onMark} disabled={disabled} />)}
    {!canCreate && <p className={f.sub} role="status">{rows.length ? "하나 이상 남겨 주세요." : "제안할 위험이 없어요. 일을 고치거나 질문으로 확인해 주세요."}</p>}
    {!guest && siteName?.trim() && <p className={f.sub}>{siteName.trim()}에 저장해요</p>}
    <button type="button" className={f.primary} onClick={onCreate} disabled={disabled || photo.analyzing || !canCreate}>{guest ? "평가표 초안 보기" : "평가표 만들기"}</button>
    <button type="button" className={f.skip} onClick={onQuestions} disabled={disabled || photo.analyzing}>질문으로 하나씩 확인하기</button>
  </div>;
}
