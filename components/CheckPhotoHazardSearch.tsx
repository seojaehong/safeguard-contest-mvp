"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import type { HazardPhotoGenerationCandidate } from "@/lib/operation-improvements";
import { photoPrivacyNotice, prepareHazardPhotos, type PreparedPhoto } from "@/lib/photo-client-resize";
import { memberSession } from "@/lib/risk-v0/ledger-client";

import type { CheckPhotoHazardsProps } from "./CheckPhotoHazards";
import styles from "./FactoryCheck.module.css";
import flow from "./RiskFirstTimeFlow.module.css";
import { PhotoThumbnails, RiskPhotoCard, useRiskPhotoAnalysis } from "./RiskPhotoHazardPanel";

// 자료에서 찾아 붙은 대책은 사진과 맞지 않는 것이 섞여 나온다. 대책 칸은 비워 두고 현장을 본 사람이 적는다
export const toHazard = (candidate: HazardPhotoGenerationCandidate) => ({
  hazard: [candidate.label, candidate.detail].filter(Boolean).join(" · "),
  measure: "",
});

const FACE_NOTE: Record<PreparedPhoto["faceStatus"], string> = {
  blurred: "이대로 보내요.",
  none_found: "얼굴을 찾지 못했어요.",
  unavailable: "사진을 끝까지 살펴보지 못해 흐리지 않은 얼굴이 있을 수 있어요.",
};

/** 얼굴을 흐린 사진을 먼저 보여 주고, 그 사진을 보고 누른 것만 분석에 보낸다 */
export function CheckPhotoHazardSearch({ photo, question, picked, onPick, onDrop }: CheckPhotoHazardsProps) {
  const [member, setMember] = useState<boolean>();
  const analysis = useRiskPhotoAnalysis(undefined, () => undefined);
  const [ready, setReady] = useState<PreparedPhoto[]>([]);
  const [blocked, setBlocked] = useState("");
  const notice = useRef<HTMLParagraphElement>(null);
  const token = async () => (await memberSession().catch(() => null))?.access_token ?? null;

  useEffect(() => {
    notice.current?.focus({ preventScroll: true });
    let open = true;
    const stop = new AbortController();
    void (async () => {
      const found = Boolean(await token());
      if (!open) return;
      setMember(found);
      if (!found) return;
      try {
        const prepared = await prepareHazardPhotos([new File([photo.bytes], "photo.jpg", { type: "image/jpeg" })], stop.signal);
        if (!open) return;
        setReady(prepared ?? []);
        if (!prepared) setBlocked("얼굴을 흐리지 못해 보내지 않았어요. 사람이 나오지 않은 사진으로 바꿔 주세요.");
      } catch {
        if (open) setBlocked("사진을 준비하지 못했어요. 다른 사진으로 바꿔 주세요.");
      }
    })();
    return () => {
      open = false;
      stop.abort();
    };
    // 사진이 바뀌면 이 화면을 새로 연다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const found = analysis.analysis.candidates;
  return (
    <div>
      <p ref={notice} tabIndex={-1} className={styles.sub}>{photoPrivacyNotice}</p>
      {member === false ? (
        <>
          <p className={styles.sub}>로그인하면 쓸 수 있어요. 답과 사진은 이 브라우저에 남아 있으니, 돌아와서 「지난 결과 보기」를 누르세요.</p>
          <div className={styles.actions}>
            <Link prefetch={false} className={styles.secondary} href={`/login?next=${window.location.pathname}`}>로그인하기</Link>
          </div>
        </>
      ) : (
        <>
        {found.length === 0 ? <PhotoThumbnails photos={ready} /> : null}
        {ready.length > 0 && found.length === 0 ? <p className={styles.sub}>{FACE_NOTE[ready[0].faceStatus]} 알아볼 수 있는 얼굴이 남아 있으면 보내지 말고 다른 사진으로 바꿔 주세요.</p> : null}
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} disabled={ready.length === 0 || analysis.analyzing} aria-label={`${question} 이 사진 보내고 위험 찾기`}
            onClick={() => void analysis.sendPrepared(ready, token)}>
            {analysis.analyzing ? "찾고 있어요" : found.length > 0 ? "다시 찾기" : "이 사진 보내고 위험 찾기"}
          </button>
        </div>
        </>
      )}
      <p role="status" className={styles.sub}>{blocked || analysis.status || (member && ready.length === 0 ? "얼굴을 찾아 흐리고 있어요." : "")}</p>
      {found.length > 0 ? <p className={styles.sub}>AI가 찾은 후보라 틀리거나 빠진 것이 있을 수 있어요. 현장에서 맞는지 본 것만 넣고, 대책은 초안에 직접 적으세요.</p> : null}
      <div className={flow.flow}>
        <RiskPhotoCard photo={analysis} actions={null} plain controls={(candidate) => {
          const hazard = toHazard(candidate);
          const added = picked.some((item) => item.hazard === hazard.hazard);
          return (
            <button type="button" aria-pressed={added}
              onClick={() => (added ? onDrop(hazard.hazard) : onPick(hazard))}>{added ? "초안에서 빼기" : "평가표 초안에 넣기"}</button>
          );
        }} />
      </div>
    </div>
  );
}
