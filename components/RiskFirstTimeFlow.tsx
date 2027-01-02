"use client";
// 「처음 만들어요」 — 쓰던 서식이 없는 사업장이 정해진 질문에 답해 평가표 초안을 만든다(음식점부터).
// 위험마다 한 화면에 한 번 묻고, 여러 일에 걸친 위험은 「어느 일에서요?」로 고른다(261201 재홍님 결정).
// 답은 선택지 코드만 서버로 간다. 위험성과 대책은 사용자가 바꿀 수 있다.
import { firstTimeDefaults, preferredOwner } from "@/lib/risk-v0/first-time/defaults";
import { useEffect, useMemo, useRef, useState } from "react";
import { customNames, type CustomSelection } from "@/lib/risk-v0/first-time/custom-job";
import { carryRows, updateCarry, saveCarry, type FirstTimeAnswers } from "@/lib/risk-v0/first-time/carry";
import { ConnectionError, reach } from "@/lib/risk-v0/ledger-client";
import { answerOf, confirmRows, deferRows, toSubmittedPresence, unanswered, type PendingAnswers, type RowAnswers } from "@/lib/risk-v0/first-time/row-answers";
import { BUILDING, FIRST_TIME_BUSINESSES, FIRST_TIME_JOBS, GUEST_JOB_LIMIT_MESSAGE, GUEST_MAX_JOBS } from "@/lib/risk-v0/first-time/choices";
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
type Selection = CustomSelection & { business: string | null; typeId?: string; jobs: string[]; customOnly?: true };
type Step = "biz" | "business" | "type" | "jobs" | "proposal" | "presence" | "resumeError";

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

type DraftRow = { job: string; hazard: string; controlMeasure: string; needsCheck: boolean };
type FlowProps = {
  canAnalyzePhotos?: boolean;
  readAccessToken?: () => Promise<string | null>;
  onPhotoView?: (count: number) => void;
  onPhotoAdd?: (cycleId: string) => void;
  memberName?: string;
  autoSaveId?: string;
  industries?: IndustryOption[]; busy: boolean; onExit?: () => void;
  onStateChange?: (state: "working" | "saved" | "picking") => void } & (
  | { guest: true; siteName?: never; resume?: never; scope?: never; api?: never; onCreated?: never }
  | { guest?: false; siteName?: string; resume?: FirstTimeAnswers; scope: Scope; api: Api; onCreated: (cycleId: string, summary: string, next: "fix" | "results" | "finish") => Promise<void> }
);

// 자리가 차면 서버가 503 을 준다. 화면에 알리기 전에 잠깐씩 기다려 다시 보낸다.
const GUEST_BUSY_WAITS_MS = [1000, 2000, 3000];

export async function guestApi<T>(method: string, action: string, body?: unknown, requestId?: string, attempt = 0): Promise<T> {
  const res = await reach(`/api/risk-v0/first-time-guest/${action}`, {
    method, credentials: "omit", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const result = await res.json().catch(cause => { if (res.ok) throw new ConnectionError(cause); return {}; });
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

export function RiskFirstTimeFlow({ autoSaveId, memberName = "", guest, scope, siteName, api = guestApi, busy, onCreated, industries, onExit, onStateChange, resume, canAnalyzePhotos, readAccessToken, onPhotoView, onPhotoAdd }: FlowProps) {
  const [photoMarks, setPhotoMarks] = useState<Record<string, ProposalMark>>({});
  const photo = useRiskPhotoAnalysis(onPhotoView, () => setPhotoMarks({}));
  const photoEnabled = !guest && canAnalyzePhotos && readAccessToken;
  const keptPhotos = photoEnabled ? photo.analysis.candidates.filter(candidate => photoMarks[photoKey(candidate)] !== "removed") : [];
  const saveSiteName = guest ? undefined : siteName?.trim();
  const [step, setStep] = useState<Step>(resume ? "proposal" : guest || industries ? "business" : "biz");
  const [fieldCount, setFieldCount] = useState<number>();
  const [draftRows, setDraftRows] = useState<DraftRow[] | null>(null);
  const [carryFailed, setCarryFailed] = useState(false);
  const backFromBusiness = () => guest || industries || (resume && onExit) ? onExit?.() : setStep("biz");
  const [bizNo, setBizNo] = useState("");
  const [found, setFound] = useState<Workplace[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [business, setBusiness] = useState<string | null>(resume?.business ?? null);
  const [typeId, setTypeId] = useState(resume?.typeId);
  const [jobs, setJobs] = useState<string[]>(resume?.jobs ?? []);
  const [suggested, setSuggested] = useState<IndustryOption[]>([]);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const [jobOptions, setJobOptions] = useState<JobOption[] | null>(null);
  const [customJobs, setCustomJobs] = useState(() => customNames(resume ?? {}));
  const [showResumeNotice, setShowResumeNotice] = useState(false);
  const [resumeInputRejected, setResumeInputRejected] = useState(false);
  const industry = suggested.find(option => option.id === business) ?? industries?.find(option => option.id === business);
  const [omitted, setOmitted] = useState(new Map<string, Set<string>>());
  // 위험마다 마지막 표시. 같은 문장을 한 줄로 합치는 업종은 일을 바꾸면 줄 열쇠가 바뀌므로 문장으로, 나머지는 줄마다 따로 기억한다
  const lastAnswers = useRef(new Map(Object.entries(resume && "lastAnswers" in resume ? resume.lastAnswers ?? {} : {})));
  const [sharedHazards, setSharedHazards] = useState(false);
  const rememberAnswers = () => {
    for (const row of rows ?? []) lastAnswers.current.set(sharedHazards ? row.hazard : row.key, answerOf(answers, row.key));
    return Object.fromEntries(lastAnswers.current);
  };
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [answers, setAnswers] = useState<RowAnswers>(() => resume ? carryRows(resume) : {});
  const [chooseKind, setChooseKind] = useState(false);
  const [answerNotice, setAnswerNotice] = useState<string | null>(null);
  const [questionPath, setQuestionPath] = useState([{ index: 0, review: false }]);
  const { index: qIndex, review } = questionPath[questionPath.length - 1];
  // 「있어요」를 누른 뒤 「어느 일에서요?」를 고르는 중인 묶음
  const [picking, setPicking] = useState<string[] | null>(null);
  const [done, setDone] = useState<{ cycleId: string; summary: string } | null>(null);
  // 이미 평가한 회차가 있으면 최초가 아니다 — 정기(기본)·수시를 고른다
  const [earlier, setEarlier] = useState(false);
  const [kind, setKind] = useState<"regular" | "ad_hoc">("regular");
  const [working, setWorking] = useState<"loading" | "creating" | null>(null);
  const disabled = busy || working !== null;
  useEffect(() => {
    onStateChange?.(working || photo.analyzing ? "working" : done ? "saved" : "picking");
  }, [onStateChange, working, photo.analyzing, done]);
  const workingRef = useRef(false);
  type Created = { cycleId: string; cycleLabel: string; rowCount: number; needsCheck: number; excluded: number; unreviewedCount?: number };
  type Submission = { requestId: string; fingerprint?: string; defaults: ReturnType<typeof firstTimeDefaults>; created?: Created; saved: Set<string> };
  const submissions = useRef(new Map<string, Submission>());
  const autoStarted = useRef(false);
  const [retrySave, setRetrySave] = useState(false);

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

  function selectBusiness(id: string, type?: string) {
    setShowResumeNotice(false);
    if (business !== id || typeId !== type) {
      photo.reset();
      setRows(null);
      setOmitted(new Map());
      lastAnswers.current.clear();
      setAnswers({});
    }
    setTypeId(type);
    setBusiness(id);
  }

  async function loadJobOptions(id: string, type?: string): Promise<JobOption[]> {
    return FIRST_TIME_BUSINESSES.some(item => item.id === id)
      ? [...FIRST_TIME_JOBS]
      : (await api<{ jobs: JobOption[] }>("POST", guest ? "jobs" : "first-time-jobs", { ...scope, business: id, ...(type ? { typeId: type } : {}) })).jobs;
  }

  const pickIndustry = (option: Pick<IndustryOption, "id" | "types">, type = option.id === BUILDING.id ? BUILDING.typeId : undefined) => guarded(async () => {
    if (option.types?.length && !type) {
      // 같은 업종으로 돌아온 것이면 유형을 고를 때까지 표시한 답을 그대로 둔다
      if (business !== option.id) selectBusiness(option.id);
      setJobOptions(null);
      setStep("type");
      return;
    }
    const options = await loadJobOptions(option.id, type);
    const listed = options.flatMap(job => (job.codes ?? [job.id]).map(id => ({ id })));
    const initial = initialProposalJobs(listed);
    const ids = type ? options.filter(job => job.initial).flatMap(job => job.codes ?? [job.id]) : initial.jobs;
    const exceedsGuestLimit = guest && ids.length > GUEST_MAX_JOBS;
    setJobOptions(options);
    setJobs(exceedsGuestLimit ? [] : ids);
    setCustomJobs([]);
    selectBusiness(option.id, type);
    if (exceedsGuestLimit || (!type && !initial.skipJobStep) || !ids.length) {
      if (exceedsGuestLimit) setNote(GUEST_JOB_LIMIT_MESSAGE);
      setStep("jobs");
    } else {
      await preview({ business: option.id, jobs: ids, ...(type ? { typeId: type } : {}) });
    }
    if (industries) {
      setBizNo("");
      setFound(null);
    }
  });

  function updateSelection(ids: string[], names: string[]) {
    if (guest && ids.length + names.length > GUEST_MAX_JOBS) {
      setNote(GUEST_JOB_LIMIT_MESSAGE);
      return;
    }
    if (note === GUEST_JOB_LIMIT_MESSAGE) setNote(null);
    setJobs(ids);
    setCustomJobs(names);
  }

  function selectionFor(names: string[]): Selection {
    return { business, jobs, ...(typeId ? { typeId } : {}), ...(names.length ? {
      ...(names.length === 1 ? { customJob: names[0] } : { customJobs: names }),
      ...(jobs.length ? {} : { customOnly: true as const })
    } : {}) };
  }
  const selection = selectionFor(customJobs);
  useEffect(() => {
    // 일을 고치는 중에는 새 일과 옛 위험 표시가 어긋난다. 다음을 눌러 맞춘 뒤에 보관한다
    if (!resume || !business || done || step === "business" || step === "type" || step === "jobs") return;
    try { updateCarry({ answers: { ...selectionFor(customJobs), business, rowAnswers: answers, lastAnswers: rememberAnswers() } }); }
    catch (error) { console.warn("Could not update carry", error); setNote("고친 답을 이 창에 보관하지 못했어요."); }
  }, [resume, business, typeId, jobs, customJobs, answers, rows, sharedHazards, done, step]);

  const hasCycle = async (id: string) =>
    (await api<{ cycles: { id: string }[] }>("GET", "cycles")).cycles.some(cycle => cycle.id === id);

  async function preview(selected: Selection, resuming = false) {
    setShowResumeNotice(false);
    const requestId = resuming ? autoSaveId : undefined;
    const res = await api<{ rows: PreviewRow[]; sharedHazards?: boolean; fieldJobs?: number; hasEarlierCycles?: boolean; resumedCycleId?: string }>("POST", guest ? "preview" : "first-time-preview", { ...scope, answers: selected }, requestId);
    if (requestId && onCreated && (res.resumedCycleId === requestId || (res.hasEarlierCycles && await hasCycle(requestId))))
      return onCreated(requestId, "저장한 평가표를 열었어요.", "fix");
    const sameType = business === selected.business && typeId === selected.typeId;
    const selectedJobs = new Set(selected.jobs);
    const removed = new Map(sameType ? omitted : []);
    for (const id of selectedJobs) removed.delete(id);
    if (sameType && rows) {
      for (const row of rows) {
        const id = row.key.split(":")[0];
        if (selectedJobs.has(id)) continue;
        if (!removed.has(id)) removed.set(id, new Set<string>());
        removed.get(id)!.add(row.hazard);
      }
      rememberAnswers();
    }
    const shared = res.sharedHazards === true;
    const last = new Map(sameType ? lastAnswers.current : []);
    setOmitted(removed);
    setFieldCount(res.fieldJobs);
    setRows(res.rows);
    setSharedHazards(shared);
    setEarlier(Boolean(res.hasEarlierCycles));
    setAnswers(previous => Object.fromEntries(res.rows.map(row =>
      [row.key, last.get(shared ? row.hazard : row.key) ?? (rows ? unanswered : answerOf(previous, row.key))])));
    setQuestionPath([{ index: 0, review: false }]);
    setChooseKind(false);
    setPicking(null);
    if (!res.rows.length && res.fieldJobs === 0 && !customNames(selected).length && selected.business) {
      setJobOptions(await loadJobOptions(selected.business, selected.typeId));
      setStep("jobs");
      setNote("이 일에 준비된 위험이 없어요. 다른 일을 고르거나 일 이름을 직접 적어 주세요.");
      return;
    }
    setStep("proposal");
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
      setJobs(previous => previous.filter(id => options.some(option => [...(option.codes ?? [option.id]), ...(option.twins ?? [])].includes(id))));
      if (step === "resumeError") {
        setNote(null); // 이어 열기 실패 문구만 지운다 — 다른 흐름의 안내는 master 처럼 남긴다
      }
      setStep("jobs");
    };
    if (industry?.reviewed && !typeId && selection.customOnly) {
      setJobOptions([]);
      return openJobs([]);
    }
    if (!industry || jobOptions) {
      return openJobs(jobOptions ?? FIRST_TIME_JOBS);
    }
    void guarded(async () => {
      const options = await loadJobOptions(industry.id, typeId);
      setJobOptions(options);
      openJobs(options);
    });
  };

  const loadPreview = () => guarded(() => preview(selection));

  const create = (automatic = false, checkKind = false) =>
    guarded(async () => {
      if (!business) return;
      setAnswerNotice(null);
      // 모두 빼고 질문으로 돌아 들어온 길에서도 빈 평가표를 만들지 않는다
      if (rows && !fieldJobs && !customJobs.length && rows.every(row => answerOf(answers, row.key).value === "no")
        && !keptPhotos.some(canAcceptHazardPhotoCandidate)) {
        setNote("담을 위험이 없어요. 위험을 하나 이상 남기거나 다른 일을 골라 주세요.");
        return;
      }
      const submitted = toSubmittedPresence(answers);
      const finalAnswers = { ...selection, presence: submitted };
      if (guest) {
        const draft = await api<{ rows: DraftRow[] }>("POST", "draft", { answers: finalAnswers });
        setDraftRows(draft.rows);
        return;
      }
      const input = {
        ...scope, answers: finalAnswers,
        ...(keptPhotos.some(canAcceptHazardPhotoCandidate) ? { hasPhotoCandidates: true } : {}),
        ...(earlier && !checkKind ? { assessmentType: kind } : {})
      };
      // 같은 일을 뺐다 다시 골라 순서만 달라진 답은 같은 요청이다
      const key = JSON.stringify([{ ...input, answers: { ...finalAnswers, jobs: [...jobs].sort(),
        presence: Object.fromEntries(Object.entries(submitted).sort(([a], [b]) => a < b ? -1 : 1)) } }, keptPhotos.map(photoKey)]);
      let pending = submissions.current.get(key);
      if (!pending) {
        let requestId: string = crypto.randomUUID();
        let fingerprint: string | undefined;
        if (resume) {
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
          fingerprint = btoa(String.fromCharCode(...new Uint8Array(digest)));
          const packet = updateCarry();
          const attempts: Record<string, unknown> = { ...(packet?.attempts ?? {}) };
          const known = attempts[fingerprint] ?? (packet?.fingerprint === fingerprint ? packet.requestId : undefined);
          const same = typeof known === "string" ? known : undefined;
          if (checkKind && earlier && (!same || !await hasCycle(same))) {
            setChooseKind(true);
            return;
          }
          if (automatic && autoSaveId) requestId = autoSaveId;
          else if (same) requestId = same;
          // 답을 고쳐 다시 만들 때도 번호를 남겨야 응답이 끊긴 뒤 같은 평가표를 또 만들지 않는다
          updateCarry({ attempted: true, attempts: { ...attempts, [fingerprint]: requestId }, ...(packet?.fingerprint ? {} : { requestId, fingerprint }) });
        }
        pending = { requestId, fingerprint, defaults: firstTimeDefaults(preferredOwner(scope.siteId, memberName)), saved: new Set() };
        submissions.current.set(key, pending);
      }
      const body = { ...input, defaults: pending.defaults };
      const sending = pending;
      const res = pending.created ??= await api<Created>("POST", "first-time", body, pending.requestId).catch(async (error: unknown) => {
        // 복제한 창이 같은 번호로 다른 사업장에 먼저 만들었다. 이 사업장에 없는 번호면 새 번호로 만든다
        if (!(error instanceof Error && "code" in error && error.code === "DUPLICATE") || await hasCycle(sending.requestId)) throw error;
        const packet = resume ? updateCarry() : undefined;
        const requestId = crypto.randomUUID();
        if (packet) updateCarry({ attempts: Object.fromEntries([...Object.entries(Object(packet.attempts)).filter(([, id]) => id !== sending.requestId),
          ...(sending.fingerprint ? [[sending.fingerprint, requestId]] : [])]) });
        sending.requestId = requestId;
        return api<Created>("POST", "first-time", body, requestId);
      });
      const remaining = keptPhotos.filter(candidate => !pending.saved.has(photoKey(candidate)));
      const { saved, failed } = await addPhotoCandidates(remaining, async (hazard, candidateKey, controlMeasure) => {
        const { owner, due } = body.defaults;
        await api("POST", "assessments", { ...scope, cycleId: res.cycleId, defaultAssignment: Boolean(controlMeasure),
          fields: { hazard, identificationMethod: "사진 분석 후보", ...(controlMeasure ? { controlMeasure, owner, due } : {}) } });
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
      submissions.current.clear();
      photo.reset();
      const summary = [`평가표를 만들었어요 · 위험 ${rowCount}개`, photoNotice].filter(Boolean).join(" ");
      try {
        await onCreated(res.cycleId, summary, "fix");
      } catch (error) {
        setDone({ cycleId: res.cycleId, summary });
        throw error;
      }
    }, message => {
      setNote(message);
      if (showResumeNotice && submissions.current.size) {
        setChooseKind(false);
        setRetrySave(true);
      }
    }, "creating");

  useEffect(() => {
    if (!autoSaveId || autoStarted.current || !showResumeNotice || step !== "proposal" || !rows || disabled) return;
    autoStarted.current = true;
    if (earlier) setChooseKind(true);
    else void create(true);
  }, [autoSaveId, showResumeNotice, step, rows, disabled, earlier]);

  const goBack = () => {
    setAnswerNotice(null);
    if (chooseKind) setChooseKind(false);
    else if (picking) setPicking(null);
    else if (questionPath.length > 1) setQuestionPath(path => path.slice(0, -1));
    else setStep("proposal");
  };

  const questions = useMemo(() => planQuestions(rows ?? []), [rows]);
  const group = questions[qIndex];
  const pendingItems = group?.items.filter(item => answerOf(answers, item.key).value === "unanswered");
  // A short question applies its answer to every displayed row. Ask only about outstanding rows
  // on the forward path. Opening a question from review explicitly edits the whole group.
  const current = !review && group && pendingItems?.length
    ? { ...group, items: pendingItems } : group;
  const isAnswered = (q: Question) => q.items.every(item => answerOf(answers, item.key).value !== "unanswered");
  const answered = questions.filter(isAnswered).length;
  const nextUnanswered = (start: number) => {
    const index = questions.findIndex((q, i) => i >= start && !isAnswered(q));
    return index < 0 ? questions.length : index;
  };
  const goToQuestion = (index: number, review = false) => {
    setAnswerNotice(null);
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
  const omittedHazards = new Set([...omitted.values()].flatMap(hazards => [...hazards]));
  const retained = new Set(rows?.filter(row => omittedHazards.has(row.hazard) && answerOf(answers, row.key).value !== "no")
    .map(row => row.hazard)).size;
  const offeredJobs = new Set(rows?.map(row => row.key.split(":", 1)[0]));
  const fieldJobs = fieldCount ?? jobs.filter(id => !offeredJobs.has(id)).length;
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
    setAnswerNotice(null);
    if (p === "unknown") {
      const changed = deferRows(current.items, answers);
      const kept = current.items.length - Object.keys(changed).length;
      saveAnswer(changed);
      if (kept) setAnswerNotice(`전에 표시한 ${kept}개는 그대로예요.`);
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
            {onExit && <button type="button" onClick={onExit} disabled={disabled}>처음 화면으로</button>}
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

      {step === "type" && industry && <div className={f.flow} data-ask>
        <button type="button" className={f.back} aria-label="이전" disabled={disabled} onClick={() => setStep("business")}>‹</button>
        <h3 className={f.question}>어떤 곳인가요?</h3>
        {industry.reviewed && <p className={f.sub}>주로 하는 것 하나를 골라 주세요. 다른 일은 다음 화면에서 더할 수 있어요</p>}
        <small>{industry.label}</small>
        <div role="group" aria-label="사업 유형" className={f.rows}>
          {industry.types?.map(type => <button type="button" key={type.id} className={f.row} disabled={disabled}
            aria-pressed={false} aria-label={type.label} onClick={() => pickIndustry(industry, type.id)}>
            <span>{type.label}{type.examples && <small>{type.examples.join(" · ")}</small>}</span>
          </button>)}
          {industry.reviewed ? <button type="button" className={f.row} disabled={disabled} onClick={() => {
            selectBusiness(industry.id);
            setJobOptions([]);
            setJobs([]);
            setCustomJobs([]);
            setStep("jobs");
          }}>여기에 없어요</button> : <button type="button" className={f.row} aria-pressed={false} disabled={disabled} onClick={() => pickIndustry(industry, "all")}>여러 가지 해요</button>}
        </div>
      </div>}
      {step === "jobs" && industry ? <JobPicker industry={industry} options={jobOptions ?? []} selected={jobs} onChange={ids => updateSelection(ids, customJobs)}
        customJobs={customJobs} onCustom={names => updateSelection(jobs, names)} disabled={disabled}
        maxSelectable={guest ? GUEST_MAX_JOBS : undefined}
        onNext={names => { setCustomJobs(names); void guarded(() => preview(selectionFor(names))); }} onBack={() => setStep(industry.types?.length ? "type" : "business")} /> : null}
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

      {step === "proposal" && rows && !chooseKind && !done && !draftRows && (
        <>
          {showResumeNotice && <div className={styles.bar}>
            <p className={styles.notice} role="status">비회원으로 고른 내용을 이어서 열었어요.</p>
            {onExit && <button type="button" onClick={onExit} disabled={disabled}>처음 화면으로</button>}
          </div>}
          {business === BUILDING.id && <p className={f.sub}>{BUILDING.label}</p>}
          <RiskFirstTimeProposal retained={retained}
            typed={Boolean(typeId)} retrySave={showResumeNotice && retrySave} rows={rows} answers={answers} onMark={onMark} fieldJobs={fieldJobs} customJobs={customJobs.length} disabled={disabled} guest={guest} siteName={saveSiteName}
            canAnalyzePhotos={canAnalyzePhotos} readAccessToken={readAccessToken} photo={photo} photoMarks={photoMarks}
            keptPhotos={keptPhotos} onPhotoMark={setPhotoMarks}
            onEditJobs={editJobs} onQuestions={() => { setQuestionPath([{ index: nextUnanswered(0), review: false }]); setStep("presence"); }}
            onCreate={() => earlier && !resume ? setChooseKind(true) : void create(false, true)} />
        </>
      )}

      {(step === "presence" || (step === "proposal" && chooseKind)) && rows && !done && !draftRows ? (
        <div className={f.flow} data-ask>
          <div className={f.top}>
            <button type="button" className={f.back} aria-label="이전" onClick={goBack} disabled={disabled}>‹</button>
            {step === "presence" && <><div className={f.meter} role="progressbar" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={answered} aria-label="답한 질문">
              <span style={{ width: `${questions.length ? Math.round((answered / questions.length) * 100) : 100}%` }} />
            </div>
            <span className={f.count} data-testid="first-time-progress">
              {current ? `${qIndex + 1} / ${questions.length}` : `${answered} / ${questions.length}`}
            </span></>}
          </div>

          {answerNotice && !chooseKind && <p className={styles.notice} role="status">{answerNotice}</p>}
          {current && !picking && !chooseKind ? (
            <div>
              <p className={f.question}>{current.text}</p>
              <p className={f.sub}>{current.items.map(i => i.job).join(" · ")}에서 나올 수 있어요.</p>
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
                setAnswerNotice(null);
                if (earlier) setChooseKind(true);
                else void create();
              }}>{guest ? "남은 질문 건너뛰고 초안 보기" : "남은 질문 건너뛰고 바로 만들기"}</button> :
              <button type="button" className={f.skip} onClick={() => goToQuestion(questions.length)} disabled={disabled}>
                남은 질문 {questions.length - qIndex}개 건너뛰기
              </button>}
            </div>
          ) : null}

          {current && picking ? (
            <div>
              <p className={f.question}>어느 일에서요?</p>
              <p className={f.sub}>{current.text} — 고르지 않은 일은 「없음」으로 넣어요. 하나도 안 고르면 모두에 넣어요.</p>
              <div className={f.rows} data-many role="group" aria-label="이 위험이 있는 일">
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
              <div className={f.rows} data-testid="first-time-review">
                {questions.map((q, i) => {
                  const choice = questionChoice(q, answers);
                  const yes = q.items.filter(item => answerOf(answers, item.key).value === "yes");
                  const no = q.items.filter(item => answerOf(answers, item.key).value === "no");
                  const label = choice ? PRESENCE_TEXT[choice]
                    : !yes.length && !no.length ? "답 안 함"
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
                    <button type="button" aria-pressed={kind === "regular"} onClick={() => { setAnswerNotice(null); setKind("regular"); }} disabled={disabled}>정기 평가</button>
                    <button type="button" aria-pressed={kind === "ad_hoc"} onClick={() => { setAnswerNotice(null); setKind("ad_hoc"); }} disabled={disabled}>수시 평가(작업·설비가 바뀌었을 때)</button>
                  </div>
                </div>
              ) : null}
              {saveSiteName && <p className={f.sub}>{saveSiteName}에 저장해요</p>}
              <div className={styles.onePath}><div className={styles.stickyActions}>
                <button type="button" className={f.primary} onClick={() => create()} disabled={disabled || (!industries && rows.length === 0)} data-testid="first-time-create">{guest ? "평가표 초안 보기" : "평가표 만들기"}</button>
              </div></div>
            </div>
          ) : null}
        </div>
      ) : null}

      {draftRows && (
        <div className={f.flow} data-guest-draft>
          <h3 className={f.question}>평가표 초안</h3>
          <p className={f.sub}>저장하고 엑셀로 받으려면 로그인하세요. 이 창에서 로그인하면 고른 내용이 이어져요.</p>
          <p className={f.sub}>고른 내용은 이 창에 10분 동안 보관돼요.</p>
          <button type="button" className={f.primary} onClick={() => {
            if (!business) return;
            try {
              saveCarry(sessionStorage, { ...selection, business, rowAnswers: answers, lastAnswers: rememberAnswers() }, Date.now());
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
      {done && onCreated && <button type="button" className={f.primary} disabled={disabled}
        onClick={() => void guarded(() => onCreated(done.cycleId, done.summary, "fix"))}>평가표 열기</button>}
    </section>
  );
}
