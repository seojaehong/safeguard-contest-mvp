"use client";
// 「처음 만들어요」 — 쓰던 서식이 없는 사업장이 정해진 질문에 답해 평가표 초안을 만든다(음식점부터).
// 위험마다 한 화면에 한 번 묻고, 여러 일에 걸친 위험은 「어느 일에서요?」로 고른다(261201 재홍님 결정).
// 답은 선택지 코드만 서버로 간다. 위험요인·대책 문장은 라이브러리 원문, 위험성 수준은 사람이 정한다.
import { useEffect, useMemo, useRef, useState } from "react";
import { carryRows, saveCarry, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/carry";
import { answerOf, beginDetail, confirmRows, deferRows, reconcileRows, toSubmittedPresence, unanswered, type PendingAnswers, type RowAnswers } from "@/lib/risk-v0/first-time/row-answers";
import { FIRST_TIME_BUSINESSES, FIRST_TIME_JOBS, GUEST_JOB_LIMIT_MESSAGE, GUEST_MAX_JOBS } from "@/lib/risk-v0/first-time/choices";
import { planQuestions, presenceFromGroupAnswers, type GroupAnswer, type Presence, type Question } from "@/lib/risk-v0/first-time/questions";
import { initialProposalJobs, type PreviewRow, type ProposalMark } from "@/lib/risk-v0/first-time/proposal";
import { addPhotoCandidates, photoKey, useRiskPhotoAnalysis } from "./RiskPhotoHazardPanel";
import { canAcceptHazardPhotoCandidate } from "@/lib/operation-improvements";
import { RiskFirstTimeProposal } from "./RiskFirstTimeProposal";
import { IndustryPicker, JobPicker } from "./RiskFirstTimeIndustryPicker";
import { suggestIndustries, type IndustryOption, type JobOption } from "@/lib/risk-v0/first-time/industry-search";
import styles from "./RiskLedgerWorkspace.module.css";
import f from "./RiskFirstTimeFlow.module.css";

type Scope = { organizationId: string; siteId: string };
type Api = <T>(method: string, path: string, body?: unknown, requestId?: string) => Promise<T>;
type Workplace = { name: string; address: string; headcount: number | null; band: "under5" | "5to49" | "50plus" | "unknown"; restaurant: boolean; industry: string | null; industryCode?: string | null; ksicCode?: string | null };
type Selection = { business: string | null; jobs: string[]; customJob?: string; customOnly?: true };
type Step = "biz" | "business" | "jobs" | "similar" | "proposal" | "presence" | "resumeError";

const BAND_TEXT: Record<Workplace["band"], string> = {
  under5: "5명 미만",
  "5to49": "5~49명",
  "50plus": "50명 이상",
  unknown: "인원 모름"
};
const PRESENCE_TEXT: Record<Presence, string> = { yes: "있어요", no: "없어요", unknown: "모르겠어요" };
const LOOKUP_FAIL: Record<string, string> = {
  "no-key": "지금은 조회를 쓸 수 없어요. 아래에서 직접 골라 주세요.",
  upstream: "공단 조회가 잠시 안 돼요. 직접 골라 주세요.",
  none: "그 번호로 등록된 사업장을 찾지 못했어요. 직접 골라 주세요.",
  mismatch: "조회 결과가 번호와 맞지 않아요. 직접 골라 주세요."
};

function questionChoice(question: Question, answers: RowAnswers): Presence | undefined {
  const first = answerOf(answers, question.items[0].key).value;
  return first !== "unanswered" && question.items.every(item => answerOf(answers, item.key).value === first) ? first : undefined;
}

type DetailPresence = "yes" | "no";

function HarmDetails({ jobs, items, mode, answers, disabled, onConfirm }: {
  jobs: NonNullable<Question["jobs"]>; items: Question["items"]; mode: DetailPresence; answers: RowAnswers; disabled: boolean;
  onConfirm: (pending: PendingAnswers) => void;
}) {
  const [pending, setPending] = useState(() => beginDetail(items, answers, mode));
  const visibleValue = (key: string) => pending[key] ?? answerOf(answers, key).value;
  const toggle = (keys: string[], checked: boolean) => setPending(previous => {
    const next = { ...previous };
    for (const key of keys) next[key] = checked ? mode : "unknown";
    return next;
  });
  return <div>
    <p className={f.question}>어느 일에서요?</p>
    <p className={f.sub}>아직 답하지 않은 항목은 「{PRESENCE_TEXT[mode]}」로 미리 체크했어요. 전에 고른 답은 그대로예요. 바꿀 항목을 누르고 다음 질문으로 가면 저장해요.</p>
    {jobs.map(job => {
      const keys = job.items.flatMap(item => item.keys);
      const newlyChecked = keys.filter(key => answerOf(answers, key).value === "unanswered" && pending[key] === mode).length;
      const checked = job.items.filter(item => item.keys.every(key => visibleValue(key) === mode)).length;
      return <details className={f.detailJob} key={job.originalName ?? job.name}>
        <summary>{job.name}{job.originalName && jobs.some(other => other !== job && other.name === job.name) && ` (${job.originalName})`} · {job.rowCount}개{checked > 0 && ` · ${job.items.length}칸 중 ${checked}칸 체크함`}{newlyChecked > 0 && ` · 새로 체크 ${newlyChecked}개`}</summary>
        {job.items.map(({ keys, text }) => {
          const values = keys.map(visibleValue);
          const saved = values[0];
          const mixed = values.some(value => value !== saved);
          const yes = values.filter(value => value === "yes").length;
          const no = values.filter(value => value === "no").length;
          const unknown = keys.length - yes - no;
          return <label className={f.job} key={text}>
            <input type="checkbox" checked={!mixed && saved === mode} aria-checked={mixed ? "mixed" : saved === mode}
              ref={input => { if (input) input.indeterminate = mixed; }}
              disabled={disabled} onChange={event => toggle(keys, mixed || event.target.checked)} />
            <span>{text}{keys.length > 1 && ` · ${keys.length}개 항목`}{mixed
              ? <small>일부 선택 · 있음 {yes}개, 없음 {no}개{unknown > 0 && `, 현장 확인 ${unknown}개`}</small>
              : <small>{saved === "unknown" ? "현장 확인" : PRESENCE_TEXT[saved]}</small>}</span>
          </label>;
        })}
      </details>;
    })}
    <button type="button" className={f.primary} disabled={disabled} onClick={() => onConfirm(pending)}>다음 질문</button>
  </div>;
}

type DraftRow = { job: string; hazard: string; controlMeasure: string; needsCheck: boolean };
type FlowProps = {
  canAnalyzePhotos?: boolean;
  readAccessToken?: () => Promise<string | null>;
  onPhotoView?: (count: number) => void;
  onPhotoAdd?: (cycleId: string) => void;
  industries?: IndustryOption[]; busy: boolean; onExit?: () => void } & (
  | { guest: true; siteName?: never; resume?: never; scope?: never; api?: never; onCreated?: never }
  | { guest?: false; siteName?: string; resume?: FirstTimeAnswers; scope: Scope; api: Api; onCreated: (cycleId: string, summary: string, next: "fix" | "results" | "finish") => Promise<void> }
);

// 자리가 차면 서버가 503 을 준다. 화면에 알리기 전에 잠깐씩 기다려 다시 보낸다.
const GUEST_BUSY_WAITS_MS = [1000, 2000, 3000];

export async function guestApi<T>(method: string, action: string, body?: unknown, requestId?: string, attempt = 0): Promise<T> {
  const res = await fetch(`/api/risk-v0/first-time-guest/${action}`, {
    method, credentials: "omit", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const result = await res.json().catch(() => ({}));
  if (res.status === 503 && result?.code === "GUEST_CONCURRENCY_LIMIT" && attempt < GUEST_BUSY_WAITS_MS.length) {
    await new Promise(resolve => setTimeout(resolve, GUEST_BUSY_WAITS_MS[attempt] + Math.random() * 500));
    return guestApi(method, action, body, requestId, attempt + 1);
  }
  if (!result || typeof result !== "object" || !Object.keys(result).length || !res.ok) {
    // message 는 우리 문구, error 는 프레임워크·도우미 원문(영문)일 수 있어 화면에 내지 않는다
    throw new Error(result?.message || "잠시 뒤에 다시 시도해 주세요");
  }
  return result;
}

export function RiskFirstTimeFlow({ guest, scope, siteName, api = guestApi, busy, onCreated, industries, onExit, resume, canAnalyzePhotos, readAccessToken, onPhotoView, onPhotoAdd }: FlowProps) {
  const [photoMarks, setPhotoMarks] = useState<Record<string, ProposalMark>>({});
  const photo = useRiskPhotoAnalysis(onPhotoView, () => setPhotoMarks({}));
  const photoEnabled = !guest && canAnalyzePhotos && readAccessToken;
  const keptPhotos = photoEnabled ? photo.analysis.candidates.filter(candidate => photoMarks[photoKey(candidate)] !== "removed") : [];
  const saveSiteName = guest ? undefined : siteName?.trim();
  const [step, setStep] = useState<Step>(resume ? "proposal" : guest || industries ? "business" : "biz");
  const [draftRows, setDraftRows] = useState<DraftRow[] | null>(null);
  const [carryFailed, setCarryFailed] = useState(false);
  const backFromBusiness = () => guest || industries || (resume && onExit) ? onExit?.() : setStep("biz");
  const [bizNo, setBizNo] = useState("");
  const [found, setFound] = useState<Workplace[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [business, setBusiness] = useState<string | null>(resume?.business ?? null);
  const [jobs, setJobs] = useState<string[]>(resume?.jobs ?? []);
  const [suggested, setSuggested] = useState<IndustryOption[]>([]);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const [jobOptions, setJobOptions] = useState<JobOption[] | null>(null);
  const [customJob, setCustomJob] = useState(resume?.customJob ?? "");
  const [candidates, setCandidates] = useState<{ concept: string; hazard: string }[]>([]);
  const [customConcept, setCustomConcept] = useState<string | null>(resume?.customConcept ?? null);
  const [showResumeNotice, setShowResumeNotice] = useState(false);
  const [resumeInputRejected, setResumeInputRejected] = useState(false);
  const industry = industries?.find(option => option.id === business);
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [answers, setAnswers] = useState<RowAnswers>(() => resume ? carryRows(resume) : {});
  const [chooseKind, setChooseKind] = useState(false);
  const [detailMode, setDetailMode] = useState<DetailPresence | null>(null);
  const [emptyDetailNotice, setEmptyDetailNotice] = useState<string | null>(null);
  const [questionPath, setQuestionPath] = useState([{ index: 0, review: false }]);
  const { index: qIndex, review } = questionPath[questionPath.length - 1];
  // 「있어요」를 누른 뒤 「어느 일에서요?」를 고르는 중인 묶음
  const [picking, setPicking] = useState<string[] | null>(null);
  const [done, setDone] = useState<{ cycleId: string; summary: string; photoNotice: string; rowCount: number; needsCheck: number; excluded: number; unreviewedCount?: number } | null>(null);
  // 이미 평가한 회차가 있으면 최초가 아니다 — 정기(기본)·수시를 고른다
  const [earlier, setEarlier] = useState(false);
  const [kind, setKind] = useState<"regular" | "ad_hoc">("regular");
  const [working, setWorking] = useState<"loading" | "creating" | null>(null);
  const disabled = busy || working !== null;
  const workingRef = useRef(false);
  type Created = { cycleId: string; cycleLabel: string; rowCount: number; needsCheck: number; excluded: number; unreviewedCount?: number };
  const submission = useRef<{ key: string; requestId: string; created?: Created; saved: Set<string> } | null>(null);

  async function guarded(fn: () => Promise<void>, onError: (message: string, error: unknown) => void = setNote, activity: "loading" | "creating" = "loading") {
    if (workingRef.current) return;
    workingRef.current = true;
    setWorking(activity);
    setNote(null);
    setLookupNote(null);
    try {
      await fn();
    } catch (error) {
      onError((error as Error)?.message || "처리하지 못했어요. 다시 해 주세요.", error);
    } finally {
      workingRef.current = false;
      setWorking(null);
    }
  }

  function lookupFailed(message: string) {
    setSuggested([]);
    setLookupNote(message);
  }

  const lookup = () =>
    guarded(async () => {
      setFound(null);
      const res = await api<{ ok: boolean; reason?: string; rows?: Workplace[] }>("POST", "workplace", { bizNo });
      if (!res.ok || !res.rows) {
        lookupFailed(LOOKUP_FAIL[res.reason ?? ""] ?? LOOKUP_FAIL.upstream);
        return;
      }
      setFound(res.rows);
    }, lookupFailed);

  const pickWorkplace = (w: Workplace) => {
    if (industries) {
      const matches = suggestIndustries(industries, { industry: w.industry, restaurant: Boolean(w.restaurant), industryCode: w.industryCode, ksicCode: w.ksicCode });
      setSuggested(matches);
      setLookupNote(matches.length ? null : "가까운 업종을 찾지 못했어요. 직접 골라 주세요.");
      setNote(null);
      setBizNo("");
      setFound(null);
    } else {
      setNote(w.restaurant ? null : "공단 업종이 음식점이 아니에요. 지금은 음식점 질문만 있어요 — 음식점이 맞으면 다음에서 골라 주세요.");
    }
    setStep("business");
  };

  function selectBusiness(id: string) {
    setShowResumeNotice(false);
    if (business !== id) {
      photo.reset();
      setRows(null);
      setAnswers({});
    }
    setBusiness(id);
  }

  async function loadJobOptions(id: string) {
    return FIRST_TIME_BUSINESSES.some(item => item.id === id)
      ? [...FIRST_TIME_JOBS]
      : (await api<{ jobs: JobOption[] }>("POST", guest ? "jobs" : "first-time-jobs", { ...scope, business: id })).jobs;
  }

  const pickIndustry = (option: { id: string }) => guarded(async () => {
    const options = await loadJobOptions(option.id);
    const initial = initialProposalJobs(options);
    setJobOptions(options);
    const exceedsGuestLimit = guest && initial.jobs.length > GUEST_MAX_JOBS;
    setJobs(exceedsGuestLimit ? initial.jobs.slice(0, GUEST_MAX_JOBS) : initial.jobs);
    if (exceedsGuestLimit) setNote(GUEST_JOB_LIMIT_MESSAGE);
    setCustomJob("");
    setCustomConcept(null);
    selectBusiness(option.id);
    if (!initial.skipJobStep) {
      setStep("jobs");
    } else {
      await preview({ business: option.id, jobs: initial.jobs });
    }
    if (industries) {
      setBizNo("");
      setFound(null);
    }
  });

  function updateSelection(ids: string[], name: string) {
    if (guest && ids.length + (name.trim() ? 1 : 0) > GUEST_MAX_JOBS) {
      setNote(GUEST_JOB_LIMIT_MESSAGE);
      return;
    }
    if (note === GUEST_JOB_LIMIT_MESSAGE) setNote(null);
    setJobs(ids);
    if (name !== customJob) {
      setCustomJob(name);
      setCustomConcept(null);
    }
  }

  const selection: Selection = { business, jobs, ...((industries || resume) && customJob.trim() ? {
    customJob: customJob.trim(), ...(jobs.length ? {} : { customOnly: true })
  } : {}) };

  async function preview(selected: Selection, resuming = false) {
    setShowResumeNotice(false);
    const res = await api<{ rows: PreviewRow[]; hasEarlierCycles?: boolean; customJobCandidates?: { concept: string; hazard: string }[] }>("POST", guest ? "preview" : "first-time-preview", { ...scope, answers: selected });
    setRows(res.rows);
    setEarlier(Boolean(res.hasEarlierCycles));
    setAnswers(previous => reconcileRows(res.rows, previous));
    setQuestionPath([{ index: 0, review: false }]);
    setChooseKind(false);
    setPicking(null);
    setDetailMode(null);
    const similar = res.customJobCandidates?.slice(0, 5) ?? [];
    setCandidates(similar);
    const requested = resume?.customConcept;
    const matched = similar.find(item => item.concept === requested);
    if (resuming) setCustomConcept(matched?.concept ?? null);
    else setCustomConcept(previous => similar.some(item => item.concept === previous) ? previous : null);
    const needsChoice = selected.customJob && (!resuming || (requested && !matched));
    setStep(needsChoice ? "similar" : "proposal");
    setShowResumeNotice(resuming);
  }

  const resumePreview = () => guarded(() => preview(selection, true), (message, error) => {
    setResumeInputRejected(error instanceof Error && "status" in error && error.status === 400
      && "code" in error && error.code === "BAD_INPUT");
    setNote(message);
    setStep("resumeError");
  });
  const pendingResume = useRef(resume ? resumePreview : null);
  useEffect(() => {
    const start = pendingResume.current;
    pendingResume.current = null;
    void start?.();
  }, []);

  const editJobs = () => {
    setShowResumeNotice(false);
    const openJobs = (options: readonly JobOption[]) => {
      if (step === "resumeError") {
        setJobs(previous => previous.filter(id => options.some(option => option.id === id)));
        setNote(null); // 이어 열기 실패 문구만 지운다 — 다른 흐름의 안내는 master 처럼 남긴다
      }
      setStep("jobs");
    };
    if (!industry || jobOptions) {
      return openJobs(jobOptions ?? FIRST_TIME_JOBS);
    }
    void guarded(async () => {
      const options = await loadJobOptions(industry.id);
      setJobOptions(options);
      openJobs(options);
    });
  };

  const loadPreview = () => guarded(() => preview(selection));

  const create = () =>
    guarded(async () => {
      if (!business) return;
      setEmptyDetailNotice(null);
      const submitted = toSubmittedPresence(answers, Boolean(questions[0]?.jobs));
      const finalAnswers = { ...selection, ...(customConcept ? { customConcept } : {}), presence: submitted };
      if (guest) {
        const draft = await api<{ rows: DraftRow[] }>("POST", "draft", { answers: finalAnswers });
        setDraftRows(draft.rows);
        return;
      }
      const body = {
        ...scope,
        answers: finalAnswers,
        ...(keptPhotos.some(canAcceptHazardPhotoCandidate) ? { hasPhotoCandidates: true } : {}),
        ...(earlier ? { assessmentType: kind } : {})
      };
      const key = JSON.stringify(body);
      if (submission.current?.key !== key) submission.current = { key, requestId: crypto.randomUUID(), saved: new Set() };
      const pending = submission.current;
      const res = pending.created ??= await api<Created>("POST", "first-time", body, pending.requestId);
      const remaining = keptPhotos.filter(candidate => !pending.saved.has(photoKey(candidate)));
      const { saved, failed } = await addPhotoCandidates(remaining, async (hazard, candidateKey) => {
        await api("POST", "assessments", { ...scope, cycleId: res.cycleId, fields: { hazard, identificationMethod: "사진 분석 후보" } });
        pending.saved.add(candidateKey);
        onPhotoAdd?.(res.cycleId);
        return true;
      });
      const skipped = remaining.length - saved - failed;
      const photoNotice = [
        failed ? `사진에서 찾은 위험 ${failed}개를 넣지 못했어요.` : "",
        skipped ? `근거가 확인되지 않은 위험 ${skipped}개는 제외했어요.` : ""
      ].filter(Boolean).join(" ");
      const rowCount = res.rowCount + pending.saved.size;
      // 넣은 위험이 하나라도 있으면 만든 초안을 연다. 여기서 멈추면 빠져나갈 길이 없고 회차가 하나 더 생긴다.
      if (!rowCount) {
        setNote(photoNotice + " 다시 시도해 주세요.");
        return;
      }
      submission.current = null;
      photo.reset();
      const check = res.needsCheck ? ` · 현장에서 확인할 위험 ${res.needsCheck}개` : "";
      setDone({ ...res, rowCount, photoNotice, summary: `「${res.cycleLabel}」 초안을 만들었어요 — 위험 ${rowCount}개${check}.${photoNotice ? " " + photoNotice : ""}` });
    }, setNote, "creating");

  /** 완성 체크리스트에서 고른 다음 할 일로 원장 화면을 연다 */
  const finish = (next: "fix" | "results" | "finish") =>
    guarded(async () => {
      if (done && onCreated) await onCreated(done.cycleId, done.summary, next);
    });

  const goBack = () => {
    setEmptyDetailNotice(null);
    if (chooseKind) setChooseKind(false);
    else if (detailMode) setDetailMode(null);
    else if (picking) setPicking(null);
    else if (questionPath.length > 1) setQuestionPath(path => path.slice(0, -1));
    else setStep("proposal");
  };

  const questions = useMemo(() => planQuestions(rows ?? []), [rows]);
  const group = questions[qIndex];
  const pendingItems = group?.items.filter(item => answerOf(answers, item.key).value === "unanswered");
  // A short question applies its answer to every displayed row. Ask only about outstanding rows
  // on the forward path. Opening a question from review explicitly edits the whole group.
  const current = !review && group && !group.jobs && pendingItems?.length
    ? { ...group, items: pendingItems } : group;
  const isAnswered = (q: Question) => q.items.every(item => answerOf(answers, item.key).value !== "unanswered");
  const answered = questions.filter(isAnswered).length;
  const nextUnanswered = (start: number) => {
    const index = questions.findIndex((q, i) => i >= start && !isAnswered(q));
    return index < 0 ? questions.length : index;
  };
  const goToQuestion = (index: number, review = false) => {
    setEmptyDetailNotice(null);
    setQuestionPath(path => [...path, { index, review }]);
  };
  const advance = () => goToQuestion(nextUnanswered(qIndex + 1));

  const onMark = (changed: PreviewRow[], mark: ProposalMark) => setAnswers(previous => {
    const next = { ...previous };
    for (const row of changed) {
      next[row.key] = mark === "suggested" ? unanswered : { value: mark === "present" ? "yes" : "no", source: "proposal" };
    }
    return next;
  });
  const offeredJobs = new Set(rows?.map(row => row.key.split(":", 1)[0]));
  const fieldJobs = jobs.filter(id => !offeredJobs.has(id)).length;
  const currentChoice = current && questionChoice(current, answers);
  const saveAnswer = (changed: PendingAnswers) => {
    setAnswers(previous => confirmRows(previous, changed));
    advance();
  };
  const saveShort = (value: GroupAnswer) => {
    if (current) saveAnswer(presenceFromGroupAnswers([current], { [current.group]: value }));
  };
  // 「모르겠어요」를 눌러도 그대로 남을 제안본 표시 수 — 누르기 전에 범위를 알린다(PR A2 3차 비평)
  const keptOnDefer = current ? current.items.length - Object.keys(deferRows(current.items, answers)).length : 0;
  const answer = (p: Presence) => {
    if (!current) return;
    setEmptyDetailNotice(null);
    if (p === "unknown") {
      const changed = deferRows(current.items, answers);
      const kept = current.items.length - Object.keys(changed).length;
      saveAnswer(changed);
      if (kept) setEmptyDetailNotice(`전에 표시한 ${kept}개는 그대로예요.`);
      return;
    }
    if (current.jobs) {
      setDetailMode(p);
      return;
    }
    if (p === "yes" && current.items.length > 1) {
      setPicking(current.items.filter(item => answerOf(answers, item.key).value !== "no").map(item => item.key));
      return;
    }
    saveShort({ presence: p });
  };
  const confirmPick = () => {
    if (!current || !picking) return;
    saveShort({ presence: "yes", keys: picking });
    setPicking(null);
  };

  const workplaceResults = found && <>
    <ul aria-label="조회한 사업장">
      {found.map((w) => (
        <li key={`${w.name}|${w.address}`}>
          <button type="button" onClick={() => pickWorkplace(w)} disabled={disabled}>
            {w.name} · {w.address} · 공단 기준 {w.headcount ?? "?"}명({BAND_TEXT[w.band]})
          </button>
        </li>
      ))}
    </ul>
    <p className={styles.muted}>공단 보험 기준 인원이라 근로기준법 상시근로자 수와 다를 수 있어요.</p>
  </>;

  return (
    <section className={styles.block} data-testid="risk-first-time">
      {(industries || resume) && working ? <p className={styles.muted} role="status">{working === "creating" ? "평가표를 만드는 중이에요…" : "잠시만 기다려 주세요…"}</p> : null}
      {/* 업종 고르기 단계에서는 조회 실패 문구를 「사업자번호로 찾기」 버튼 바로 밑에 둔다(모바일에서 맨 위 문구가 안 보였다, 261223) */}
      {(step === "business" ? note : (lookupNote || note)) && <p className={styles.notice} role="status">{step === "business" ? note : (lookupNote || note)}</p>}
      {step === "resumeError" && <div className={styles.bar}>
        <button type="button" onClick={resumePreview} disabled={disabled}>다시 불러오기</button>
        {resumeInputRejected && <button type="button" onClick={editJobs} disabled={disabled}>일 고치기</button>}
        {onExit && <button type="button" onClick={onExit} disabled={disabled}>처음 화면으로</button>}
      </div>}

      {step === "biz" ? (
        <div>
          <h3>사업자등록번호가 있으면 넣어 주세요</h3>
          <p className={styles.muted}>근로복지공단 공개 정보로 업종과 인원을 미리 채워요. 번호는 저장하지 않아요.</p>
          <div className={styles.bar}>
            <label className={styles.field}>
              <span>사업자등록번호</span>
              <input inputMode="numeric" value={bizNo} onChange={(e) => setBizNo(e.target.value)} placeholder="000-00-00000" disabled={disabled} />
            </label>
            <button type="button" onClick={lookup} disabled={disabled || bizNo.replace(/\D/g, "").length !== 10}>조회</button>
            <button type="button" onClick={() => setStep("business")} disabled={disabled}>건너뛰기</button>
          </div>
          {workplaceResults}
        </div>
      ) : null}

      {step === "business" && industries ? <IndustryPicker options={industries} suggested={suggested} disabled={disabled}
        query={bizNo} onQueryChange={value => { setBizNo(value); setFound(null); setLookupNote(null); }}
        onLookup={guest ? undefined : lookup} workplaceResults={workplaceResults}
        notice={lookupNote && <p className={styles.notice} role="status">{lookupNote}</p>}
        onPick={pickIndustry} onBack={onExit} /> : null}
      {step === "business" && !industries ? (
        <div>
          <h3>어떤 음식점인가요?</h3>
          <div className={styles.bar}>
            {FIRST_TIME_BUSINESSES.map((b) => (
              <button key={b.id} type="button" aria-pressed={business === b.id} onClick={() => selectBusiness(b.id)} disabled={disabled}>{b.label}</button>
            ))}
          </div>
          <p className={styles.muted}>음식점이 아니면 지금은 「쓰던 서식이 있어요」로 올려 점검받을 수 있어요.</p>
          <div className={styles.bar}>
            <button type="button" onClick={backFromBusiness} disabled={disabled}>이전</button>
            <button type="button" onClick={() => business && pickIndustry({ id: business })} disabled={disabled || !business}>다음</button>
          </div>
        </div>
      ) : null}

      {step === "jobs" && industry ? <JobPicker industry={industry} options={jobOptions ?? []} selected={jobs} onChange={ids => updateSelection(ids, customJob)}
        customJob={customJob} onCustom={name => updateSelection(jobs, name)} disabled={disabled}
        maxSelectable={guest ? GUEST_MAX_JOBS : undefined}
        onNext={loadPreview} onBack={() => setStep("business")} /> : null}
      {step === "jobs" && !industries ? (
        <div>
          <h3>가게에서 어떤 일을 하나요?</h3>
          <div className={styles.bar}>
            {FIRST_TIME_JOBS.map((j) => (
              <label key={j.id} className={styles.check}>
                <input
                  type="checkbox"
                  checked={jobs.includes(j.id)}
                  onChange={(e) => setJobs((all) => (e.target.checked ? [...all, j.id] : all.filter((x) => x !== j.id)))}
                  disabled={disabled}
                />
                <span>{j.label}</span>
              </label>
            ))}
          </div>
          <p className={styles.muted}>우리 사업장에서 안 하는 일은 빼 주세요.</p>
          <div className={styles.bar}>
            <button type="button" onClick={() => setStep("business")} disabled={disabled}>이전</button>
            <button type="button" onClick={loadPreview} disabled={disabled || !jobs.length}>다음</button>
          </div>
        </div>
      ) : null}

      {step === "similar" && <div className={f.flow}>
        <h3 className={f.question}>비슷한 위험이 있나요?</h3>
        <p className={f.sub}>「{customJob.trim()}」에 맞는 위험 하나를 골라 주세요. 고르지 않아도 현장에서 확인할 일로 남아요.</p>
        <div className={f.rows} role="group" aria-label="비슷한 위험">
          {candidates.map(item => <button type="button" className={f.row} key={item.concept} disabled={disabled}
            aria-pressed={customConcept === item.concept} onClick={() => setCustomConcept(customConcept === item.concept ? null : item.concept)}>
            {item.hazard}</button>)}
        </div>
        {!candidates.length && <p className={f.sub}>비슷한 위험을 찾지 못했어요. 그대로 다음으로 가세요.</p>}
        <button type="button" className={f.primary} disabled={disabled} onClick={() => setStep("proposal")}>다음</button>
        <button type="button" className={f.skip} disabled={disabled} onClick={editJobs}>이전</button>
      </div>}

      {step === "proposal" && rows && !chooseKind && !done && !draftRows && (
        <>
          {showResumeNotice && <div className={styles.bar}>
            <p className={styles.notice} role="status">비회원으로 고른 내용을 이어서 열었어요.</p>
            {onExit && <button type="button" onClick={onExit} disabled={disabled}>처음 화면으로</button>}
          </div>}
          <RiskFirstTimeProposal rows={rows} answers={answers} onMark={onMark} fieldJobs={fieldJobs} customJobs={selection.customJob ? 1 : 0} disabled={disabled} guest={guest} siteName={saveSiteName}
            canAnalyzePhotos={canAnalyzePhotos} readAccessToken={readAccessToken} photo={photo} photoMarks={photoMarks}
            keptPhotos={keptPhotos} onPhotoMark={setPhotoMarks}
            onEditJobs={editJobs} onQuestions={() => { setQuestionPath([{ index: nextUnanswered(0), review: false }]); setStep("presence"); }}
            onCreate={() => earlier ? setChooseKind(true) : void create()} />
        </>
      )}

      {(step === "presence" || (step === "proposal" && chooseKind)) && rows && !done && !draftRows ? (
        <div className={f.flow}>
          <div className={f.top}>
            <button type="button" className={f.back} aria-label="이전" onClick={goBack} disabled={disabled}>‹</button>
            {step === "presence" && <><div className={f.meter} role="progressbar" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={answered} aria-label="답한 질문">
              <span style={{ width: `${questions.length ? Math.round((answered / questions.length) * 100) : 100}%` }} />
            </div>
            <span className={f.count} data-testid="first-time-progress">
              {current ? `${qIndex + 1} / ${questions.length}` : `${answered} / ${questions.length}`}
            </span></>}
          </div>

          {emptyDetailNotice && !chooseKind && <p className={styles.notice} role="status">{emptyDetailNotice}</p>}
          {current && !picking && !detailMode && !chooseKind ? (
            <div>
              <p className={f.question}>{current.text}</p>
              {current.jobs ? <p className={f.sub}>선택한 일 {current.jobs.length}개에서 살펴볼 위험이 {current.items.length}개 있어요.</p> :
              <p className={f.sub}>{current.items.map((i) => i.job).join(" · ")}에서 나올 수 있어요. {industries ? "우리 현장에도 있나요?" : "우리 가게에도 있나요?"}</p>}
              <div className={f.rows} role="group" aria-label={current.text}>
                {(Object.keys(PRESENCE_TEXT) as Presence[]).map((p) => (
                  <button key={p} type="button" className={f.row} aria-pressed={currentChoice === p} onClick={() => answer(p)} disabled={disabled}>
                    <span>
                      {PRESENCE_TEXT[p]}
                      {p === "unknown" ? <small>평가표에 넣고 {industries ? "현장" : "가게"}에서 확인할 곳으로 알려 드려요{keptOnDefer ? `. 전에 표시한 ${keptOnDefer}개는 그대로 둬요` : ""}</small> : null}
                    </span>
                  </button>
                ))}
              </div>
              {industries && saveSiteName && <p className={f.sub}>{saveSiteName}에 저장해요</p>}
              <p className={f.sub}>아직 답하지 않은 위험은 평가표에 남겨요.</p>
              {industries ? <button type="button" className={f.skip} disabled={disabled} onClick={() => {
                setEmptyDetailNotice(null);
                if (earlier) setChooseKind(true);
                else void create();
              }}>{guest ? "남은 질문 건너뛰고 초안 보기" : "남은 질문 건너뛰고 바로 만들기"}</button> :
              <button type="button" className={f.skip} onClick={() => goToQuestion(questions.length)} disabled={disabled}>
                남은 질문 {questions.length - qIndex}개 건너뛰기
              </button>}
            </div>
          ) : null}

          {current?.jobs && detailMode && <HarmDetails key={current.group} jobs={current.jobs} mode={detailMode}
            items={current.items} answers={answers} disabled={disabled} onConfirm={pending => {
              saveAnswer(pending);
              if (current.items.every(({ key }) => (pending[key] ?? answerOf(answers, key).value) === "unknown"))
                setEmptyDetailNotice(`고른 것이 없어 현장 확인으로 둘게요: ‘${current.text}’`);
              setDetailMode(null);
            }} />}

          {current && picking ? (
            <div>
              <p className={f.question}>어느 일에서요?</p>
              <p className={f.sub}>{current.text} — 고르지 않은 일은 「없음」으로 넣어요. 하나도 안 고르면 모두에 넣어요.</p>
              <div className={f.rows} role="group" aria-label="이 위험이 있는 일">
                {current.items.map((i) => (
                  <button
                    key={i.key}
                    type="button"
                    className={f.row}
                    aria-pressed={picking.includes(i.key)}
                    onClick={() => setPicking((all) => (all ? (all.includes(i.key) ? all.filter((k) => k !== i.key) : [...all, i.key]) : all))}
                    disabled={disabled}
                  >
                    {i.job}
                  </button>
                ))}
              </div>
              <button type="button" className={f.primary} onClick={confirmPick} disabled={disabled}>다음 질문</button>
            </div>
          ) : null}

          {!current || chooseKind ? (
            <div>
              {chooseKind ? <p className={f.question}>이번에는 어떤 평가인가요?</p> : <>
              <p className={f.question}>{industries && !questions.length ? "현장에서 확인할 일로 남겨요" : "답을 한눈에 볼까요?"}</p>
              <p className={f.sub}>{industries ? (questions.length ? "답을 눌러 고칠 수 있어요. 답하지 않은 위험은 현장에서 확인해 주세요." : "준비된 질문이 없어도 평가표를 만들고 나중에 고칠 수 있어요.") : "줄을 누르면 그 질문으로 가서 고칠 수 있어요. 답하지 않은 위험은 「모르겠어요」로 넣고, 가게에서 확인할 곳으로 알려 드려요."}</p>
              {questions[0]?.jobs && <p className={f.sub}>답을 보류해 현장에서 확인할 위험 {rows.filter(({ key }) => ["unknown", "unanswered"].includes(answerOf(answers, key).value)).length}개</p>}
              <div className={f.rows} data-testid="first-time-review">
                {questions.map((q, i) => {
                  const choice = questionChoice(q, answers);
                  const yes = q.items.filter(item => answerOf(answers, item.key).value === "yes");
                  const no = q.items.filter(item => answerOf(answers, item.key).value === "no");
                  const label = !q.jobs && choice ? PRESENCE_TEXT[choice]
                    : !q.jobs && !yes.length && !no.length ? "답 안 함"
                    : `있어요 ${yes.length}개 · 없어요 ${no.length}개 · 현장 확인 ${q.items.length - yes.length - no.length}개`;
                  return (
                    <button key={q.group} type="button" className={f.row} aria-pressed={false} onClick={() => goToQuestion(i, true)} disabled={disabled}>
                      <span>
                        {q.text}
                        <small>{label}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
              </>}
              {earlier ? (
                <div>
                  <p className={f.sub}>이 사업장은 전에 위험성평가를 한 적이 있어요. 이번 평가의 종류를 골라 주세요.</p>
                  <div className={styles.bar}>
                    <button type="button" aria-pressed={kind === "regular"} onClick={() => { setEmptyDetailNotice(null); setKind("regular"); }} disabled={disabled}>정기 평가</button>
                    <button type="button" aria-pressed={kind === "ad_hoc"} onClick={() => { setEmptyDetailNotice(null); setKind("ad_hoc"); }} disabled={disabled}>수시 평가(작업·설비가 바뀌었을 때)</button>
                  </div>
                </div>
              ) : null}
              {saveSiteName && <p className={f.sub}>{saveSiteName}에 저장해요</p>}
              <button type="button" className={f.primary} onClick={() => create()} disabled={disabled || (!industries && rows.length === 0)} data-testid="first-time-create">{guest ? "평가표 초안 보기" : "평가표 만들기"}</button>
            </div>
          ) : null}
        </div>
      ) : null}

      {draftRows && (
        <div className={f.flow} data-guest-draft>
          <h3 className={f.question}>평가표 초안</h3>
          <p className={f.sub}>저장하고 엑셀로 받으려면 로그인하세요. 이 창에서 로그인하면 고른 내용이 이어져요.</p>
          <button type="button" className={f.primary} onClick={() => {
            if (!business) return;
            try {
              saveCarry(sessionStorage, { ...selection, business, rowAnswers: answers, customConcept: customConcept ?? undefined }, Date.now());
            } catch (error) {
              console.warn("Could not save first-time carry before login", error);
              setCarryFailed(true);
              return;
            }
            location.assign("/login?next=/tools/risk-ledger");
          }}>로그인하고 이어서 저장</button>
          {carryFailed && <p role="alert" className={styles.notice}>답을 잠시 저장하지 못했어요. 다시 눌러 주세요.</p>}
          <table className={f.draftTable} aria-label="평가표 초안">
            <thead><tr><th>일</th><th>위험</th><th>대책</th><th>현장 확인</th></tr></thead>
            <tbody>{draftRows.map((row, index) => <tr key={index}>
              <td>{row.job}</td><td>{row.hazard}</td><td>{row.controlMeasure || "—"}</td><td>{row.needsCheck ? "필요" : "—"}</td>
            </tr>)}</tbody>
          </table>
          {!draftRows.length && <p>선택한 답에 따라 초안에 담을 위험이 없어요.</p>}
          <button type="button" className={f.skip} onClick={() => { setCarryFailed(false); setDraftRows(null); }}>답 다시 보기</button>
        </div>
      )}
      {done ? (
        <div className={f.flow} data-industries={industries ? true : undefined} data-testid="first-time-done">
          <p className={f.doneTitle}>평가표 초안이 생겼어요</p>
          {done.photoNotice && <p role="status" className={styles.notice}>{done.photoNotice}</p>}
          {saveSiteName && <p className={f.sub}>{saveSiteName}에 저장했어요</p>}
          <p className={f.sub}>
            위험 {done.rowCount}개{!industries && done.needsCheck ? ` · 가게에서 확인할 것 ${done.needsCheck}개` : ""}{done.excluded ? ` · 없다고 답한 것 ${done.excluded}개` : ""}
          </p>
          {(industries || questions[0]?.jobs) && <div className={f.checkSummary}>
            <strong>현장 확인 필요 {done.needsCheck}행</strong>
            {(done.unreviewedCount ?? 0) > done.rowCount / 2 && <p>이 업종은 현장에 맞는지 살펴볼 위험이 많아요. 일하는 곳에서 하나씩 확인해 주세요.</p>}
          </div>}
          <div className={f.checklist}>
            <h3>평가 마무리하기</h3>
            <p className={f.count}>4개 중 1개 끝남</p>
            <div className={f.progress}><span style={{ width: "25%" }} /></div>
            <div className={f.item} data-state="done"><span className={f.dot} /><span>초안 만들기</span></div>
            <div className={f.item} data-state="next">
              <span className={f.dot} />
              <button type="button" className={f.go} onClick={() => finish("fix")} disabled={disabled}>
                {industries ? "평가표 고치기" : "위험 정도·담당·기한 정하기"}<small>위험마다 가능성·중대성을 고르고 누가 언제까지 할지 적어요</small>
              </button>
            </div>
            <div className={f.item}>
              <span className={f.dot} />
              <button type="button" className={f.go} onClick={() => finish("results")} disabled={disabled}>
                {industries ? "현장" : "가게"}에서 확인할 것 {done.needsCheck}개 보기<small>「모르겠어요」로 둔 위험과 현장에서 적어야 할 줄</small>
              </button>
            </div>
            <div className={f.item}>
              <span className={f.dot} />
              <button type="button" className={f.go} onClick={() => finish("finish")} disabled={disabled}>
                직원과 함께 보고 엑셀로 받기<small>근로자 참여·공유를 남기고 보관용으로 내려받아요</small>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
