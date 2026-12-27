// @vitest-environment node
// delta_21 113항. 한 시트에 우리 평가표를 둘 이상 붙인 실제 xlsx 를 올려 저장한다.
import { appendFileSync } from "node:fs";
import { beforeAll, expect, it, vi } from "vitest";
import { blank, guides, hazardName, stack, type Table } from "./helpers/delta21-own-book";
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
async function join(upper: string, lower: string) {
  const { up } = books[upper], { down } = books[lower], whole = stack([up.info, up.table, blank, down.table]);
  const sent = await send(await put(up.bytes, whole), null), same = header(up) === header(down);
  const want = same ? { status: 201, bindings: 1, rows: [...(await single(upper, "up")).rows, ...(await single(lower, "down")).rows] } : { status: 400, bindings: 0, rows: [], at: whole.starts[3], split: true };
  const got = same ? { status: sent.status, bindings: sent.bindings, rows: data(sent) }
    : { status: sent.status, bindings: sent.bindings, rows: sent.rows, at: Number(sent.message.match(/(\d+)행부터/u)?.[1]), split: /나눠 올려/u.test(sent.message) };
  const right = JSON.stringify(got) === JSON.stringify(want);
  if (process.env.QA_STACK_LOG) appendFileSync(process.env.QA_STACK_LOG, [upper, lower, same ? "같은 머리글" : "다른 머리글", right ? "맞음" : "틀림", sent.status, sent.rows.length, same ? JSON.stringify(data(sent).at(-1)?.scale) : ""].join("\t") + "\n");
  return right ? [] : [{ upper, lower, same, status: got.status, rows: got.rows.length, message: sent.message }];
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
  const like = (values: Record<string, string>) => { const row = [...table.rows[top]]; for (const [name, value] of Object.entries(values)) row[at(name)] = value; return row; };
  const rows = [like({ 공정: "공정", 작업: "작업", [hazardName]: "위험요인", 감소대책: "감소대책", "현재 안전조치": "현재 안전조치" }),
    like({ 공정: "현재 위험성 점검", 작업: "개선 계획 수립", [hazardName]: "현재 위험성" }), like({ 공정: "개선 계획", 작업: "허용 여부", [hazardName]: "위험한 상황과 결과를 적지 않음", 감소대책: "등급(참고)" })];
  const sent = await send(await put(bytes, stack([info, { ...table, rows: [...table.rows.slice(0, top), ...rows] }])), null);
  expect([sent.status, sent.message]).toEqual([201, ""]);
  expect(sent.rows.map(row => row.fields.hazard)).toEqual(["위험요인", "현재 위험성", "위험한 상황과 결과를 적지 않음"]);
});

// 바깥 서식. 우리 묶음 이름이나 열 이름이 일부 같은 것을 고루 넣었다.
const two: Table = { rows: [["공정", "위험요인", "현재 위험성", null, "감소대책", "개선 계획", null], [null, null, "가능성", "중대성", null, "담당자", "예정일"], ["배선", "감전", 2, 3, "차단기 점검", "김반장", "2027-01-07"], ["용접", "화상", 1, 3, "보호구", "이반장", "2027-01-08"]],
  merges: [[1, 1, 1, 2], [2, 1, 2, 2], [3, 1, 4, 1], [5, 1, 5, 2], [6, 1, 7, 1]] };
const plain: Table = { rows: [["공정", "작업", "위험요인", "위험성", "감소대책", "담당자"], ["배선", "점검", "감전", "중", "차단기 점검", "김반장"], ["용접", "절단", "화상", "상", "보호구", "이반장"]], merges: [] };
const formats: Record<string, Table[]> = {
  "한 줄 머리글": [plain], "제목과 결재란 아래 한 줄 머리글": [{ rows: [["2026년 위험성평가"], ["결재", "담당", "검토"], []], merges: [] }, plain],
  "공정마다 되풀이한 한 줄 머리글": [plain, blank, plain], "「현재 위험성」과 「개선 계획」이 있는 두 줄 머리글": [two], "제목 아래 두 줄 머리글을 되풀이": [{ rows: [["위험성평가표"]], merges: [] }, two, blank, two],
  "「위험한 상황과 결과」와 「등급(참고)」이 있는 한 줄 머리글": [{ rows: [["공정", hazardName, "등급(참고)", "감소대책"], ["배선", "감전", "중", "차단기 점검"], ["용접", "화상", "상", "보호구"]], merges: [] }],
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
