"use client";

import { useState, type ReactNode } from "react";
import { findIndustries, findJobs, industryName, type IndustryOption, type JobOption } from "@/lib/risk-v0/first-time/industry-search";
import f from "./RiskFirstTimeFlow.module.css";
import styles from "./RiskLedgerWorkspace.module.css";

function PickerProgress({ step, onBack, disabled }: { step: 1 | 2; onBack?: () => void; disabled: boolean }) {
  return <div className={f.top}>
    {onBack && <button type="button" className={f.back} aria-label="이전" onClick={onBack} disabled={disabled}>‹</button>}
    <div className={f.meter} role="progressbar" aria-label="제안본 준비" aria-valuemin={0} aria-valuemax={2} aria-valuenow={step}>
      <span style={{ width: step === 1 ? "50%" : "100%" }} />
    </div>
    <span className={f.count}>준비 {step} / 2</span>
  </div>;
}

export function IndustryPicker({ options, suggested, disabled, query, onQueryChange, onLookup, workplaceResults, notice, onPick, onBack }: {
  options: IndustryOption[]; suggested: IndustryOption[]; disabled: boolean;
  query: string; onQueryChange: (value: string) => void; onLookup?: () => void; workplaceResults: ReactNode;
  /** 조회 결과 안내(실패·추천 없음) — 검색칸·「사업자번호로 찾기」 바로 밑에 보인다(모바일에서 맨 위 문구가 안 보였다, 261223) */
  notice?: ReactNode;
  onPick: (option: IndustryOption) => void; onBack?: () => void;
}) {
  const [limit, setLimit] = useState(6);
  const isBizNo = /^[0-9]{10}$/u.test(query.replace(/[-\s]/gu, ""));
  const visibleSuggestions = query.trim() ? [] : suggested;
  const common = ["korean", "chinese", "other", "90101", "50006", "91001"]
    .flatMap(id => options.filter(option => option.id === id && !visibleSuggestions.some(match => match.id === id)));
  const matches = isBizNo ? [] : findIndustries(options, query);
  const group = (label: string, items: IndustryOption[]) => items.length > 0 && (
    <div role="group" aria-label={label} className={f.rows}>
      <h4 className={f.groupTitle}>{label}</h4>
      {items.map(item => <button key={item.id} className={f.row} type="button" aria-pressed={false}
        onClick={() => onPick(item)} disabled={disabled}><span>{industryName(item)}
          {industryName(item) !== item.label && <small>{item.label}</small>}</span></button>)}
    </div>
  );
  return <div className={f.flow}>
    <PickerProgress step={1} onBack={onBack} disabled={disabled} />
    <h3 className={f.question}>어떤 업종인가요?</h3>
    {group("조회한 업종과 가까워요", visibleSuggestions)}
    <label className={styles.field}><span>업종 검색</span>
      <input type="search" value={query} placeholder={onLookup ? "사업자등록번호 10자리 또는 업종 이름" : "예) 창고, 건물 관리"} disabled={disabled}
        onKeyDown={e => {
          if (e.key === "Enter" && isBizNo && onLookup && !disabled && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onLookup();
          }
        }}
        onChange={e => { onQueryChange(e.target.value); setLimit(6); }} /></label>
    {isBizNo && (onLookup ? <>
      <button type="button" className={f.primary} onClick={onLookup} disabled={disabled}>사업자번호로 찾기</button>
      <p className={f.sub}>근로복지공단 공개 정보로 찾아요. 번호는 저장하지 않아요.</p>
      {workplaceResults}
    </> : <>
      <p className={f.sub} role="status">사업자번호로 찾으려면 로그인하세요.</p>
      <a href="/login?next=/tools/risk-ledger">로그인</a>
    </>)}
    {notice}
    {query.trim() && !isBizNo ? <>
      {group("검색 결과", matches.slice(0, limit))}
      {!matches.length && <p className={f.sub} role="status">찾는 업종이 없어요. 짧은 낱말로 다시 찾아보세요.</p>}
      {matches.length > limit && <button type="button" className={f.skip} onClick={() => setLimit(limit + 6)} disabled={disabled}>더 보기</button>}
    </> : group("자주 쓰는 업종", common)}
  </div>;
}

export function JobPicker({ industry, options, selected, onChange, customJob, onCustom, onNext, onBack, disabled, maxSelectable }: {
  industry: IndustryOption; options: JobOption[]; selected: string[]; onChange: (ids: string[]) => void;
  customJob: string; onCustom: (name: string) => void; onNext: () => void; onBack: () => void; disabled: boolean;
  /** 비회원 일 상한 — 상한까지 찼으면 「다 해요」 대신 「선택 풀기」를 보인다 */
  maxSelectable?: number;
}) {
  const [query, setQuery] = useState("");
  const noListedJobs = options.every(job => job.id === "unlisted");
  const [editing, setEditing] = useState(noListedJobs || Boolean(customJob));
  const customCount = customJob.trim() ? 1 : 0;
  const capacity = maxSelectable === undefined ? options.length : maxSelectable - customCount;
  const allSelected = options.length > 0 && selected.length >= Math.min(options.length, capacity);
  function toggleAll() {
    if (allSelected) return onChange([]);
    const ids = options.map(job => job.id);
    if (ids.length <= capacity) return onChange(ids);
    const remaining = ids.filter(id => !selected.includes(id)).slice(0, capacity - selected.length);
    onChange([...selected, ...remaining]);
  }
  const visible = findJobs(options, query);
  return <div className={f.flow}>
    <PickerProgress step={2} onBack={onBack} disabled={disabled} />
    <p className={f.count}>고른 업종 · {industryName(industry)}</p>
    <h3 className={f.question}>어떤 일을 하나요?</h3>
    <p className={f.sub}>{noListedJobs ? "준비된 일 목록이 없어요. 현장에서 하는 일을 아래에 직접 적어 주세요." : "우리 사업장에서 안 하는 일은 빼 주세요."}</p>
    {options.length > 15 && <label className={styles.field}><span>하는 일 검색</span>
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} disabled={disabled} /></label>}
    <div className={f.selection}><span aria-live="polite">고른 일 {selected.length + customCount}개{options.length > capacity && allSelected && ` (비회원 최대 ${maxSelectable}개)`}</span>
      <button type="button" className={styles.quiet} onClick={toggleAll} disabled={disabled}>{allSelected ? "선택 풀기" : "다 해요"}</button></div>
    <div className={f.jobList} role="group" aria-label="하는 일">
      {visible.map(job => <label key={job.id} className={f.job}>
        <input type="checkbox" checked={selected.includes(job.id)} disabled={disabled}
          onChange={e => onChange(e.target.checked ? [...selected, job.id] : selected.filter(id => id !== job.id))} />
        <span>{job.displayLabel ?? job.label}{job.displayLabel && <small>{job.label}</small>}</span>
      </label>)}
      {!visible.length && <p className={f.sub}>찾는 일이 없으면 아래에 직접 적어 주세요.</p>}
    </div>
    <button type="button" className={f.skip} aria-expanded={editing} disabled={disabled}
      onClick={() => { setEditing(!editing); if (editing) onCustom(""); }}>목록에 없는 일이 있어요</button>
    {editing && <label className={styles.field}><span>일 이름</span>
      <input aria-label="일 이름" aria-describedby="custom-job-help" value={customJob} disabled={disabled}
        onChange={e => onCustom([...e.target.value.normalize("NFC")].slice(0, 30).join(""))} />
      <small id="custom-job-help">사람 이름은 빼고 하는 일만 30자 안으로 적어 주세요.</small></label>}
    <button type="button" className={f.primary} disabled={disabled || (!selected.length && !customJob.trim())} onClick={onNext}>다음</button>
  </div>;
}
