// @vitest-environment node
import { expect, it } from "vitest";
import { blank, byMain, byNow, changed, drop, flat, groups, hazardName, hazards, lean, linked, measures, named, parts, plain, read, renamed, rewrite, same, saved, scales, stack, under, wanted, type Table } from "./helpers/delta21-own-book";

// 페이블 20차 N1, 21차 M1. 우리 엑셀의 같은 시트에 한 줄 머리글 표를 하나 더 붙인다.
const values: Record<string, string> = { "작업": "예시 작업", "공정": "예시 공정", "위험요인": "예시 위험", "현재 안전조치": "예시 조치", "위험성": "중", "감소대책": "예시 대책", "담당": "예시 담당", "예정일": "2027-01-01", "완료일": "2027-01-02",
  "부서": "예시 부서", "세부작업": "예시 세부", "가능성": "2", "중대성": "3", "허용 여부": "불가", "유해·위험요인": "예시 위험", "개선대책": "예시 대책", "담당자": "예시 담당", "비고": "예시", "장소": "예시 장소", "설비": "예시 설비" };
const one = (...names: string[]): Table => ({ rows: [["※ 작성 예시(참고)"], names, names.map(name => values[name])], merges: [] });
const guides: Record<string, Table> = {
  "이름 5개": one("작업", "위험요인", "위험성", "감소대책", "담당"),
  "이름 6개": one("작업", "위험요인", "위험성", "감소대책", "담당", "예정일"),
  "이름 7개": one("작업", "위험요인", "현재 안전조치", "위험성", "감소대책", "담당", "예정일"),
  "이름 8개": one("공정", "작업", "위험요인", "현재 안전조치", "위험성", "감소대책", "담당", "예정일"),
  "이름 9개": one("공정", "작업", "위험요인", "현재 안전조치", "위험성", "감소대책", "담당", "예정일", "완료일"),
  "이름 10개": one("공정", "작업", "위험요인", "현재 안전조치", "위험성", "감소대책", "담당", "예정일", "완료일", "장소"),
  "이름 11개": one("공정", "작업", "위험요인", "현재 안전조치", "위험성", "감소대책", "담당", "예정일", "완료일", "장소", "설비"),
  "이름 12개": one("공정", "작업", "위험요인", "현재 안전조치", "가능성", "중대성", "위험성", "감소대책", "담당", "예정일", "완료일", "장소"),
  "열한 칸 회사 표": one("공정", "세부작업", "유해·위험요인", "현재 안전조치", "가능성", "중대성", "위험성", "개선대책", "담당자", "예정일", "완료일"),
  "같은 칸에 거듭 이어지는 표": one("위험요인", "유해·위험요인", "감소대책", "개선대책", "담당", "담당자", "예정일", "예정일", "예정일", "위험성", "위험성", "위험성", "위험성"),
};
const places = ["위, 빈 줄", "위, 붙임", "아래, 빈 줄", "아래, 붙임", "맨 위, 빈 줄"] as const;
type Place = typeof places[number];
const arrange = (info: Table, table: Table, guide: Table, place: Place) => ({
  "위, 빈 줄": { all: [info, guide, blank, table], at: 3, guide: 1 }, "위, 붙임": { all: [info, guide, table], at: 2, guide: 1 }, "맨 위, 빈 줄": { all: [guide, blank, info, table], at: 3, guide: 0 },
  "아래, 빈 줄": { all: [info, table, blank, guide], at: 1, guide: 3 }, "아래, 붙임": { all: [info, table, guide], at: 1, guide: 2 } })[place];
const books = Object.keys(scales).flatMap(scaleId => [scaleId, scaleId + lean]);

it.each(books.flatMap(book => Object.keys(guides).map(guide => ({ book, guide }))))(
  "delta 21 §62 · $book 우리 엑셀에 한 줄 머리글 「$guide」를 붙여도 실제 위험이 모두 남는다", async ({ book, guide }) => {
    const { info, table } = await parts(book), failures: Record<string, unknown> = {};
    for (const place of places) for (const [name, body] of Object.entries(changed(table))) {
      if (name === "한 줄 머리글") continue;
      const { all, at, guide: other } = arrange(info, body, guides[guide], place), whole = stack(all), top = whole.starts[at], extra = whole.starts[other] + 1;
      const got = byNow(await read(await rewrite(book, whole)));
      if (!same(got.headerRows, [top, top + 1]) || !same(got.hazards.slice(0, 4), hazards) || !same(got.measures.slice(0, 4), measures))
        failures[place + " · " + name] = { ours: linked(whole, [top, top + 1]), theirs: linked(whole, [extra]), top, extra, got: got.headerRows, hazards: got.hazards };
    }
    expect(failures).toEqual({});
  }, 180_000);

/** 묶음의 열을 지우거나 묶음 이름을 고친 우리 표. */
function regrouped(table: Table): Record<string, Table> {
  const cut = (body: Table, names: string[]) => names.reduce(drop, body), [level, plan] = groups.map(group => under(table, group));
  const title = (body: Table, from: string, to: string): Table => ({ ...body, rows: [body.rows[0].map(cell => cell === from ? to : cell), ...body.rows.slice(1)] });
  return {
    "현재 위험성의 첫 열만 남김": cut(table, level.slice(1)), "현재 위험성의 끝 열만 남김": cut(table, level.slice(0, -1)),
    "개선 계획의 첫 열만 남김": cut(table, plan.slice(1)), "개선 계획의 끝 열만 남김": cut(table, plan.slice(0, -1)),
    "두 묶음에 한 열씩만 남김": cut(table, [...level.slice(1), ...plan.slice(1)]),
    "현재 위험성을 모두 지움": cut(table, level), "개선 계획을 모두 지움": cut(table, plan), "두 묶음을 모두 지움": cut(table, [...level, ...plan]),
    "현재 위험성 이름을 고침": title(table, "현재 위험성", "위험성 평가"), "개선 계획 이름을 고침": title(table, "개선 계획", "조치 계획"),
    "두 묶음 이름을 고침": title(title(table, "현재 위험성", "위험성 평가"), "개선 계획", "조치 계획"),
  };
}
it.each(books.flatMap(book => ["이름 7개", "이름 9개", "이름 10개", "이름 11개", "이름 12개", "열한 칸 회사 표"].map(guide => ({ book, guide }))))(
  "delta 21 §62 · $book 우리 엑셀의 묶음을 손대고 「$guide」를 붙이면 묶음 이름이 둘 다 남은 표는 늘 실제 위험을 읽고, 아니면 연결되는 칸이 많은 표를 읽는다", async ({ book, guide }) => {
    const { info, table } = await parts(book), failures: Record<string, unknown> = {};
    for (const place of places) for (const [name, body] of Object.entries(regrouped(table))) {
      const { all, at, guide: other } = arrange(info, body, guides[guide], place), whole = stack(all), top = whole.starts[at], extra = whole.starts[other] + 1;
      // 묶음 이름은 열을 하나라도 남기고 이름을 고치지 않았을 때만 남는다.
      expect(named(whole, top), name).toBe(name.endsWith("남김"));
      const ours = linked(whole, [top, top + 1]), theirs = linked(whole, [extra]), got = byNow(await read(await rewrite(book, whole)));
      const right = named(whole, top) || ours >= theirs
        ? same(got.headerRows, [top, top + 1]) && same(got.hazards.slice(0, 4), hazards) && same(got.measures.slice(0, 4), measures)
        : same(got.headerRows, [extra]);
      if (!right) failures[place + " · " + name] = { ours, theirs, top, extra, got: got.headerRows, hazards: got.hazards };
    }
    expect(failures).toEqual({});
  }, 180_000);

it.each(books)("delta 21 §62 · %s 우리 엑셀에 묶음 이름까지 베낀 작성 예시를 붙이면 연결되는 칸이 많은 실제 표를 읽는다", async book => {
  const { info, table } = await parts(book), less = drop(drop(table, "완료일"), "공정");
  const example: Table = { rows: [...less.rows.slice(0, 2), less.rows[0].map((_, i) => "예시 " + i)], merges: less.merges };
  for (const place of places) {
    const { all, at } = arrange(info, table, example, place), whole = stack(all), top = whole.starts[at], got = byNow(await read(await rewrite(book, whole)));
    expect(got.headerRows, place).toEqual([top, top + 1]);
    expect(got.hazards.slice(0, 4), place).toEqual(hazards);
  }
}, 60_000);

it.each(books.flatMap(book => Object.keys(guides).map(guide => ({ book, guide }))))(
  "delta 21 §61 · $book 옛 한 줄 서식에 「$guide」를 붙이거나 시트 이름을 바꾸면 운영과 똑같이 읽는다", async ({ book, guide }) => {
    const { info, table } = await parts(book), failures: Record<string, unknown> = {};
    for (const place of places) for (const [name, body, sheetName] of [["옛 서식", flat(table), undefined], ["다른 시트 이름", table, "평가표"], ["다른 시트 이름의 옛 서식", flat(table), "평가표"]] as const) {
      const sheet = await read(await rewrite(book, stack(arrange(info, body, guides[guide], place).all), sheetName), sheetName), got = byNow(sheet), want = byMain(sheet);
      const facts = (from: typeof got) => ({ header: from.headerRows, start: from.dataStartRow, adopted: from.adopted, columns: plain(from.columns) });
      if (!same(facts(got), facts(want))) failures[place + " · " + name] = { got: facts(got), want: facts(want) };
    }
    expect(failures).toEqual({});
  }, 120_000);

it.each(books.flatMap(book => ([["이름 7개", "아래, 빈 줄"], ["이름 8개", "아래, 붙임"], ["이름 6개", "위, 빈 줄"], ["이름 7개", "위, 붙임"],
  ["이름 10개", "아래, 빈 줄"], ["이름 11개", "아래, 붙임"], ["이름 12개", "위, 붙임"], ["이름 10개", "맨 위, 빈 줄"]] as const).map(([guide, place]) => ({ book, guide, place }))))(
  "delta 21 §62 · 페이블 20차 N1, 21차 M1: $book 우리 엑셀의 $place 자리에 「$guide」를 붙여 올리고 제안대로 저장하면 실제 위험이 모두 그대로 저장된다", async ({ book, guide, place }) => {
    const { info, table } = await parts(book);
    const { rows } = await saved(await rewrite(book, stack(arrange(info, table, guides[guide], place).all)));
    expect(rows.slice(0, wanted.length)).toEqual(wanted);
    // 위에 붙인 표는 저장되지 않는다.
    if (!place.startsWith("아래")) expect(rows).toHaveLength(wanted.length);
  });

it("delta 21 §62 · 모든 척도의 우리 엑셀 아래에 열한 칸 회사 표를 붙여 올려도 실제 위험이 모두 저장된다", async () => {
  for (const book of books) {
    const { info, table } = await parts(book);
    const { rows } = await saved(await rewrite(book, stack(arrange(info, table, guides["열한 칸 회사 표"], "아래, 빈 줄").all)));
    expect(rows.slice(0, wanted.length), book).toEqual(wanted);
  }
}, 60_000);

it("delta 21 §61 · 페이블 20차 N2: 우리 머리글 예시 바로 아래에 위험 열 이름이 다른 실제 표가 붙어 있으면 연결되는 칸이 많은 실제 표를 읽는다", async () => {
  const example: Table = { rows: [["작성 예", hazardName, "감소대책", "담당"], [null], ["예시", "예시 위험", "예시 대책", "예시 담당"]], merges: [1, 2, 3, 4].map(col => [col, 1, col, 2] as [number, number, number, number]) };
  for (const book of books) {
    const { info, table } = await parts(book);
    const { rows } = await saved(await rewrite(book, stack([info, example, renamed(table)])));
    expect(rows, book).toEqual(wanted);
  }
}, 60_000);
