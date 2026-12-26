import { expect, it } from "vitest";
import { ask, codesOf, jobsOf, library, linesOf, reviewed, title } from "./delta21-library";
import { nameOf } from "./delta18-marks";

/** delta_21 107항: 고르기 목록의 일을 하나만 골라도 위험이 1줄 이상 나온다. 검수한 유형까지 모두 보고, 적어 달라는 빈 줄은 위험으로 세지 않는다. */
export function aloneSweep(index: number, count: number) {
  const mine = [...reviewed, ...library].filter((_, at) => at % count === index);
  it("delta 21 §107 · 고르기 목록의 일을 하나만 골라도 위험이 1줄 이상 나온다", async () => {
    const empty: string[] = [], blank: string[] = [];
    let tried = 0;
    for (const selection of mine) {
      const menu = await jobsOf(selection);
      expect.soft(menu.length, title(selection)).toBeGreaterThan(0);
      for (const option of menu) {
        tried += 1;
        const rows = await linesOf(selection, codesOf(option)), where = title(selection) + " · " + nameOf(option) + " " + codesOf(option).join();
        if (!rows.some(row => !row.blank && row.hazard.trim() && !ask.test(row.hazard))) empty.push(where);
        if (rows.some(row => row.blank || ask.test(row.hazard))) blank.push(where);
      }
    }
    expect(tried).toBeGreaterThan(mine.length);
    expect.soft(empty, "위험이 없음").toEqual([]);
    expect(blank, "적어 달라는 줄이 나옴").toEqual([]);
  }, 240_000);
}
