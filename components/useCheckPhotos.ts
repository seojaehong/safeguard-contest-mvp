"use client";

import { useEffect, useRef, useState } from "react";

import { clearPhotos, loadPhotos, removePhoto, shrinkPhoto, storePhoto, type StoredPhoto } from "@/lib/factory-check/photos";

export type ShownPhoto = StoredPhoto & { url: string };

const show = ({ bytes, width, height }: StoredPhoto): ShownPhoto => ({ bytes, width, height, url: URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })) });

const NOT_SAVED = "이 브라우저에는 사진이 저장되지 않았어요. 화면을 닫기 전에 엑셀로 받거나 인쇄해 두세요.";
const NOT_REMOVED = "지난 사진을 지우지 못했어요. 브라우저 설정에서 이 사이트의 데이터를 지워 주세요.";

/** 점검 하나의 사진. 저장하지 못해도 화면을 닫기 전까지는 쓸 수 있다 */
export function useCheckPhotos(scope: string) {
  const [photos, setPhotos] = useState<Record<string, ShownPhoto | undefined>>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const shown = useRef(photos);
  // 사진을 줄이는 동안 지우거나 다른 사진을 고르면 앞의 결과는 버린다
  const turn = useRef(0);
  const latest = useRef(new Map<string, number>());

  const update = (next: Record<string, ShownPhoto | undefined>) => {
    for (const [key, photo] of Object.entries(shown.current)) if (photo && next[key] !== photo) URL.revokeObjectURL(photo.url);
    shown.current = next;
    setPhotos(next);
  };
  const begin = (key: string) => {
    turn.current += 1;
    latest.current.set(key, turn.current);
    return turn.current;
  };

  useEffect(() => {
    let open = true;
    loadPhotos(scope)
      .then((entries) => {
        if (!open) return;
        // 불러오는 사이에 손댄 자리는 그대로 둔다
        const found = entries.filter(([key]) => !latest.current.has(key) && !latest.current.has("*"));
        update({ ...Object.fromEntries(found.map(([key, photo]) => [key, show(photo)])), ...shown.current });
      })
      .catch(() => undefined);
    return () => {
      open = false;
      for (const photo of Object.values(shown.current)) if (photo) URL.revokeObjectURL(photo.url);
      shown.current = {};
    };
  }, [scope]);

  const add = async (key: string, file: File) => {
    const mine = begin(key);
    setBusy(key);
    setNotice("");
    const current = () => latest.current.get(key) === mine;
    try {
      const photo = await shrinkPhoto(file);
      if (!current()) return;
      update({ ...shown.current, [key]: show(photo) });
      await storePhoto(scope, key, photo).catch(() => {
        if (current()) setNotice(NOT_SAVED);
      });
    } catch {
      if (current()) setNotice("이 사진은 열 수 없어요. JPG나 PNG 사진으로 다시 골라 주세요.");
    } finally {
      setBusy((value) => (value === key && current() ? "" : value));
    }
  };
  const remove = (key: string) => {
    begin(key);
    setNotice("");
    setBusy((value) => (value === key ? "" : value));
    update({ ...shown.current, [key]: undefined });
    removePhoto(scope, key).catch(() => setNotice(NOT_REMOVED));
  };
  const clear = () => {
    latest.current.clear();
    begin("*");
    setNotice("");
    setBusy("");
    const had = Object.values(shown.current).some(Boolean);
    update({});
    clearPhotos(scope).catch(() => had && setNotice(NOT_REMOVED));
  };
  return { photos, count: Object.values(photos).filter(Boolean).length, notice, busy, add, remove, clear };
}
