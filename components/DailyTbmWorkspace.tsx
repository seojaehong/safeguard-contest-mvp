"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createSafeClawBrowserSupabaseClient } from "@/lib/supabase-browser-client";
import {
  createEmptyInputHazardPhotoAnalysis, MAX_INPUT_HAZARD_PHOTO_FILES, photoSizeMessage, runInputHazardPhotoAnalysis
} from "@/lib/operation-improvements";
import { photoPrivacyNotice, prepareHazardPhotos, type PreparedPhoto } from "@/lib/photo-client-resize";
import { PhotoThumbnails } from "./RiskPhotoHazardPanel";
import { createLatestOnlyRequestGate } from "@/lib/request-version-guard";
import {
  buildTodayHazards, buildTbmDocuments, loadWorkspaceCycles, loadWorkspaceRows,
  type LedgerAssessment, type TodayHazard, type WorkspaceCycle
} from "@/lib/workspace-tbm";
import flow from "./RiskFirstTimeFlow.module.css";
import styles from "./DailyTbmWorkspace.module.css";

const steps = ["오늘 작업", "위험요인 확인", "TBM"];

export function DailyTbmWorkspace({ initialQuestion }: { initialQuestion: string }) {
  const [session, setSession] = useState<{ id: string; token: string } | null>(null);
  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    const client = createSafeClawBrowserSupabaseClient(url, key);
    const { data } = client.auth.onAuthStateChange((_event, next) => {
      setSession(next && !next.user.is_anonymous ? { id: next.user.id, token: next.access_token } : null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return <DailyFlow key={session?.id ?? "guest"} initialQuestion={initialQuestion} token={session?.token ?? null} />;
}

function DailyFlow({ initialQuestion, token }: { initialQuestion: string; token: string | null }) {
  const [step, setStep] = useState(0);
  const [work, setWork] = useState(initialQuestion);
  const [cycles, setCycles] = useState<WorkspaceCycle[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [cycleId, setCycleId] = useState("");
  const [rows, setRows] = useState<LedgerAssessment[]>([]);
  const [rowStatus, setRowStatus] = useState("");
  const [cycleError, setCycleError] = useState("");
  const [retry, setRetry] = useState(0);
  const [selection, setSelection] = useState<string[]>([]);
  const [manual, setManual] = useState<TodayHazard[]>([]);
  const [manualHazard, setManualHazard] = useState("");
  const [manualControl, setManualControl] = useState("");
  const [analysis, setAnalysis] = useState(() => createEmptyInputHazardPhotoAnalysis());
  const [photoNames, setPhotoNames] = useState<string[]>([]);
  const [preparedPhotos, setPreparedPhotos] = useState<PreparedPhoto[]>([]);
  const [photoNotice, setPhotoNotice] = useState("");
  const [gate] = useState(createLatestOnlyRequestGate);
  const [documents, setDocuments] = useState<ReturnType<typeof buildTbmDocuments>>([]);
  const generatedFrom = useRef("");
  const [shareStatus, setShareStatus] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const candidates = [...buildTodayHazards(rows, analysis.candidates), ...manual];
  const selectedCount = candidates.filter(h => h.selectable && selection.includes(h.id)).length;

  useEffect(() => () => gate.abortCurrent(), [gate]);
  useEffect(() => {
    if (step > 0) heading.current?.focus();
  }, [step]);
  useEffect(() => {
    const controller = new AbortController();
    setCycleError("");
    loadWorkspaceCycles(token, undefined, controller.signal).then(items => {
      if (!controller.signal.aborted) setCycles(items);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      console.warn("Could not read risk cycles", error);
      setCycleError("저장한 위험성평가 회차를 확인하지 못했습니다.");
    });
    return () => controller.abort();
  }, [token, retry]);

  const cycle = cycles.find(item => item.id === cycleId);
  useEffect(() => {
    if (!token || !cycle) return;
    const controller = new AbortController();
    setRowStatus("위험요인을 불러오고 있어요.");
    loadWorkspaceRows(token, cycle, controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setRows(items);
      setRowStatus(items.some(item => item.fields.hazard?.trim()) ? "" : "이 회차에 적힌 위험요인이 없습니다.");
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      console.warn("Could not read risk assessments", error);
      setRowStatus("위험요인을 불러오지 못했습니다. 회차를 다시 골라 주세요.");
    });
    return () => controller.abort();
  }, [cycle, token]);

  async function choosePhotos(files: File[]) {
    const preparation = gate.begin();
    setSelection(current => current.filter(id => !id.startsWith("photo:")));
    setAnalysis(createEmptyInputHazardPhotoAnalysis());
    setPhotoNames([]);
    setPreparedPhotos([]);
    if (!files.length || files.length > MAX_INPUT_HAZARD_PHOTO_FILES) {
      setPhotoNotice(files.length ? `사진은 최대 ${MAX_INPUT_HAZARD_PHOTO_FILES}장까지 고를 수 있어요.` : "");
      return;
    }
    setPhotoNames(files.map(file => file.name));
    setPhotoNotice("사진을 준비하고 있어요.");
    try {
      const photos = await prepareHazardPhotos(files, preparation.signal);
      if (preparation.signal.aborted) return;
      setPhotoNotice("");
      if (!photos) {
        setPhotoNames([]);
        return;
      }
      setPreparedPhotos(photos);
      await runInputHazardPhotoAnalysis({
        question: work, photos, requestGate: gate, readAccessToken: async () => token,
        clearCandidateDecisions: () => setSelection(current => current.filter(id => !id.startsWith("photo:"))),
        setAnalysis, setMessage: () => {}, mapCandidate: item => item
      });
    } catch (error) {
      if (preparation.signal.aborted) return;
      console.warn("Could not prepare photos", error);
      setPhotoNotice("사진을 준비하지 못했습니다. 다시 골라 주세요.");
    }
  }
  const photoStatus = photoNotice || (analysis.status === "analyzing" ? "사진에서 위험요인을 찾고 있어요."
    : analysis.status === "idle" ? ""
    : !token ? "로그인하면 사진에서 위험요인을 찾을 수 있어요."
    : analysis.message === photoSizeMessage ? photoSizeMessage
    : analysis.status === "failed" || analysis.status === "unconfigured" ? "사진을 읽지 못했습니다. 다시 골라 주세요."
    : analysis.status === "partial" ? "일부 사진을 읽지 못했습니다. 찾은 후보를 확인해 주세요."
    : analysis.candidates.length ? `사진에서 찾은 위험요인 ${analysis.candidates.length}개` : "사진에서 찾은 위험요인이 없습니다.");

  function generate() {
    const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
    const next = buildTbmDocuments(work, candidates, selection, date);
    const basis = JSON.stringify(next);
    if (basis !== generatedFrom.current) {
      setDocuments(next);
      generatedFrom.current = basis;
    }
    setShareStatus("");
    setStep(2);
  }
  async function share() {
    const text = documents.map(doc => `${doc.title}\n${doc.body}`).join("\n\n");
    try {
      if (navigator.share) {
        await navigator.share({ title: "오늘 작업 전 점검", text });
        setShareStatus("공유 창을 닫았습니다.");
      } else {
        await navigator.clipboard.writeText(text);
        setShareStatus("브리핑과 기록을 복사했습니다. 전달할 곳에 붙여 넣으세요.");
      }
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      setShareStatus("공유 창을 열지 못했습니다. 문서 내용을 선택해 복사해 주세요.");
    }
  }

  return <main className={styles.page}>
    <header className={styles.header}><Link href="/">SafeClaw</Link><Link href="/documents">문서함</Link></header>
    <section className={`${styles.card} ${flow.flow}`}>
      <p className={flow.sub}>오늘 작업 전 점검(TBM)</p>
      <nav aria-label="작업 전 점검 단계" className={styles.steps}>
        {steps.map((label, index) => <button key={label} type="button" aria-current={step === index ? "step" : undefined}
          disabled={index >= step} onClick={() => setStep(index)}>{label}</button>)}
      </nav>
      <div className={flow.top}>
        <div className={flow.meter} role="progressbar" aria-label="점검 진행" aria-valuenow={step + 1} aria-valuemin={0} aria-valuemax={3}>
          <span style={{ width: `${(step + 1) / steps.length * 100}%` }} /></div>
        <span className={flow.count}>{step + 1} / 3</span>
      </div>
      <h1 ref={heading} tabIndex={-1} className={flow.question}>{["오늘 어떤 작업을 하나요?", "오늘 위험요인", "오늘의 TBM"][step]}</h1>
      {step === 0 && <>
        <label className={styles.field}>오늘 작업
          <textarea rows={3} maxLength={600} value={work} onChange={event => setWork(event.target.value)} placeholder="예: 지게차로 자재를 옮겨요." />
        </label>
        <label className={styles.field}>오늘 사진 (선택)
          <input type="file" accept="image/*" multiple onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (files.length) void choosePhotos(files);
          }} /></label>
        <p className={flow.sub}>{photoPrivacyNotice}</p>
        <PhotoThumbnails photos={preparedPhotos} />
        {!!photoNames.length && <p style={{ overflowWrap: "anywhere" }}>{photoNames.join(" · ")} <button type="button" onClick={() => void choosePhotos([])}>사진 지우기</button></p>}
        <p role="status">{photoStatus}</p>
        <button className={flow.primary} disabled={!work.trim()} onClick={() => setStep(1)}>위험요인 확인</button>
      </>}
      {step === 1 && <>
        <p className={flow.sub}>작업 전에 함께 확인할 위험요인을 골라 주세요.</p>
        {token && cycles.length > 0 && <button type="button" aria-expanded={importOpen} onClick={() => setImportOpen(!importOpen)}>위험성평가에서 불러오기</button>}
        {importOpen && cycles.length > 0 && <label className={styles.field}>위험성평가 회차
          <select value={cycleId} onChange={event => {
            setRows([]); setRowStatus(""); setCycleId(event.target.value);
            setSelection(current => current.filter(id => !id.startsWith("ledger:")));
          }}><option value="">회차를 고르세요</option>
            {cycles.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
        {cycleError && <p role="status">{cycleError} <button onClick={() => setRetry(value => value + 1)}>다시 확인</button></p>}
        {rowStatus && <p role="status">{rowStatus}</p>}
        {photoStatus && <p role="status">{photoStatus}</p>}
        <ul className={styles.list} aria-label="오늘 위험요인">
          {candidates.map(item => <li key={item.id}><label>
            <input type="checkbox" disabled={!item.selectable} checked={selection.includes(item.id) && item.selectable}
              onChange={event => setSelection(event.target.checked ? [...selection, item.id] : selection.filter(id => id !== item.id))} />
            <span><small>{item.source}</small><strong>{item.hazard}</strong>{item.control && <span>{item.control}</span>}</span>
          </label>
            {!!item.evidence?.length && <details className={styles.manual}><summary>사진 근거 보기</summary>
              {item.evidence.map(ref => <p key={ref.sourceId}>{ref.title}{ref.excerpt && ` · ${ref.excerpt}`}</p>)}
            </details>}
          </li>)}</ul>
        <details open={!candidates.length} className={styles.manual}>
        <summary>위험요인 직접 입력</summary>
        <form onSubmit={event => {
          event.preventDefault();
          if (!manualHazard.trim()) return;
          const id = `manual:${manual.length}`;
          setManual([...manual, { id, hazard: manualHazard.trim(), control: manualControl.trim(), selectable: true, source: "직접 입력" }]);
          setSelection([...selection, id]); setManualHazard(""); setManualControl("");
        }}>
          <label className={styles.field}>어떤 위험이 있나요?<input value={manualHazard} onChange={e => setManualHazard(e.target.value)} /></label>
          <label className={styles.field}>예방 대책 (선택)<input value={manualControl} onChange={e => setManualControl(e.target.value)} /></label>
          <button disabled={!manualHazard.trim()}>목록에 추가</button>
        </form>
        </details>
        <button className={flow.primary} disabled={!selectedCount} onClick={generate}>TBM 만들기{selectedCount > 0 && ` · ${selectedCount}개 선택`}</button>
      </>}
      {step === 2 && <>
        {documents.map((doc, index) => <div className={styles.field} key={doc.title}>
          <label htmlFor={`tbm-document-${index}`}>{doc.title}</label>
          <textarea id={`tbm-document-${index}`} rows={7} value={doc.body} onChange={event => {
            setDocuments(documents.map((item, i) => i === index ? { ...item, body: event.target.value } : item));
          }} />
          <a download={`${doc.title}.txt`} href={`data:text/plain;charset=utf-8,${encodeURIComponent(doc.title + "\n\n" + doc.body)}`}>
            {doc.title} 내려받기
          </a>
        </div>)}
        <button id="dispatch" className={flow.primary} onClick={() => void share()}>TBM 공유</button>
        <p role="status">{shareStatus}</p>
        <footer className={styles.links}><Link href="/tbm">회의 화면</Link><Link href="/documents">문서함</Link><Link href="/dispatch">저장한 문서팩 전파</Link></footer>
      </>}
    </section>
  </main>;
}
