"use client";

import { useRef, useState, type ReactNode } from "react";
import { MAX_CUSTOM_JOBS } from "@/lib/risk-v0/first-time/custom-job";
import { findBusinessTypes, findIndustries, findJobs, industryName, nearestBusinesses, popularBusinesses, type IndustryOption, type JobOption } from "@/lib/risk-v0/first-time/industry-search";
import f from "./RiskFirstTimeFlow.module.css";
import styles from "./RiskLedgerWorkspace.module.css";

function PickerBack({ onBack, disabled }: { onBack?: () => void; disabled: boolean }) {
  return onBack ? <button type="button" className={f.back} aria-label="이전" onClick={onBack} disabled={disabled}>‹</button> : null;
}

export function IndustryPicker({ options, suggested, disabled, query, onQueryChange, onLookup, workplaceResults, notice, onPick, onBack }: {
  options: IndustryOption[]; suggested: IndustryOption[]; disabled: boolean;
  query: string; onQueryChange: (value: string) => void; onLookup?: () => void; workplaceResults: ReactNode;
  /** 조회 결과 안내(실패·추천 없음) — 검색칸·「사업자번호로 찾기」 바로 밑에 보인다(모바일에서 맨 위 문구가 안 보였다, 261223) */
  notice?: ReactNode;
  onPick: (option: IndustryOption, typeId?: string) => void; onBack?: () => void;
}) {
  const [limit, setLimit] = useState(6);
  const search = useRef<HTMLInputElement>(null);
  const isBizNo = /^[0-9]{10}$/u.test(query.replace(/[-\s]/gu, ""));
  const visibleSuggestions = query.trim() ? [] : suggested;
  const common = ["korean", "chinese", "other", "90101", "50006", "91001"]
    .flatMap(id => options.filter(option => option.id === id && !visibleSuggestions.some(match => match.id === id)));
  const direct = isBizNo ? [] : findBusinessTypes(options, query);
  const matches = isBizNo ? [] : findIndustries(options, query).filter(option =>
    !direct.some(m => (m.industry.id === option.id && m.type.label === option.label) || (m.industry.id === "91002" && m.type.id === option.id)));
  const missed = Boolean(query.trim()) && !isBizNo && !direct.length && !matches.length;
  const short = missed && query.trim().length === 1;
  const enteringNumber = /\d{4}/u.test(query.normalize("NFKC").replace(/[-\s]/gu, ""));
  const similar = missed ? nearestBusinesses(options, query) : [];
  const businesses = missed && !short ? (similar.length ? similar : popularBusinesses(options)) : direct;
  function pickOption(option: IndustryOption) {
    // The old restaurant shortcuts remain visible, but new answers use the same type as search.
    const food = options.find(o => o.id === "91002");
    if (food?.types?.some(type => type.id === option.id)) return onPick(food, option.id);
    // Other restaurants choose a reviewed type on the next screen.
    if (food?.types?.length && option.id === "other") return onPick(food);
    onPick(option);
  }
  const group = (label: string, items: IndustryOption[]) => items.length > 0 && (
    <div role="group" aria-label={label} className={f.rows}>
      <h4 className={f.groupTitle}>{label}</h4>
      {items.map(item => <button key={item.id} className={f.row} type="button" aria-pressed={false}
        onClick={() => pickOption(item)} disabled={disabled}><span>{industryName(item)}
          {item.examples && <small>{item.examples.join(" · ")}</small>}
          {industryName(item) !== item.label && <small>{item.label}</small>}</span></button>)}
    </div>
  );
  return <div className={f.flow} data-ask>
    <PickerBack onBack={onBack} disabled={disabled} />
    <h3 className={f.question}>어떤 업종인가요?</h3>
    {group("조회한 업종과 가까워요", visibleSuggestions)}
    <label className={styles.field}><span>업종 검색</span>
      <input ref={search} type="search" value={query} placeholder={onLookup ? "사업자등록번호 10자리 또는 업종 이름" : "예) 창고, 건물 관리"} disabled={disabled}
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
      {short && <p className={f.sub} role="status">업종 이름을 두 글자 이상 입력해 주세요.</p>}
      {missed && !short && enteringNumber && onLookup && <p className={f.sub} role="status">
        찾는 업종이 없어요. 사업자번호로 찾으려면 숫자 10자리만 입력해 주세요.
      </p>}
      {missed && !short && !enteringNumber && !similar.length && <p className={f.sub} role="status">
        찾는 업종이 없어요. 하는 일이 드러나는 다른 이름으로 찾아 보세요.
      </p>}
      {missed && !short && !enteringNumber && (onLookup
        ? <button className={f.skip} type="button" disabled={disabled} onClick={() => {
          onQueryChange("");
          search.current?.focus();
        }}>사업자번호로 찾기</button>
        : <a className={f.skip} href="/login?next=/tools/risk-ledger">사업자번호로 찾기 (로그인)</a>)}
      {businesses.length > 0 && <div className={f.rows}>
        {missed && <h4 className={f.groupTitle} role="status">{similar.length ? "비슷한 사업" : "자주 찾는 사업"}</h4>}
        {businesses.map(({ industry, type }) => <button key={industry.id + ":" + type.id} className={f.row}
          type="button" aria-pressed={false} disabled={disabled} onClick={() => onPick(industry, type.id)}>
          <span>{type.label}<small>{type.examples?.join(" · ")}</small>
            {industry.label !== type.label && <small>{officialBusinessName(options, industry, type.id)}</small>}</span>
        </button>)}
      </div>}
      {group("검색 결과", matches.slice(0, limit))}
      {matches.length > limit && <button type="button" className={f.skip} onClick={() => setLimit(limit + 6)} disabled={disabled}>더 보기</button>}
    </> : group("자주 쓰는 업종", common)}
  </div>;
}

function officialBusinessName(options: IndustryOption[], industry: IndustryOption, typeId: string) {
  return industry.id === "91002" ? options.find(o => o.id === typeId)?.label ?? industry.label : industry.label;
}

export function JobPicker({ industry, options, selected, onChange, customJobs, onCustom, onNext, onBack, disabled, maxSelectable }: {
  industry: IndustryOption; options: JobOption[]; selected: string[]; onChange: (ids: string[]) => void;
  customJobs: string[]; onCustom: (names: string[]) => void; onNext: (names: string[]) => void; onBack: () => void; disabled: boolean;
  /** 비회원 일 상한 — 상한까지 찼으면 「다 해요」 대신 「선택 풀기」를 보인다 */
  maxSelectable?: number;
}) {
  const [query, setQuery] = useState("");
  const noListedJobs = options.every(job => job.id === "unlisted");
  const [editing, setEditing] = useState(noListedJobs || customJobs.length > 0);
  const [input, setInput] = useState("");
  const name = input.trim();
  const duplicate = customJobs.includes(name);
  const nextJobs = name && !duplicate ? [...customJobs, name] : customJobs;
  const customCount = nextJobs.length;
  const tooMany = maxSelectable !== undefined && selected.length + customCount > maxSelectable;
  const codes = options.flatMap(job => job.codes ?? [job.id]);
  // 옛 답은 묶음의 일부만 갖고 있을 수 있다. 꺼진 것처럼 보이면 그 위험을 뺄 수 없다
  const isChecked = (job: JobOption) => [...(job.codes ?? [job.id]), ...(job.twins ?? [])].some(id => selected.includes(id));
  const selectedCount = options.filter(isChecked).length;
  const allSelected = codes.length > 0 && options.every(job => (job.codes ?? [job.id]).every(id => selected.includes(id)) || job.twins?.some(id => selected.includes(id)));
  function toggle(job: JobOption, on: boolean) {
    const next = new Set(selected);
    for (const code of job.codes ?? [job.id]) {
      if (on) next.add(code);
      else next.delete(code);
    }
    if (!on) for (const code of job.twins ?? []) next.delete(code);
    onChange([...next]);
  }
  const visible = findJobs(options, query);
  return <div className={f.flow} data-ask>
    <PickerBack onBack={onBack} disabled={disabled} />
    <p className={f.count}>고른 업종 · {industryName(industry)}</p>
    <h3 className={f.question}>어떤 일을 하나요?</h3>
    <p className={f.sub}>{noListedJobs ? "준비된 일 목록이 없어요. 현장에서 하는 일을 아래에 직접 적어 주세요." : "우리 사업장에서 안 하는 일은 빼 주세요."}</p>
    {options.length > 15 && <label className={styles.field}><span>하는 일 검색</span>
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} disabled={disabled} /></label>}
    <div className={f.selection}><span aria-live="polite">고른 일 {selectedCount + customCount}개{maxSelectable && selected.length + customCount === maxSelectable && ` (비회원 최대 ${maxSelectable}개)`}</span>
      {!!codes.length && <button type="button" className={styles.quiet} onClick={() => onChange(allSelected ? [] : [...new Set([...codes, ...options.flatMap(job => job.twins ?? []).filter(id => selected.includes(id))])])} disabled={disabled}>{allSelected ? "선택 풀기" : "다 해요"}</button>}</div>
    <div className={f.jobList} role="group" aria-label="하는 일">
      {visible.map(job => <label key={job.id} className={f.job}>
        <input type="checkbox" checked={isChecked(job)} disabled={disabled}
          onChange={e => toggle(job, e.target.checked)} />
        <span>{job.displayLabel ?? job.label}{job.displayLabel && <small>{job.label}</small>}</span>
      </label>)}
      {!!options.length && !visible.length && <p className={f.sub}>찾는 일이 없으면 아래에 직접 적어 주세요.</p>}
    </div>
    <button type="button" className={f.skip} aria-expanded={editing} disabled={disabled}
      onClick={() => { if (editing) setInput(""); setEditing(!editing); }}>목록에 없는 일이 있어요</button>
    {customJobs.map((job, index) => <div className={styles.bar} key={job}>
      <span>{job}</span>
      <button type="button" className={styles.quiet} disabled={disabled} aria-label={job + " 빼기"}
        onClick={() => { if (job === name) setInput(""); onCustom(customJobs.filter((_, i) => i !== index)); }}>빼기</button>
    </div>)}
    {editing && customJobs.length < MAX_CUSTOM_JOBS && <>
      <label className={styles.field}><span>일 이름</span>
        <input aria-label="일 이름" aria-describedby="custom-job-help" value={input} disabled={disabled}
          onChange={e => setInput([...e.target.value.normalize("NFC")].slice(0, 30).join(""))} />
        <small id="custom-job-help">사람 이름은 빼고 하는 일만 30자 안으로 적어 주세요. 5개까지 더할 수 있어요.</small>
      </label>
      {duplicate && <p role="status">이미 더한 일이에요.</p>}
      <button type="button" className={styles.quiet} disabled={disabled || !name || duplicate || tooMany}
        onClick={() => { onCustom(nextJobs); setInput(""); }}>일 추가</button>
    </>}
    {tooMany && <p role="status">비회원은 일을 {maxSelectable}개까지 고를 수 있어요.</p>}
    <button type="button" className={f.primary} disabled={disabled || tooMany || (!selected.length && !customCount)}
      onClick={() => onNext(nextJobs)}>다음</button>
  </div>;
}
