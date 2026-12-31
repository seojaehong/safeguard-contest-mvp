"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  proposalMark, proposalSummary, type PreviewRow, type ProposalMark
} from "@/lib/risk-v0/first-time/proposal";
import { answerOf, type RowAnswers } from "@/lib/risk-v0/first-time/row-answers";
import { canAcceptHazardPhotoCandidate, type HazardPhotoGenerationCandidate } from "@/lib/operation-improvements";
import { photoKey, RiskPhotoCard, RiskPhotoPicker, type useRiskPhotoAnalysis } from "./RiskPhotoHazardPanel";
import f from "./RiskFirstTimeFlow.module.css";
import styles from "./RiskLedgerWorkspace.module.css";
import { WorkGroups } from "./risk-first-time/WorkGroups";

type MarkControls = { answers: RowAnswers; onMark: (rows: PreviewRow[], mark: ProposalMark) => void; disabled: boolean };

export function RiskFirstTimeProposal({ retained, typed, retrySave, rows, answers, onMark, fieldJobs, customJobs, disabled, guest, siteName, onEditJobs, onQuestions, onCreate,
  canAnalyzePhotos, readAccessToken, photo, photoMarks, keptPhotos, onPhotoMark }: MarkControls & {
  canAnalyzePhotos?: boolean; readAccessToken?: () => Promise<string | null>;
  photo: ReturnType<typeof useRiskPhotoAnalysis>;
  photoMarks: Record<string, ProposalMark>;
  keptPhotos: HazardPhotoGenerationCandidate[];
  onPhotoMark: (marks: Record<string, ProposalMark>) => void;
  retained: number; fieldJobs: number; customJobs: number; siteName?: string;
  rows: PreviewRow[]; typed?: boolean; retrySave?: boolean; guest?: boolean; onEditJobs: () => void; onQuestions: () => void; onCreate: () => void;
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
  const groups = useMemo(() => {
    const byJob = new Map<string, (PreviewRow & { id: string })[]>();
    for (const row of rows) {
      const job = row.job?.trim() || "기타 작업";
      if (!byJob.has(job)) byJob.set(job, []);
      byJob.get(job)!.push({ ...row, id: row.key });
    }
    return Array.from(byJob, ([name, rows]) => ({ name, rows }));
  }, [rows]);
  const marks = Object.fromEntries(rows.map(({ key }) => [key, proposalMark(answerOf(answers, key))]));
  const { kept, removed } = proposalSummary(rows, marks);
  const showPhotos = !guest && canAnalyzePhotos && readAccessToken;
  const canCreate = kept + fieldJobs + customJobs > 0 || keptPhotos.some(canAcceptHazardPhotoCandidate);
  const markAllPhotos = (mark: ProposalMark) => onPhotoMark(Object.fromEntries(
    photo.analysis.candidates.map(candidate => [photoKey(candidate), mark])
  ));
  return <div className={f.flow + " " + styles.onePath}>
    <h3 ref={heading} tabIndex={-1} className={f.question} aria-live="polite">위험 {kept + keptPhotos.length}개를 담았어요</h3>
    {removed > 0 && <p className={f.sub}>뺀 위험 {removed}개</p>}
    {retained > 0 && <p className={f.sub}>뺀 일에 있던 위험 중 {retained}개는 다른 일에도 있어 남겨 두었어요</p>}
    {rows.length > 0 && <p className={f.sub}>없는 것은 빼고, 있는 것은 표시해 주세요.</p>}
    {(fieldJobs > 0 || customJobs > 0) && <p className={f.sub}>
      {fieldJobs > 0 && <span>현장 확인할 일 {fieldJobs}개 </span>}
      {customJobs > 0 && <span>직접 적은 일 {customJobs}개(현장 확인)</span>}
    </p>}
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
    <button type="button" className={f.skip} onClick={onEditJobs} disabled={disabled}>{typed ? "일 더하거나 빼기" : "일 고치기"}</button>
    <WorkGroups groups={groups} summary={({ rows }) => {
      const { kept, removed } = proposalSummary(rows, marks);
      return removed ? `${kept}개 넣음 · ${removed}개 뺌` : null;
    }} action={({ name, rows }, header) => {
      // 일을 빼는 길은 고르기 화면 하나로 둔다. 여기서 줄 표시로 빼면 다른 일의 공통 위험과 어긋난다
      if (header) return null;
      return <div className={f.markButtons} role="group" aria-label={name + " 묶음 표시"}>
        <button type="button" disabled={disabled} onClick={() => onMark(rows, "present")}>우리 사업장에 있어요</button>
        <button type="button" disabled={disabled} onClick={() => onMark(rows, "removed")}>모두 빼기</button>
      </div>;
    }} render={row => {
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
    }} />
    {!canCreate && <p className={f.sub} role="status">{rows.length ? "담을 위험이 없어요. 위험을 하나 이상 남기거나 다른 일을 골라 주세요." : "제안할 위험이 없어요. 일을 고치거나 질문으로 확인해 주세요."}</p>}
    {!guest && siteName?.trim() && <p className={f.sub}>{siteName.trim()}에 저장해요</p>}
    <div className={styles.stickyActions}>
      <button type="button" className={f.primary} onClick={onCreate} disabled={disabled || photo.analyzing || !canCreate}>{guest ? "평가표 초안 보기" : retrySave ? "다시 저장" : "평가표 만들기"}</button>
    </div>
    {rows.length > 0 && <button type="button" className={f.skip} onClick={onQuestions} disabled={disabled || photo.analyzing}>질문으로 하나씩 확인하기</button>}
  </div>;
}
