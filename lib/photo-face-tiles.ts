import type { BlurRect } from "@/lib/video-face-blur";

/**
 * 얼굴 찾기 모델은 사진을 아주 작게 줄여 보므로, 멀리서 찍힌 작은 얼굴을 놓친다.
 * 사진을 겹치는 조각으로 나눠 다시 본다. 겹치는 폭은 그 조각에서 찾을 만한 얼굴보다 넓게 둔다.
 */
const TILES = [{ size: 800, step: 520 }, { size: 400, step: 260 }] as const;

const starts = (length: number, size: number, step: number) => {
  const last = Math.max(0, length - size);
  const list = Array.from({ length: Math.ceil(last / step) }, (_, index) => index * step);
  return [...list, last];
};

export function faceTiles(width: number, height: number): BlurRect[] {
  return TILES.filter(({ size }) => Math.max(width, height) > size).flatMap(({ size, step }) =>
    starts(height, size, step).flatMap(y => starts(width, size, step).map(x =>
      ({ x, y, width: Math.min(size, width), height: Math.min(size, height) }))));
}

/** 여러 조각에서 거듭 찾은 같은 얼굴은 모두 덮는 상자 하나로 센다 */
export function mergeFaces(rects: readonly BlurRect[]): BlurRect[] {
  const area = (rect: BlurRect) => rect.width * rect.height;
  return [...rects].sort((a, b) => area(b) - area(a)).reduce<BlurRect[]>((kept, rect) => {
    const same = kept.findIndex(other => {
      const w = Math.min(rect.x + rect.width, other.x + other.width) - Math.max(rect.x, other.x);
      const h = Math.min(rect.y + rect.height, other.y + other.height) - Math.max(rect.y, other.y);
      return w > 0 && h > 0 && w * h > area(rect) / 2;
    });
    if (same < 0) return [...kept, rect];
    return kept.map((other, index) => {
      if (index !== same) return other;
      const x = Math.min(rect.x, other.x), y = Math.min(rect.y, other.y);
      return { x, y, width: Math.max(rect.x + rect.width, other.x + other.width) - x, height: Math.max(rect.y + rect.height, other.y + other.height) - y };
    });
  }, []);
}
