"use client";

import { useEffect, useRef, useState } from "react";
import {
  buildHazardPhotoCandidateKey, canAcceptHazardPhotoCandidate, createEmptyInputHazardPhotoAnalysis,
  MAX_INPUT_HAZARD_PHOTO_FILES, photoEvidenceLabel, photoSizeMessage, runInputHazardPhotoAnalysis,
  type HazardPhotoGenerationCandidate, type InputHazardPhotoAnalysisPhoto
} from "@/lib/operation-improvements";
import { resizeHazardPhoto } from "@/lib/photo-client-resize";
import { createLatestOnlyRequestGate } from "@/lib/request-version-guard";
import styles from "./RiskLedgerWorkspace.module.css";

type Props = {
  disabled: boolean;
  readAccessToken: () => Promise<string | null>;
  onView: (count: number) => void;
  onAdd: (hazard: string) => Promise<boolean>;
};

export function RiskPhotoHazardPanel({ disabled, readAccessToken, onView, onAdd }: Props) {
  const [gate] = useState(createLatestOnlyRequestGate);
  const [analysis, setAnalysis] = useState(() => createEmptyInputHazardPhotoAnalysis());
  const [notice, setNotice] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const viewed = useRef(false);
  useEffect(() => () => gate.abortCurrent(), [gate]);
  useEffect(() => {
    if (!viewed.current && (analysis.candidates.length || analysis.status === "analyzed" || analysis.status === "partial")) {
      viewed.current = true;
      onView(analysis.candidates.length);
    }
  }, [analysis, onView]);

  async function choose(files: File[]) {
    if (disabled || saving || !files.length) return;
    const preparation = gate.begin();
    setAnalysis(createEmptyInputHazardPhotoAnalysis());
    setAdded([]);
    viewed.current = false;
    if (files.length > MAX_INPUT_HAZARD_PHOTO_FILES) {
      setNotice(`사진을 ${MAX_INPUT_HAZARD_PHOTO_FILES}장 이하로 다시 골라 주세요.`);
      return;
    }
    setNotice("사진을 준비하고 있습니다.");
    const photos: InputHazardPhotoAnalysisPhoto[] = [];
    for (const file of files) {
      const resized = await resizeHazardPhoto(file);
      if (preparation.signal.aborted) return;
      photos.push({ name: resized.name, file: resized });
    }
    setNotice("사진에서 위험요인을 찾고 있습니다.");
    await runInputHazardPhotoAnalysis({
      question: "현장 사진에서 위험요인을 찾아 주세요.", photos, requestGate: gate, readAccessToken,
      clearCandidateDecisions: () => setAdded([]), setAnalysis, mapCandidate: candidate => candidate,
      setMessage: () => setNotice("")
    });
  }

  async function add(candidate: HazardPhotoGenerationCandidate, key: string) {
    if (disabled || saving || added.includes(key) || !canAcceptHazardPhotoCandidate(candidate)) return;
    setSaving(true);
    try {
      if (await onAdd([candidate.label, candidate.detail].join(" · "))) {
        setAdded(previous => [...previous, key]);
      }
    } finally {
      setSaving(false);
    }
  }

  let status = notice;
  if (analysis.status === "failed" || analysis.status === "unconfigured") {
    status = analysis.message === photoSizeMessage ? photoSizeMessage
      : analysis.message.includes("로그인") ? "로그인한 뒤 다시 시도해 주세요." : "사진을 분석하지 못했습니다. 다시 시도해 주세요.";
  } else if (analysis.status === "analyzed" || analysis.status === "partial") {
    status = analysis.candidates.length ? "" : "사진에서 위험요인 후보를 찾지 못했습니다.";
    const skipped = analysis.counts.rejected + analysis.counts.failed + analysis.counts.unconfigured;
    if (skipped) status = `분석하지 못한 사진이 ${skipped}장 있습니다. ${status}`.trim();
  }
  return (
    <section className={styles.block} data-testid="risk-photo-hazard">
      <h2>사진으로 위험요인 찾기</h2>
      <label className={styles.field}>
        <span>현장 사진 고르기 (1~{MAX_INPUT_HAZARD_PHOTO_FILES}장)</span>
        <input type="file" multiple accept="image/*" disabled={disabled || saving} onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void choose(files);
        }} />
      </label>
      <p role="status" className={styles.muted}>{status}</p>
      {analysis.candidates.length > 0 && (
        <ul className={styles.findings}>
          {analysis.candidates.map(candidate => {
            const key = candidate.id || buildHazardPhotoCandidateKey(candidate);
            return (
              <li key={key} className={styles.suggestion}>
                <p className={styles.suggestionHead}><strong>{candidate.label}</strong> <span className={styles.tag}>{photoEvidenceLabel(candidate)}</span></p>
                <p>{candidate.detail}</p>
                {candidate.harness?.evidence.map(item => (
                  <p key={item.sourceId} className={styles.muted}>{item.title}{item.excerpt && ` · ${item.excerpt}`}</p>
                ))}
                <button type="button" disabled={disabled || saving || added.includes(key) || !canAcceptHazardPhotoCandidate(candidate)}
                  onClick={() => void add(candidate, key)}>{added.includes(key) ? "평가표에 넣었어요" : "평가표에 넣기"}</button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
