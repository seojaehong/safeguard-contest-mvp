// @vitest-environment node
// delta_21 113항. 한 시트에 우리 평가표를 둘 이상 붙인 실제 xlsx 를 올려 저장한다.
import { appendFileSync } from "node:fs";
import { beforeAll, expect, it, vi } from "vitest";
import { blank, drop, guides, hazardName, leaf, stack, type Table } from "./helpers/delta21-own-book";
import { type Book, data, issue, kinds, outside, put, send } from "./helpers/delta21-stack";

/** 켜면 배포 전 판(b85723db5)의 서식으로 엑셀을 만든다. */
const old = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/risk-v0/workbook-spec", async original => {
  const now = await original<typeof import("@/lib/risk-v0/workbook-spec")>(), before = await import("./helpers/main-workbook-spec");
  return { ...now, buildV0WorkbookSpec: (...args: Parameters<typeof now.buildV0WorkbookSpec>) => old.on ? before.buildV0WorkbookSpec(args[0], args[1] as never) : now.buildV0WorkbookSpec(...args) };
});

const names = Object.keys(kinds), books: Record<string, { up: Book; down: Book }> = {};
const oldNames = ["옛 3단계", "옛 3단계 점수 열 없음", "옛 3×3"];
const without = (table: Table, drop: string[]): Table => ({ merges: [], rows: table.rows.map(row => row.filter((_, i) => !drop.includes(String(table.rows[0][i])))) });
beforeAll(async () => {
  for (const name of names) books[name] = { up: await issue(kinds[name], "위 "), down: await issue(kinds[name], "아래 ") };
  old.on = true;
  const pair = async (name: string) => ({ up: await issue(kinds[name], "위 "), down: await issue(kinds[name], "아래 ") });
  books[oldNames[0]] = await pair("three_level_v1 모든 열");
  books[oldNames[2]] = await pair("kosha_3x3_v1 모든 열");
  old.on = false;
  const slim = (book: Book) => ({ ...book, table: without(book.table, ["가능성(빈도)", "중대성(강도)"]) });
  books[oldNames[1]] = { up: slim(books[oldNames[0]].up), down: slim(books[oldNames[0]].down) };
});

/** 만든 표의 머리글. 두 줄이면 아랫줄까지. 옛 서식은 한 줄이다. */
const header = ({ table }: Book) => JSON.stringify(table.rows.slice(0, table.merges.length ? 2 : 1).map(row => row.slice(0, row.findLastIndex(cell => cell !== null) + 1)));
const alone = new Map<string, Promise<Awaited<ReturnType<typeof send>>>>();
function single(name: string, part: "up" | "down") {
  const key = name + part, { bytes, info, table } = books[name][part];
  if (!alone.has(key)) alone.set(key, put(bytes, stack([info, table])).then(file => send(file, null)));
  return alone.get(key)!;
}
/** 위아래로 붙여 저장하고 명세와 다른 점을 돌려준다. */
async function join(upper: string, lower: string, change: { up?: (table: Table) => Table; down?: (table: Table) => Table; mark?: string } = {}) {
  const own = (table: Table) => table, up = { ...books[upper].up, table: (change.up ?? own)(books[upper].up.table) }, down = { ...books[lower].down, table: (change.down ?? own)(books[lower].down.table) }, whole = stack([up.info, up.table, blank, down.table]);
  const sent = await send(await put(up.bytes, whole), null), same = header(up) === header(down);
  const want = same ? { status: 201, bindings: 1, rows: [...(await single(upper, "up")).rows, ...(await single(lower, "down")).rows] } : { status: 400, bindings: 0, rows: [], at: whole.starts[3], split: true };
  const got = same ? { status: sent.status, bindings: sent.bindings, rows: data(sent) }
    : { status: sent.status, bindings: sent.bindings, rows: sent.rows, at: Number(sent.message.match(/(\d+)행부터/u)?.[1]), split: /나눠 올려/u.test(sent.message) };
  const right = JSON.stringify(got) === JSON.stringify(want);
  if (process.env.QA_STACK_LOG) appendFileSync(process.env.QA_STACK_LOG, [upper, lower, change.mark ?? "", same ? "같은 머리글" : "다른 머리글", right ? "맞음" : "틀림", sent.status, sent.rows.length, same ? JSON.stringify(data(sent).at(-1)?.scale) : ""].join("\t") + "\n");
  return right ? [] : [{ upper, lower, mark: change.mark, same, status: got.status, rows: got.rows.length, message: sent.message }];
}

it.each(names)("delta 21 §113 · 「%s」 아래에 23종을 하나씩 붙이면 머리글이 다르면 막고, 같으면 두 표의 값이 모두 저장된다", async upper => {
  const wrong = [];
  for (const lower of names) wrong.push(...await join(upper, lower));
  expect(wrong).toEqual([]);
});

it.each(["three_level_v1 짧은 서식", "three_level_v1 모든 열", "kosha_3x3_v1 짧은 서식", "checklist_v1 짧은 서식"])(
  "delta 21 §113 · 배포 전 한 줄 머리글 표와 「%s」를 섞으면 어느 쪽이 위든 저장하지 않는다", async name => {
    const wrong = [];
    for (const was of oldNames) wrong.push(...await join(was, name), ...await join(name, was));
    expect(wrong).toEqual([]);
  });
it("delta 21 §113 · 배포 전 표끼리는 머리글이 같으면 저장하고 다르면 막는다", async () => {
  expect(header(books[oldNames[0]].up)).not.toBe(header(books[oldNames[1]].up));
  const wrong = [];
  for (const upper of oldNames) for (const lower of oldNames) wrong.push(...await join(upper, lower));
  expect(wrong).toEqual([]);
});

it("delta 21 §113 · 위 표가 서른 줄이 넘어 아래 머리글이 멀리 있어도 막는다", async () => {
  const [short, all, grid, check] = ["three_level_v1 짧은 서식", "three_level_v1 모든 열", "kosha_3x3_v1 짧은 서식", "checklist_v1 짧은 서식"], got = [], want = [];
  for (const [upper, lower] of [[short, all], [all, short], [short, grid], [grid, short], [short, check], [check, short]]) {
    const { up } = books[upper], long = { ...up.table, rows: [...up.table.rows, ...Array.from({ length: 30 }, () => up.table.rows[2])] };
    const whole = stack([up.info, long, blank, books[lower].down.table]), sent = await send(await put(up.bytes, whole), null);
    got.push([upper, lower, sent.status, sent.rows.length, sent.message.split("행")[0]]);
    want.push([upper, lower, 400, 0, String(whole.starts[3])]);
  }
  expect(got).toEqual(want);
});

it("delta 21 §113 · 받은 엑셀을 하나만 올리면 23종과 배포 전 판 모두 그대로 저장된다", async () => {
  for (const name of [...names, ...oldNames]) for (const file of [oldNames.includes(name) && name.includes("없음") ? await put(books[name].up.bytes, stack([books[name].up.info, books[name].up.table])) : books[name].up.bytes]) {
    const sent = await send(file, books[name].up.scale);
    expect([name, sent.status, sent.message]).toEqual([name, 201, ""]);
    expect(sent.rows.map(row => [row.fields.hazard, row.fields.controlMeasure, row.fields.currentControls]), name).toEqual([["위 발을 다친다", "손잡이", "안전화"], ["위 허리를 다친다", "손잡이", "안전화"]]);
  }
});

it.each(["three_level_v1 짧은 서식", "checklist_v1 모든 열", "kosha_3x3_v1 모든 열", ...oldNames])("delta 21 §113 · 「%s」의 위나 아래에 참고표를 붙여도 막지 않고 본표의 줄이 모두 저장된다", async name => {
  const { bytes, info, table } = books[name].up, own = (await single(name, "up")).rows, wrong = [];
  for (const [guide, extra] of Object.entries(guides)) for (const [place, parts] of Object.entries({ 위: [extra, blank, info, table], 아래: [info, table, blank, extra] })) {
    const sent = await send(await put(bytes, stack(parts)), null);
    if (sent.status !== 201 || JSON.stringify(sent.rows.slice(0, own.length)) !== JSON.stringify(own)) wrong.push({ guide, place, status: sent.status, message: sent.message });
  }
  expect(wrong).toEqual([]);
});

it.each(["three_level_v1 짧은 서식", "kosha_3x3_v1 짧은 서식", "옛 3×3"])("delta 21 §113 · 「%s」의 제목 줄을 지워 1행부터 시작해도 같은 표를 되풀이하면 저장된다", async name => {
  const { up, down } = books[name], sent = await send(await put(up.bytes, stack([up.table, blank, down.table])), null);
  expect([sent.status, sent.message]).toEqual([201, ""]);
  expect(data(sent)).toEqual([...(await single(name, "up")).rows, ...(await single(name, "down")).rows]);
});

it.each(["three_level_v1 짧은 서식", "checklist_v1 짧은 서식", "옛 3단계"])("delta 21 §113 · 「%s」의 자료가 열 이름을 닮아도 표 하나로 저장된다", async name => {
  const { bytes, info, table } = books[name].up, top = table.merges.length ? 2 : 1, at = (header: string) => table.rows.slice(0, top).map(row => row.indexOf(header)).find(i => i >= 0)!;
  const measure = oldNames.includes(name) ? "감소대책" : "개선대책";
  expect(at(measure)).toBeDefined();
  const like = (values: Record<string, string>) => { const row = [...table.rows[top]]; for (const [name, value] of Object.entries(values)) row[at(name)] = value; return row; };
  const rows = [like({ 공정: "공정", 작업: "작업", [hazardName]: "위험요인", [measure]: "감소대책", "현재 안전조치": "현재 안전조치" }),
    like({ 공정: "현재 위험성 점검", 작업: "개선 계획 수립", [hazardName]: "현재 위험성" }), like({ 공정: "개선 계획", 작업: "허용 여부", [hazardName]: "위험한 상황과 결과를 적지 않음", [measure]: "등급(참고)" })];
  const sent = await send(await put(bytes, stack([info, { ...table, rows: [...table.rows.slice(0, top), ...rows] }])), null);
  expect([sent.status, sent.message]).toEqual([201, ""]);
  expect(sent.rows.map(row => row.fields.hazard)).toEqual(["위험요인", "현재 위험성", "위험한 상황과 결과를 적지 않음"]);
});

/** 열 하나를 지운다. 옛 한 줄 머리글은 병합이 없다. */
const cut = (header: string) => (table: Table): Table => {
  if (table.merges.length) return drop(table, header);
  const at = table.rows[0].indexOf(header);
  expect(at, header).toBeGreaterThanOrEqual(0);
  return { ...table, rows: table.rows.map(row => row.filter((_, i) => i !== at)) };
};
/** 한 시트에 넣은 우리 표의 줄은 표를 따로 올렸을 때와 값까지 같아야 한다. 아니면 400, 저장 0줄이어야 한다. */
async function lossless(up: Book, down: Book, whole: Table, mark: string) {
  const sent = await send(await put(up.bytes, whole), null), want: unknown[] = [];
  let state = sent.status === 400 && !sent.rows.length && !sent.bindings && /나눠 올려/u.test(sent.message) ? "막음" : "틀림";
  if (sent.status === 201) {
    for (const { bytes, info, table } of [up, down]) want.push(...data(await send(await put(bytes, stack([info, table])), null)));
    if (want.length === 4 && JSON.stringify(data(sent)) === JSON.stringify(want)) state = "저장";
  }
  if (process.env.QA_STACK_LOG) appendFileSync(process.env.QA_STACK_LOG, [mark, state, sent.status, sent.rows.length, sent.message].join("\t") + "\n");
  return { mark, state, status: sent.status, rows: state === "틀림" ? JSON.stringify(sent.rows).slice(0, 600) : "" };
}

// QA_FULL 을 켜면 23종과 옛 표 3종을 모두 본다.
const full = !!process.env.QA_FULL, everyKind = [...names, ...oldNames];
const some = full ? everyKind : ["three_level_v1 짧은 서식", "three_level_v1 모든 열", "kosha_3x3_v1 짧은 서식", "checklist_v1 짧은 서식", "옛 3단계", "옛 3×3"];
it.each(some.flatMap(upper => ["위", "아래", "둘 다"].map(where => ({ upper, where }))))(
  "delta 21 §113 · 「$upper」 아래에 붙인 표에서 「번호」 열을 $where 지우면 구성이 다르면 막고, 같으면 값이 모두 저장된다", async ({ upper, where }) => {
    const wrong = [], off = cut("번호");
    for (const lower of some) wrong.push(...await join(upper, lower, { up: where === "아래" ? undefined : off, down: where === "위" ? undefined : off, mark: "번호 없음 " + where }));
    expect(wrong).toEqual([]);
  });

it.each(full ? everyKind : ["three_level_v1 짧은 서식", "kosha_3x3_v1 모든 열", "옛 3×3"])("delta 21 §113 · 같은 「%s」 가운데 한쪽에서 어느 열을 지워도 줄이 빠지거나 값이 다른 칸에 들어가지 않는다", async name => {
  const { up, down } = books[name], wrong = [];
  for (const header of up.table.merges.length ? leaf(up.table) : up.table.rows[0]) {
    // 위험 칸이나 담당·예정일이 없으면 113항의 우리 머리글이 아니다.
    if (!header || [hazardName, "담당", "예정일", oldNames.includes(name) ? "허용 여부" : "허용 가능 여부", "척도 등급(참고)"].includes(String(header))) continue;
    const off = cut(String(header)), less = { up: { ...up, table: off(up.table) }, down: { ...down, table: off(down.table) } };
    for (const [place, a, b] of [["위", less.up, down], ["아래", up, less.down]] as const) {
      const got = await lossless(a, b, stack([a.info, a.table, blank, b.table]), [name, header, place].join(" · "));
      if (got.state === "틀림") wrong.push(got);
    }
  }
  expect(wrong).toEqual([]);
});

const same = full ? everyKind : ["three_level_v1 짧은 서식", "kosha_3x3_v1 모든 열", "옛 3×3"];
/** 표 오른쪽에 한 칸 띄우고 적은 글. 머리글 첫 줄부터 놓는다. */
const beside = (table: Table, note: (string | null)[][]): Table => {
  const width = Math.max(...table.rows.map(row => row.length));
  return { ...table, rows: table.rows.map((row, r) => [...row, ...Array<null>(width - row.length).fill(null), null, ...note[r] ?? []]) };
};
const signs: Record<string, (string | null)[][]> = { "결재": [["결재"]], "결재·담당·검토·승인": [["결재", "담당", "검토", "승인"]], "아랫줄까지 쓴 결재란": [["결재", "담당", "승인"], [null, "김반장", "박소장"]],
  "판정 기준표": [["점수", "등급", "허용 여부"], ["1~2", "낮음", "허용"], ["3~4", "보통", "불가"]] };
it.each(same.flatMap(name => Object.keys(signs).flatMap(sign => ["위", "아래"].map(place => ({ name, sign, place })))))(
  "delta 21 §113 · 같은 「$name」 두 표 가운데 $place 표 옆에만 「$sign」이 있어도 값이 모두 저장된다", async ({ name, sign, place }) => {
    const { up, down } = books[name], top = place === "위" ? beside(up.table, signs[sign]) : up.table, low = place === "아래" ? beside(down.table, signs[sign]) : down.table;
    // 한 줄 머리글에서는 결재란의 아랫줄이 첫 자료 줄이라, 하나만 올려도 「담당」 열로 읽는다. 하나만 올린 값과 견준다.
    const one = name.startsWith("옛"), got = await lossless(one ? { ...up, table: top } : up, one ? { ...down, table: low } : down, stack([up.info, top, blank, low]), [name, sign, place].join(" · "));
    // 옛 3×3 은 아래 표 옆 결재란의 낱말이 더 많아 아래 머리글이 본표로 골라진다. 위 표가 빠지므로 막는다.
    if (full) expect(["저장", "막음"], JSON.stringify(got)).toContain(got.state);
    else expect(got.state, JSON.stringify(got)).toBe(name === "옛 3×3" && place === "아래" && sign !== "결재" ? "막음" : "저장");
  });

it.each(same)("delta 21 §113 · 「%s」 아래에 병합을 풀고 값만 붙인 같은 표는 저장하고, 다른 표는 막는다", async name => {
  const { up, down } = books[name], loose = (table: Table): Table => ({ ...table, merges: [] });
  const sent = await send(await put(up.bytes, stack([up.info, up.table, blank, loose(down.table)])), null);
  expect([sent.status, sent.message]).toEqual([201, ""]);
  expect(data(sent)).toEqual([...(await single(name, "up")).rows, ...(await single(name, "down")).rows]);
  const other = await send(await put(up.bytes, stack([up.info, up.table, blank, loose(books["체크리스트 공정만"].down.table)])), null);
  expect([other.status, other.rows.length]).toEqual([400, 0]);
});

it.each(["three_level_v1 짧은 서식", "옛 3×3"])("delta 21 §113 · 1행부터 시작하고 이름이 같은 열이 둘인 「%s」을 되풀이해도 저장한다", async name => {
  const { up, down } = books[name], memo = (table: Table): Table => ({ ...table, rows: table.rows.map((row, r) => r ? [...row] : [...row, ...Array<null>(Math.max(...table.rows.map(one => one.length)) - row.length).fill(null), "비고", "비고"]) });
  const sent = await send(await put(up.bytes, stack([memo(up.table), blank, memo(down.table)])), null);
  expect([sent.status, sent.message]).toEqual([201, ""]);
  expect(data(sent)).toEqual([...(await single(name, "up")).rows, ...(await single(name, "down")).rows]);
});

it.each(same)("delta 21 §113 · 「%s」의 위나 아래에 「위험한 상황과 결과」와 「등급(참고)」이 있는 작성 예를 붙이거나, 자료에 묶음 이름을 그대로 적어도 저장한다", async name => {
  const { bytes, info, table } = books[name].up, own = (await single(name, "up")).rows;
  const example: Table = { rows: [["작성 예", hazardName, "등급(참고)", "감소대책"], ["예시", "예시 위험", "중", "예시 대책"]], merges: [] };
  // 119항. 「허용 여부」까지 있는 작성 예와 판정 기준표도 우리 표가 아니다.
  const allowed: Table = { rows: [["작성 예", hazardName, "등급(참고)", "허용 여부", "감소대책"], ["예시", "예시 위험", "중", "불가", "예시 대책"]], merges: [] };
  const criteria: Table = { rows: [["점수", "등급", "허용 여부"], ["1~2", "낮음", "허용"], ["3~4", "보통", "불가"]], merges: [] };
  for (const parts of [example, allowed, criteria].flatMap(extra => [[extra, blank, info, table], [info, table, blank, extra]])) {
    const sent = await send(await put(bytes, stack(parts)), null);
    expect([sent.status, sent.message]).toEqual([201, ""]);
    expect(sent.rows.slice(0, own.length)).toEqual(own);
  }
  const top = table.merges.length ? 2 : 1, column = (text: string) => table.rows.slice(0, top).reverse().map(row => row.indexOf(text)).find(i => i >= 0)!;
  const literal = [...table.rows[top]];
  literal[column("공정")] = "현재 위험성"; literal[column("작업")] = "개선 계획"; literal[column("현재 안전조치")] = "등급(참고)";
  const sent = await send(await put(bytes, stack([info, { ...table, rows: [...table.rows, literal] }])), null);
  expect([sent.status, sent.message]).toEqual([201, ""]);
  expect(sent.rows.map(row => row.fields.process)).toEqual(["포장", "포장", "현재 위험성"]);
});

// 바깥 서식. 우리 묶음 이름이나 열 이름이 일부 같은 것을 고루 넣었다.
const two: Table = { rows: [["공정", "위험요인", "현재 위험성", null, "감소대책", "개선 계획", null], [null, null, "가능성", "중대성", null, "담당자", "예정일"], ["배선", "감전", 2, 3, "차단기 점검", "김반장", "2027-01-07"], ["용접", "화상", 1, 3, "보호구", "이반장", "2027-01-08"]],
  merges: [[1, 1, 1, 2], [2, 1, 2, 2], [3, 1, 4, 1], [5, 1, 5, 2], [6, 1, 7, 1]] };
const plain: Table = { rows: [["공정", "작업", "위험요인", "위험성", "감소대책", "담당자"], ["배선", "점검", "감전", "중", "차단기 점검", "김반장"], ["용접", "절단", "화상", "상", "보호구", "이반장"]], merges: [] };
const formats: Record<string, Table[]> = {
  "한 줄 머리글": [plain], "제목과 결재란 아래 한 줄 머리글": [{ rows: [["2026년 위험성평가"], ["결재", "담당", "검토"], []], merges: [] }, plain],
  "공정마다 되풀이한 한 줄 머리글": [plain, blank, plain], "「현재 위험성」과 「개선 계획」이 있는 두 줄 머리글": [two], "제목 아래 두 줄 머리글을 되풀이": [{ rows: [["위험성평가표"]], merges: [] }, two, blank, two],
  "「위험한 상황과 결과」와 「등급(참고)」이 있는 한 줄 머리글": [{ rows: [["공정", hazardName, "등급(참고)", "감소대책"], ["배선", "감전", "중", "차단기 점검"], ["용접", "화상", "상", "보호구"]], merges: [] }],
  "묶음 이름이 열 이름인 한 줄 머리글을 되풀이": [0, 1].flatMap(() => [{ rows: [["공정", hazardName, "현재 위험성", "감소대책", "개선 계획"], ["배선", "감전", "중", "차단기 점검", "1월"], ["용접", "화상", "상", "보호구", "2월"]], merges: [] }, blank]),
  "우리 이름이 없는 다른 표를 아래에": [plain, blank, { rows: [["점검일", "점검자", "결과"], ["2026-12-01", "박반장", "양호"]], merges: [] }],
};
it.each(Object.entries(formats))("delta 21 §113 · 바깥 서식 「%s」는 막지 않고 위험이 모두 저장된다", async (name, parts) => {
  const sent = await send(await outside(stack(parts)), null, "공정평가표");
  expect([sent.status, sent.message]).toEqual([201, ""]);
  const got = sent.rows.map(row => [row.fields.process, row.fields.hazard, row.fields.controlMeasure]);
  const one = [["배선", "감전", "차단기 점검"], ["용접", "화상", "보호구"]];
  for (const row of name.includes("되풀이") ? [...one, ...one] : one) expect(got).toContainEqual(row);
  expect(got.filter(row => row[1] === "감전")).toHaveLength(name.includes("되풀이") ? 2 : 1);
});
