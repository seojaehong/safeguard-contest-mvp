// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { beforeAll, expect, it } from "vitest";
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

let rows: Row[];
beforeAll(async () => {
  const source = ledger();
  rows = [];
  for (const selection of typed) {
    const jobs = (await source.menu(selection))!.flatMap(codesOf), site = source.fresh();
    const id = String((await site.post("first-time", { answers: { ...selection, jobs, presence: {} }, defaults })).cycleId);
    for (const { fields } of await site.rows(id)) rows.push({ ...selection, process: fields.process, hazard: fields.hazard, legal: fields.legalRequirement ?? "" });
  }
}, 180_000);
const where = (row: Row) => [title(row), row.process, row.hazard, row.legal].join(" · ");

it("delta 21 §70 · 모든 유형의 법령 칸에 앞서 적던 조·항·호와 제목이 하나도 빠지지 않고 더해지지도 않는다", () => {
  const known = rows.filter(row => earlier(row) !== undefined);
  expect(known.length).toBeGreaterThan(0);
  const done = new Set(reviewed.map(title)), fresh = rows.filter(row => earlier(row) === undefined);
  expect(fresh.filter(row => done.has(title(row))).length, "67·68·72항에서 새로 넣거나 고친 줄").toBeLessThan(100);
  // 87·88항이 채우거나 고치거나 더한 문장 말고는, 89항으로 합쳐져 다른 일로 옮겨 간 줄만 조금 있다.
  const supplied = new Set([...Object.values(data.fills).flatMap(row => row ? [row[0]] : []), ...Object.values(data.copies).map(row => row[0]),
    ...Object.values(data.adds).flatMap(jobs => Object.values(jobs).flat().map(row => row.hazard))]);
  expect(fresh.filter(row => !done.has(title(row)) && !supplied.has(row.hazard)).length, "검수하지 않은 유형에서 자료로 설명되지 않는 줄").toBeLessThan(100);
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
