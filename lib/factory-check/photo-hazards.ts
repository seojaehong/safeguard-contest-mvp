import type { LedgerDraftRow } from "./ledger-draft";

// 사진에서 찾은 위험 가운데 사람이 고른 것. 고른 문장만 이 브라우저에 두고 위험성평가표 초안의 줄로 쓴다.

export type PhotoHazard = { hazard: string; measure: string };

const LIMIT = 50;
const MAX_TEXT = 1000;

export const photoHazardsKey = (storageKey: string) => `${storageKey}/photo-hazards`;

const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, MAX_TEXT) : "");

/** 저장된 글이 망가졌으면 읽을 수 있는 것만 남긴다 */
export function parsePhotoHazards(raw: string | null): PhotoHazard[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.reduce<PhotoHazard[]>((kept, item) => addPhotoHazard(kept, { hazard: text(item?.hazard), measure: text(item?.measure) }), []);
  } catch {
    return [];
  }
}

/** 같은 위험은 한 번만 넣는다 */
export function addPhotoHazard(list: readonly PhotoHazard[], next: PhotoHazard): PhotoHazard[] {
  const hazard = text(next.hazard);
  if (!hazard || list.length >= LIMIT || list.some((item) => item.hazard === hazard)) return [...list];
  return [...list, { hazard, measure: text(next.measure) }];
}

/** 어느 작업인지, 얼마나 위험한지는 사진으로 정하지 않는다 */
export const photoHazardRows = (list: readonly PhotoHazard[]): LedgerDraftRow[] =>
  list.map(({ hazard, measure }) => ({ task: "", hazard, harm: "", laws: "", control: "", measure, note: "사진에서 찾음, 현장 확인" }));
