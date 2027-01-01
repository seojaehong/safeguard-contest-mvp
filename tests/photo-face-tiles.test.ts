import { expect, it } from "vitest";

import { faceTiles, mergeFaces } from "@/lib/photo-face-tiles";

it.each([[1600, 1200], [1200, 1600], [1280, 960], [900, 300], [401, 401]])("%i×%i 사진의 어느 자리에 있는 작은 얼굴도 온전히 담는 조각이 있다", (width, height) => {
  const tiles = faceTiles(width, height);
  const face = 130;
  for (const tile of tiles) {
    expect(tile.x + tile.width).toBeLessThanOrEqual(width);
    expect(tile.y + tile.height).toBeLessThanOrEqual(height);
  }
  for (let y = 0; y <= height - face; y += 10) {
    for (let x = 0; x <= width - face; x += 10) {
      const held = tiles.some(tile => tile.width <= 400 && x >= tile.x && y >= tile.y && x + face <= tile.x + tile.width && y + face <= tile.y + tile.height);
      if (!held) throw new Error(`빠진 자리 ${x},${y}`);
    }
  }
});

it("작은 사진은 나누지 않고, 겹쳐 찾은 얼굴은 하나로 센다", () => {
  expect(faceTiles(400, 300)).toEqual([]);
  const face = { x: 100, y: 100, width: 60, height: 60 };
  const other = { x: 300, y: 100, width: 50, height: 50 };
  expect(mergeFaces([face, { ...face, x: 104, width: 64 }, other])).toEqual([{ ...face, x: 104, width: 64 }, other]);
});
