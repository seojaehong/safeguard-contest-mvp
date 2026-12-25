// @vitest-environment node
import { expect, it } from "vitest";
import { arrange, blank, byMain, byNow, changed, guides, hazards, linked, measures, parts, places, plain, read, rewrite, same, scales, sheetName, specHeader, stack } from "./helpers/delta21-own-book";

// 우리 엑셀에 참고표를 끼우고 열을 바꾼 모든 짝을 운영 판독기와 견준다.
it.each(Object.keys(scales).flatMap(scaleId => Object.keys(guides).map(guide => ({ scaleId, guide }))))(
  "delta 21 §61 · $scaleId 우리 엑셀에 「$guide」를 끼우고 열을 바꿔도 연결되는 칸이 가장 많은 표를 고르고 자료 행이 빠지지 않는다", async ({ scaleId, guide }) => {
    const { info, table } = await parts(scaleId), failures: Record<string, unknown> = {}, ties: string[] = [];
    for (const place of places) for (const [name, body] of Object.entries(changed(table))) {
      const { all, at } = arrange(info, body, guides[guide], place), whole = stack(all), top = whole.starts[at];
      const sheet = await read(await rewrite(scaleId, whole)), got = byNow(sheet), want = specHeader(whole);
      const kept = same(got.hazards.slice(0, 4), hazards) && same(got.measures.slice(0, 4), measures);
      // 여러 줄 머리글이 하나도 없으면 운영과 똑같다.
      if (!want) { if (!same([got.headerRows, got.adopted], [byMain(sheet).headerRows, byMain(sheet).adopted])) failures[place + " · " + name] = { main: byMain(sheet).headerRows, got: got.headerRows }; continue; }
      const right = want.length > 1 ? same(got.headerRows, want) : got.headerRows.includes(want[0]);
      if (!right || (want[0] === top && !kept)) failures[place + " · " + name] = { want, got: got.headerRows, hazards: got.hazards, top };
      // 우리 표보다 연결되는 칸이 많지 않은 참고표에는 밀리지 않는다.
      const own = name !== "한 줄 머리글", rows = [top, top + 1], other = whole.starts.filter(start => start !== top).flatMap(start => [[start], [start, start + 1], [start + 1, start + 2]]);
      if (own && other.every(block => linked(whole, block) <= linked(whole, rows)) && want[0] !== top) ties.push(scaleId + " · " + place + " · " + name);
    }
    expect(failures).toEqual({});
    expect(ties, "연결되는 칸이 같아 위쪽 참고표가 뽑힌 배치").toEqual([]);
  }, 120_000);

it.each(Object.keys(scales).flatMap(scaleId => ["없음", ...Object.keys(guides)].map(guide => ({ scaleId, guide }))))(
  "delta 21 §58 · $scaleId 우리 엑셀의 시트 이름을 바꾸고 「$guide」를 끼우면 머리행, 자료 행, 열 연결이 모두 운영과 같다", async ({ scaleId, guide }) => {
    const { info, table } = await parts(scaleId), failures: Record<string, unknown> = {};
    for (const place of guide === "없음" ? [undefined] : places) for (const [name, body] of Object.entries(changed(table))) {
      const whole = stack(place ? arrange(info, body, guides[guide], place).all : [info, body]);
      const sheet = await read(await rewrite(scaleId, whole, "평가표"), "평가표"), got = byNow(sheet), want = byMain(sheet);
      const facts = (from: typeof got) => ({ header: from.headerRows, start: from.dataStartRow, adopted: from.adopted, columns: plain(from.columns) });
      if (!same(facts(got), facts(want))) failures[(place ?? "") + " · " + name] = { got: facts(got), want: facts(want) };
    }
    expect(failures).toEqual({});
  }, 120_000);
