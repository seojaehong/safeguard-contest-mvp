"use client";

import { useEffect, useRef, useState } from "react";

import { clearPhotos, loadPhotos, removePhoto, shrinkPhoto, storePhoto, type StoredPhoto } from "@/lib/factory-check/photos";

export type ShownPhoto = StoredPhoto & { url: string };
export type ShownPhotos = Readonly<Record<string, ShownPhoto | undefined>>;

const show = ({ bytes, width, height }: StoredPhoto): ShownPhoto => ({ bytes, width, height, url: URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })) });

const NOT_SAVED = "이 브라우저에 저장되지 않은 사진이 있어요. 화면을 닫기 전에 엑셀로 받거나 인쇄해 두세요.";
const NOT_REMOVED = "사진이 이 브라우저에서 지워지지 않아 다시 열면 보일 수 있어요. 브라우저 설정에서 이 사이트의 데이터를 지우면 답까지 함께 지워져요.";
const NOT_OPENED = "이 사진은 열 수 없어요. JPG나 PNG 사진으로 다시 골라 주세요.";

const without = (keys: ReadonlySet<string>, key: string) => new Set([...keys].filter((item) => item !== key));

/** 점검 하나의 사진. 저장하지 못해도 화면을 닫기 전까지는 쓸 수 있다 */
export function useCheckPhotos(scope: string) {
  const [photos, setPhotos] = useState<ShownPhotos>({});
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  /** 화면에는 있지만 저장하지 못한 사진 */
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());
  const shown = useRef(photos);
  /** 저장소에 있는 것으로 아는 사진. 저장한 적이 없으면 지우지 못했다고 말하지 않는다 */
  const stored = useRef(new Set<string>());
  // 사진을 줄이는 동안 지우거나 다른 사진을 고르면 앞의 결과는 버린다
  const turn = useRef(0);
  const latest = useRef(new Map<string, number>());

  const update = (next: ShownPhotos) => {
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
    const touched = latest.current;
    loadPhotos(scope)
      .then((entries) => {
        if (!open) return;
        // 불러오는 사이에 손댄 자리는 그대로 둔다
        const found = entries.filter(([key]) => !touched.has(key) && !touched.has("*"));
        for (const [key] of found) stored.current.add(key);
        update({ ...Object.fromEntries(found.map(([key, photo]) => [key, show(photo)])), ...shown.current });
      })
      .catch((error) => console.warn("Check photos unavailable", error));
    return () => {
      open = false;
      // 화면을 떠난 뒤 끝나는 일은 모두 버린다
      touched.clear();
      for (const photo of Object.values(shown.current)) if (photo) URL.revokeObjectURL(photo.url);
      shown.current = {};
    };
  }, [scope]);

  const add = async (key: string, file: File) => {
    const mine = begin(key);
    const current = () => latest.current.get(key) === mine;
    setBusy((keys) => new Set([...keys, key]));
    setProblem("");
    try {
      const photo = await shrinkPhoto(file);
      if (!current()) return;
      update({ ...shown.current, [key]: show(photo) });
      try {
        await storePhoto(scope, key, photo);
        if (!current()) return;
        stored.current.add(key);
        setUnsaved((keys) => without(keys, key));
      } catch {
        if (current()) setUnsaved((keys) => new Set([...keys, key]));
      }
    } catch {
      if (current()) setProblem(NOT_OPENED);
    } finally {
      if (current()) setBusy((keys) => without(keys, key));
    }
  };
  const remove = (key: string) => {
    begin(key);
    setProblem("");
    setBusy((keys) => without(keys, key));
    setUnsaved((keys) => without(keys, key));
    update({ ...shown.current, [key]: undefined });
    removePhoto(scope, key).then(() => stored.current.delete(key)).catch(() => stored.current.has(key) && setProblem(NOT_REMOVED));
  };
  const clear = () => {
    latest.current.clear();
    begin("*");
    setProblem("");
    setBusy(new Set());
    setUnsaved(new Set());
    update({});
    clearPhotos(scope).then(() => stored.current.clear()).catch(() => stored.current.size > 0 && setProblem(NOT_REMOVED));
  };
  const notice = busy.size > 0 ? "사진을 넣고 있어요." : [problem, unsaved.size > 0 ? NOT_SAVED : ""].filter(Boolean).join(" ");
  return { photos, count: Object.values(photos).filter(Boolean).length, notice, busy, add, remove, clear };
}
