// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, expect, it } from "vitest";
import live from "@/lib/risk-v0/first-time/library-review.json";
import { columns, defaults, fixture, workbook } from "./helpers/delta11";
import { draftCycle, restoreAssessment } from "./helpers/delta13-upload";
import { codesOf, ledger, title, typed, type Selection } from "./helpers/delta18-marks";
import { data, reviewed } from "./helpers/delta21-library";

// 고치기 전 판(99fb8b284)이 같은 줄에 적던 법령 칸. 조·항·호가 하나도 빠지지 않았는지 견주는 기준이다.
const before = JSON.parse(gunzipSync(readFileSync("tests/acceptance/fixtures/delta21-legal-before.json.gz")).toString("utf8")) as { texts: (string | null)[]; rows: Record<string, number> };
const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 12);
type Row = Selection & { process: string; hazard: string; legal: string };
const earlier = (row: Row) => before.texts[before.rows[hash(row.process, row.hazard)] ?? before.rows[hash(row.business, row.typeId, row.process, row.hazard)]];

const article = /(제\d+조(?:의\d+)?)/u;
/** 법 이름 · 조 · 항과 호 · 제목을 한 묶음씩 적은 목록. 「제98조제1항제1호」처럼 붙여 쓴 것도 같게 본다. */
const cite = (law: string, at: string, part: string, name: string) => [law, at, part.replace(/\s/gu, ""), name].join("|");
function oldRefs(text: string) {
  // 조회처 이름은 법 이름이 아니다(71항).
  return text.replaceAll("국가법령정보센터 ", "").replace(/^\(참고\) /u, "").split(" · ").filter(Boolean).map(part => {
    const [source, name = ""] = part.split(" — ");
    const at = article.exec(source);
    return at ? cite(source.slice(0, at.index).trim(), at[1], source.slice(at.index + at[1].length), name.trim()) : cite(source.trim(), "", "", name);
  });
}
const laws = (text: string) => text.replace(/^\(참고\) /u, "").split(" / ").filter(Boolean).map(part => {
  const at = article.exec(part);
  const law = at ? part.slice(0, at.index).trim() : part.trim();
  const articles = at ? part.slice(at.index).split(/, (?=제\d+조)/u).map(item => {
    const match = /^(제\d+조(?:의\d+)?)([^(]*)(?:\((.*)\))?$/u.exec(item);
    if (!match) throw Error("읽지 못한 법령 칸: " + text);
    return { at: match[1], parts: match[2].trim().split("·"), name: match[3] ?? "" };
  }) : [];
  return { law, articles };
});
const newRefs = (text: string) => laws(text).flatMap(({ law, articles }) => articles.length
  ? articles.flatMap(item => item.parts.map(part => cite(law, item.at, part, item.name))) : [cite(law, "", "", "")]);

/** 유형 하나의 모든 일을 고른 평가표. */
async function table(source: ReturnType<typeof ledger>, selection: Selection): Promise<Row[]> {
  const jobs = (await source.menu(selection))!.flatMap(codesOf), site = source.fresh();
  const id = String((await site.post("first-time", { answers: { ...selection, jobs, presence: {} }, defaults })).cycleId);
  return (await site.rows(id)).map(({ fields }) => ({ ...selection, process: fields.process, hazard: fields.hazard, legal: fields.legalRequirement ?? "" }));
}
/** 106항으로 숨긴 856개를 되돌린 평가표. 숨긴 일과 겹쳐 그쪽에 적혔던 줄을 찾는다. */
async function unhidden(selections: Selection[]) {
  const listed = new Set(JSON.parse(readFileSync("tests/acceptance/fixtures/delta21-hidden-jobs.json", "utf8")) as string[]);
  const hidden = live.hidden as Record<string, string[]>, original = { ...hidden }, source = ledger();
  try {
    for (const [key, codes] of Object.entries(original)) hidden[key] = codes.filter(code => !listed.has(key.replace("/", ":") + "|" + code));
    return (await Promise.all(selections.map(selection => table(source, selection)))).flat();
  } finally { Object.assign(hidden, original); }
}

let rows: Row[];
beforeAll(async () => {
  const source = ledger();
  rows = [];
  for (const selection of typed) rows.push(...await table(source, selection));
}, 180_000);
const where = (row: Row) => [title(row), row.process, row.hazard, row.legal].join(" · ");

it("delta 21 §70 · 모든 유형의 법령 칸에 앞서 적던 조·항·호와 제목이 하나도 빠지지 않고 더해지지도 않는다", async () => {
  const known = rows.filter(row => earlier(row) !== undefined);
  expect(known.length).toBeGreaterThan(0);
  const done = new Set(reviewed.map(title)), fresh = rows.filter(row => earlier(row) === undefined);
  // 주유소·수영장은 견줄 예전 판이 없는 새 유형이다. 문장은 delta15-fuel-pool-261226 이 정본과 견준다.
  const brandNew = new Set(["91001/fuel", "90716/pool"]);
  expect(fresh.filter(row => done.has(title(row)) && !brandNew.has(row.business + "/" + row.typeId)).length, "67·68·72항에서 새로 넣거나 고친 줄").toBeLessThan(100);
  // 87·88항이 채우거나 고치거나 더한 문장 말고는, 89항으로 합쳐져 다른 일로 옮겨 간 줄만 조금 있다.
  const supplied = new Set([...Object.values(data.fills).flatMap(row => row ? [row[0]] : []), ...Object.values(data.copies).map(row => row[0]),
    ...Object.values(data.adds).flatMap(jobs => Object.values(jobs).flat().map(row => row.hazard))]);
  const unexplained = fresh.filter(row => !done.has(title(row)) && !supplied.has(row.hazard));
  // 106항으로 일을 숨기면 그 일과 겹치던 줄이 남은 일로 옮겨 온다. 숨기기 전에도 같은 유형의 다른 일에 같은 문장·법령 칸으로 있어야 한다.
  const was = await unhidden(typed.filter(selection => unexplained.some(row => title(row) === title(selection))));
  const line = (row: Row) => [title(row), row.hazard, row.legal].join("\n");
  const jobsBefore = new Map<string, string[]>();
  for (const row of was) jobsBefore.set(line(row), [...jobsBefore.get(line(row)) ?? [], row.process]);
  const moved = unexplained.filter(row => jobsBefore.has(line(row)) && !jobsBefore.get(line(row))!.includes(row.process));
  expect(unexplained.length - moved.length, "검수하지 않은 유형에서 자료로 설명되지 않는 줄").toBeLessThan(100);
  expect(known.filter(row => JSON.stringify([...new Set(newRefs(row.legal))].sort()) !== JSON.stringify([...new Set(oldRefs(earlier(row) ?? ""))].sort())).map(where)).toEqual([]);
});

it("delta 21 §70 · 모든 유형의 법령 칸에 같은 법 이름은 한 번만 나온다", () => {
  expect(rows.filter(row => { const names = laws(row.legal).map(item => item.law); return new Set(names).size < names.length || names.some(name => row.legal.split(name + " 제").length > 2); }).map(where)).toEqual([]);
});

it("delta 21 §70 · 같은 조의 항·호는 한 자리에 모은다", () => {
  expect(rows.filter(row => laws(row.legal).some(({ articles }) => new Set(articles.map(item => item.at)).size < articles.length)).map(where)).toEqual([]);
  expect(rows.some(row => /제\d+[항호]·제\d+/u.test(row.legal)), "항·호를 모은 줄").toBe(true);
});

it.each([{ business: "91002", typeId: "korean" }, { business: "90101", typeId: "office" }])("delta 21 §70 · $typeId 엑셀의 법령 칸은 평가표와 같고 다시 올려도 값이 같다", async selection => {
  const f = fixture(), jobs = ((await f.post("first-time-jobs", selection, 200)).jobs as { id: string; label: string; codes?: string[] }[]).flatMap(codesOf);
  const id = String((await f.post("first-time", { answers: { ...selection, jobs, presence: {} }, defaults })).cycleId);
  const saved = await f.rows(id), bytes = await f.exportBytes(id);
  const read = (items: { fields: Record<string, string> }[]) => items.map(({ fields }) => [fields.hazard, fields.legalRequirement ?? ""]);
  const table = columns(await workbook(bytes));
  const column = [...table.header.keys()].find(name => /법령|법적/u.test(name));
  expect(column, "법령 열").toBeDefined();
  expect(table.rows.map(row => [row["위험한 상황과 결과"], row[column!]]).sort()).toEqual(read(saved).sort());
  expect(saved.filter(row => row.fields.legalRequirement).length).toBeGreaterThanOrEqual(5);
  const again = await restoreAssessment(f, await draftCycle(f, "QA 다시 올리기"), bytes);
  expect(read(again.rows).sort()).toEqual(read(saved).sort());
});
