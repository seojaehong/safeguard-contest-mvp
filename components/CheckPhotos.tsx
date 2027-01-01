import { PHOTO_LABEL, PHOTO_SIDES, photoKey } from "@/lib/factory-check/photos";

import styles from "./CheckPhotos.module.css";
import type { ShownPhotos } from "./useCheckPhotos";

/** 고칠 일 한 건의 고치기 전·고친 뒤 사진 */
export function CheckPhotos({ itemId, question, photos, busy, onAdd, onRemove }: {
  itemId: string;
  question: string;
  photos: ShownPhotos;
  /** 지금 넣고 있는 자리의 열쇠 */
  busy: string | readonly string[];
  onAdd: (key: string, file: File) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <div className={styles.pair}>
      {PHOTO_SIDES.map((side) => {
        const key = photoKey(itemId, side);
        const photo = photos[key];
        const label = `${PHOTO_LABEL[side]} 사진`;
        return (
          <div key={side} className={styles.slot}>
            {/* eslint-disable-next-line @next/next/no-img-element -- 이 브라우저 안의 사진이라 주소가 없다 */}
            {photo ? <img className={styles.photo} src={photo.url} width={photo.width} height={photo.height} alt={`${label}: ${question}`} /> : null}
            <label className={photo ? styles.change : styles.empty}>
              <input
                type="file"
                accept="image/*"
                aria-label={`${question} ${label} ${photo ? "바꾸기" : "넣기"}`}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // 같은 사진을 다시 골라도 알아채게 비운다
                  event.target.value = "";
                  if (file) onAdd(key, file);
                }}
              />
              {busy.includes(key) ? "사진을 넣고 있어요" : photo ? `${label} 바꾸기` : `${label} 넣기`}
            </label>
            {photo ? <button type="button" className={styles.remove} aria-label={`${question} ${label} 빼기`} onClick={(event) => {
              // 단추가 사라져도 키보드 자리를 잃지 않게 넣는 칸으로 옮긴다
              event.currentTarget.parentElement?.querySelector("input")?.focus();
              onRemove(key);
            }}>빼기</button> : null}
          </div>
        );
      })}
    </div>
  );
}
