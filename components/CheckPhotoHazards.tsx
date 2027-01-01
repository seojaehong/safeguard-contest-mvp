"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import type { PhotoHazard } from "@/lib/factory-check/photo-hazards";

import styles from "./FactoryCheck.module.css";
import type { ShownPhoto } from "./useCheckPhotos";

export type CheckPhotoHazardsProps = {
  photo: ShownPhoto;
  question: string;
  picked: readonly PhotoHazard[];
  onPick: (hazard: PhotoHazard) => void;
  onDrop: (hazard: string) => void;
};

// 누르기 전에는 분석과 로그인에 쓰는 코드도 받지 않는다
const Search = dynamic(() => import("./CheckPhotoHazardSearch").then((module) => module.CheckPhotoHazardSearch), {
  ssr: false,
  loading: () => <p role="status" className={styles.sub}>여는 중이에요.</p>,
});

/** 넣은 사진에서 점검표가 묻지 않은 위험 찾기. 이 단추는 안내만 열고 사진을 보내지 않는다 */
export function CheckPhotoHazards(props: CheckPhotoHazardsProps) {
  const [open, setOpen] = useState(false);
  return open ? <Search {...props} /> : (
    <div className={styles.actions}>
      <button type="button" className={styles.secondary} aria-label={`${props.question} 이 사진에서 다른 위험 찾기`} onClick={() => setOpen(true)}>이 사진에서 다른 위험 찾기</button>
    </div>
  );
}
