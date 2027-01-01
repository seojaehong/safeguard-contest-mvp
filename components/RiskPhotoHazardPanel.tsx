"use client";

import { useEffect, useRef, useState } from "react";
import {
  buildHazardPhotoCandidateKey, canAcceptHazardPhotoCandidate, createEmptyInputHazardPhotoAnalysis,
  MAX_INPUT_HAZARD_PHOTO_FILES, photoEvidenceLabel, photoSizeMessage, runInputHazardPhotoAnalysis,
  type HazardPhotoGenerationCandidate
} from "@/lib/operation-improvements";
import { photoPrivacyNotice, prepareHazardPhotos, type PreparedPhoto } from "@/lib/photo-client-resize";
import { createLatestOnlyRequestGate } from "@/lib/request-version-guard";
import f from "./RiskFirstTimeFlow.module.css";
import styles from "./RiskLedgerWorkspace.module.css";

type Props = {
  disabled: boolean;
  readAccessToken: () => Promise<string | null>;
  onView: (count: number) => void;
  onDirty?: (dirty: boolean) => void;
  onAdd: (hazard: string, controlMeasure: string) => Promise<boolean>;
};

export function photoKey(candidate: HazardPhotoGenerationCandidate) {
  return candidate.id || buildHazardPhotoCandidateKey(candidate);
}

/** 넣을 수 있고 아직 아무도 잡지 않은 후보만 골라 잡는다 — 같은 순간의 두 번째 누름은 빈 목록을 받는다 */
export function claimPhotoCandidates(candidates: HazardPhotoGenerationCandidate[], taken: Set<string>) {
  return candidates.filter(candidate => {
    if (!canAcceptHazardPhotoCandidate(candidate) || taken.has(photoKey(candidate))) return false;
    taken.add(photoKey(candidate));
    return true;
  });
}

export async function addPhotoCandidates(candidates: HazardPhotoGenerationCandidate[], add: (hazard: string, key: string, controlMeasure: string) => Promise<boolean>) {
  let saved = 0;
  let failed = 0;
  for (const candidate of candidates) {
    if (!canAcceptHazardPhotoCandidate(candidate)) continue;
    try {
      const controlMeasure = candidate.harness?.confirmedControls.map(control => control.text.trim()).filter(Boolean).join("\n") ?? "";
      if (await add([candidate.label, candidate.detail].join(" · "), photoKey(candidate), controlMeasure)) saved++;
      else failed++;
    } catch (error) {
      console.warn("Could not add photo candidate", error);
      failed++;
    }
  }
  return { saved, failed };
}

export function useRiskPhotoAnalysis(onView: Props["onView"] | undefined, clearDecisions: () => void) {
  const [gate] = useState(createLatestOnlyRequestGate);
  const [analysis, setAnalysis] = useState(() => createEmptyInputHazardPhotoAnalysis());
  const [notice, setNotice] = useState("");
  const [photos, setPhotos] = useState<PreparedPhoto[]>([]);
  const viewed = useRef(false);
  const pending = analysis.status === "analyzing" || analysis.candidates.some(candidate => candidate.evidenceCheck === "pending");
  useEffect(() => () => gate.abortCurrent(), [gate]);
  useEffect(() => {
    if (!viewed.current && !pending && (analysis.candidates.length || analysis.status === "analyzed" || analysis.status === "partial")) {
      viewed.current = true;
      onView?.(analysis.candidates.length);
    }
  }, [analysis, onView, pending]);

  function reset() {
    gate.abortCurrent();
    setPhotos([]);
    setNotice("");
    setAnalysis(createEmptyInputHazardPhotoAnalysis());
    clearDecisions();
    viewed.current = false;
  }

  async function choose(selected: File[], readAccessToken: Props["readAccessToken"]) {
    if (!selected.length) return;
    reset();
    if (selected.length > MAX_INPUT_HAZARD_PHOTO_FILES) {
      setNotice(`사진을 ${MAX_INPUT_HAZARD_PHOTO_FILES}장 이하로 다시 골라 주세요.`);
      return;
    }
    const preparation = gate.begin();
    setAnalysis({ ...createEmptyInputHazardPhotoAnalysis(), status: "analyzing" });
    setNotice("사진을 준비하고 있습니다.");
    let prepared;
    try {
      prepared = await prepareHazardPhotos(selected, preparation.signal);
    } catch (error) {
      if (preparation.signal.aborted) return;
      console.warn("Could not prepare photos", error);
      reset();
      setNotice("사진을 준비하지 못했습니다. 다시 골라 주세요.");
      return;
    }
    if (preparation.signal.aborted) return;
    if (!prepared) return reset();
    await send(prepared, readAccessToken);
  }

  /** 이미 준비한 사진을 그대로 보낸다 */
  async function send(prepared: PreparedPhoto[], readAccessToken: Props["readAccessToken"]) {
    setPhotos(prepared);
    setNotice("사진에서 위험요인을 찾고 있습니다.");
    await runInputHazardPhotoAnalysis({
      question: "현장 사진에서 위험요인을 찾아 주세요.", photos: prepared, requestGate: gate, readAccessToken,
      clearCandidateDecisions: clearDecisions, setAnalysis, mapCandidate: candidate => candidate,
      setMessage: () => setNotice("")
    });
  }

  let status = notice;
  if (analysis.status === "failed" || analysis.status === "unconfigured") {
    // 모든 후보가 근거 표현 검사에서 빠진 경우는 고장이 아니다 — 다시 시도해도 같으므로 「못 찾음」으로 알린다
    status = analysis.limitReached || analysis.message === photoSizeMessage ? analysis.message
      : analysis.message.includes("확정할 후보 없음") ? "사진에서 위험요인 후보를 찾지 못했습니다. 위험한 곳이 잘 보이게 다시 찍어 보세요."
      : analysis.message.includes("로그인") ? "로그인한 뒤 다시 시도해 주세요." : "사진을 분석하지 못했습니다. 다시 시도해 주세요.";
  } else if (analysis.status === "analyzed" || analysis.status === "partial") {
    status = analysis.candidates.length ? "" : "사진에서 위험요인 후보를 찾지 못했습니다.";
    const skipped = analysis.counts.rejected + analysis.counts.failed + analysis.counts.unconfigured;
    if (skipped) status = `분석하지 못한 사진이 ${skipped}장 있습니다. ${status}`.trim();
  }
  return { analysis, status, photos, choose, sendPrepared: (prepared: PreparedPhoto[], readAccessToken: Props["readAccessToken"]) => { reset(); return send(prepared, readAccessToken); }, reset, analyzing: pending };
}

type PhotoState = ReturnType<typeof useRiskPhotoAnalysis>;

export function RiskPhotoPicker({ photo, disabled, readAccessToken }: Pick<Props, "disabled" | "readAccessToken"> & { photo: PhotoState }) {
  return <>
    <label className={styles.field}>
      <span>현장 사진 고르기 (1~{MAX_INPUT_HAZARD_PHOTO_FILES}장)</span>
      <input type="file" className={f.photoInput} multiple accept="image/*" disabled={disabled} onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        void photo.choose(files, readAccessToken);
      }} />
    </label>
    <p className={styles.muted}>{photoPrivacyNotice}</p>
    {!photo.analysis.candidates.length && <PhotoThumbnails photos={photo.photos} />}
    <p role="status" className={styles.muted}>{photo.status}</p>
  </>;
}

export function PhotoThumbnails({ photos }: { photos: PreparedPhoto[] }) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const next = photos.map(photo => URL.createObjectURL(photo.file));
    setUrls(next);
    return () => next.forEach(url => URL.revokeObjectURL(url));
  }, [photos]);
  const count = photos.reduce((sum, photo) => sum + photo.faceCount, 0);
  if (!photos.length) return null;
  return <>
    <div className={f.photoGrid}>
      {urls.map((url, index) => <img key={url} src={url} alt={`현장 사진 ${index + 1}`} />)}
    </div>
    {count > 0 && <p className={styles.muted}>얼굴 {count}곳을 흐렸어요</p>}
  </>;
}

export function RiskPhotoCard({ photo: { analysis, photos }, actions, mark, plain, controls }: {
  photo: PhotoState;
  actions: React.ReactNode;
  mark?: (key: string) => string;
  /** 찾은 위험만 보이고 자료에서 찾은 근거는 보이지 않는다 */
  plain?: boolean;
  controls: (candidate: HazardPhotoGenerationCandidate, key: string) => React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  if (!analysis.candidates.length) return null;
  return <section className={f.proposalCard} aria-label="사진에서 찾은 위험">
    <h4><button type="button" className={f.categoryTitle} aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>사진에서 찾은 위험 · {analysis.candidates.length}개</span><span aria-hidden="true">{open ? "−" : "+"}</span>
    </button></h4>
    {open && <>
      <PhotoThumbnails photos={photos} />
      <div className={f.markButtons} role="group" aria-label="사진 묶음 표시">{actions}</div>
      {analysis.candidates.map(candidate => {
        const key = photoKey(candidate);
        return <article key={key} className={f.proposalRow}>
          {plain ? null : <small>{mark && <>{mark(key)} · </>}<span>{photoEvidenceLabel(candidate)}</span></small>}
          <p>{candidate.label}</p>
          {plain ? <p>{candidate.detail}</p> : <details open={!mark}>
            <summary>근거 보기</summary>
            <p>{candidate.detail}</p>
            {candidate.harness?.evidence.map(item => (
              <p key={item.sourceId}>{item.title}{item.excerpt && ` · ${item.excerpt}`}</p>
            ))}
          </details>}
          <div className={f.markButtons}>{controls(candidate, key)}</div>
        </article>;
      })}
    </>}
  </section>;
}

export function RiskPhotoHazardPanel({ onDirty, disabled, readAccessToken, onView, onAdd }: Props) {
  const [added, setAdded] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);
  // 넣는 중이거나 넣은 후보 — 화면이 다시 그려지기 전의 두 번째 누름을 여기서 거른다
  const [taken] = useState(() => new Set<string>());
  const photo = useRiskPhotoAnalysis(onView, () => { setAdded([]); setFailed(0); taken.clear(); });
  const available = photo.analysis.candidates.filter(candidate => !added.includes(photoKey(candidate)) && canAcceptHazardPhotoCandidate(candidate));

  useEffect(() => onDirty?.(photo.analyzing || !!available.length), [photo.analyzing, available.length, onDirty]);

  async function add(candidates: HazardPhotoGenerationCandidate[]) {
    if (disabled || saving) return;
    const mine = claimPhotoCandidates(candidates, taken);
    if (!mine.length) return;
    setSaving(true);
    try {
      const result = await addPhotoCandidates(mine, async (hazard, key, controlMeasure) => {
        let ok = false;
        try {
          ok = await onAdd(hazard, controlMeasure);
        } finally {
          if (!ok) taken.delete(key);
        }
        if (ok) setAdded(previous => [...previous, key]);
        return ok;
      });
      setFailed(result.failed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.block} data-testid="risk-photo-hazard">
      <h2 ref={title} tabIndex={-1}>사진으로 위험요인 찾기</h2>
      <RiskPhotoPicker photo={photo} disabled={disabled || saving} readAccessToken={readAccessToken} />
      {failed > 0 && <p role="status" className={styles.notice}>사진에서 찾은 위험 {failed}개를 넣지 못했어요.</p>}
      <div className={f.flow}>
        <RiskPhotoCard photo={photo} actions={<>
          <button type="button" disabled={disabled || saving || !available.length} onClick={() => void add(available)}>모두 넣기</button>
          {available.length > 0 && <button type="button" disabled={disabled || saving} onClick={() => { photo.reset(); title.current?.focus(); }}>남은 위험은 안 넣기</button>}
        </>} controls={(candidate, key) => (
          <button type="button" disabled={disabled || saving || !available.includes(candidate)}
            onClick={() => void add([candidate])}>{added.includes(key) ? "평가표에 넣었어요" : "평가표에 넣기"}</button>
        )} />
      </div>
    </section>
  );
}
