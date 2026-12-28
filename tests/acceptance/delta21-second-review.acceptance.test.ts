// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { legalText } from "@/lib/risk-v0/first-time/draft";
import { columns, defaults, workbook } from "./helpers/delta11";
import { codesOf, ledger, nameOf, typed, type Option, type Selection } from "./helpers/delta18-marks";
import { finalChanges, plain } from "./helpers/use-changes";
import stage6 from "./fixtures/delta21-stage6.json";

type Kind = "새로 넣음" | "대책 바꿈" | "수준 바꿈" | "문장 바꿈" | "자리 옮김";
// 72~74항의 정확한 목록(fill/c29_changes.json). 78·79항이 다시 바꾼 줄은 새 모습으로 견준다. 「수준 바꿈」은 여섯째 칸이 앞 수준이다.
const changes = finalChanges(1), third = finalChanges(2), fourth = finalChanges(3), fifth = finalChanges(4), sixth = finalChanges(5), seventh = finalChanges(6), eighth = finalChanges(7);
const use = JSON.parse(readFileSync("evaluation/use261225/changes.json", "utf8")) as Record<"addRows" | "levels", { industry: string; typeId: string; label: string; hazard: string; measure: string; level: string; initial: boolean }[]>;
const listed = (kind: Kind, from = changes) => from.filter(change => change[1] === kind);
type Saved = { job: string; hazard: string; measure: string; level: string; harm: string };
type Site = Selection & { menu: Option[]; first: Saved[]; all: Saved[] };
let sites: Site[];

beforeAll(async () => {
  const source = ledger(), wanted = new Set([...changes, ...third, ...fourth, ...fifth, ...sixth, ...seventh, ...eighth].map(([typeId]) => plain(typeId)));
  sites = [];
  for (const selection of typed.filter(item => wanted.has(item.typeId!))) {
    const menu = (await source.menu(selection))!;
    const read = async (options: Option[]) => {
      if (!options.length) return [];
      const site = source.fresh();
      const id = String((await site.post("first-time", { answers: { ...selection, jobs: options.flatMap(codesOf), presence: {} }, defaults })).cycleId);
      return (await site.rows(id)).map(({ fields, scale }) => ({ job: fields.process, hazard: fields.hazard, measure: fields.controlMeasure ?? "", level: String(scale?.riskLevel ?? ""), harm: fields.accidentType ?? "" }));
    };
    sites.push({ ...selection, menu, first: await read(menu.filter(option => option.initial)), all: await read(menu) });
  }
}, 240_000);
/** 목록은 유형 이름만 적었다(겹치면 「유형@업종」). 이름이 여러 업종에 있으면 승인 기록의 업종 번호를 따른다. */
const recorded = [...use.addRows, ...use.levels, ...JSON.parse(readFileSync("evaluation/kosha261224/revisions.json", "utf8")) as { industry: string; typeId: string; hazard: string }[]];
const siteOf = (name: string, hazard: string) => {
  const [typeId, code] = name.split("@");
  const same = sites.filter(site => site.typeId === typeId && (!code || site.business === code));
  const codes = new Set(recorded.filter(row => row.typeId === typeId && row.hazard === hazard).map(row => row.industry));
  const found = same.length === 1 ? same : same.filter(site => codes.has(site.business));
  expect(found, name + " · " + hazard).toHaveLength(1);
  return found[0];
};

it("delta 21 §72 · 새로 넣은 큰 사고 위험 28줄이 그 일에 대책·수준까지 한 번씩 나온다", () => {
  const added = listed("새로 넣음");
  expect(added).toHaveLength(28);
  for (const [typeId, , job, , hazard, , measure, level] of added) {
    const site = siteOf(typeId, hazard), initial = use.addRows.find(row => row.typeId === site.typeId && row.hazard === hazard)?.initial;
    expect.soft(site.all.filter(row => row.hazard === hazard).map(({ job, measure, level }) => ({ job, measure, level })), typeId + " · " + hazard).toEqual([{ job, measure, level }]);
    expect.soft(site.first.filter(row => row.hazard === hazard).length, typeId + " · 처음부터 · " + hazard).toBe(initial ? 1 : 0);
    expect.soft(site.menu.filter(option => nameOf(option) === job).map(option => option.initial), typeId + " · " + job).toContain(initial);
  }
});

it("delta 21 §72 · 화구를 쓰는 음식점은 유형마다 가스 누출 폭발이 처음 제안에 있다", async () => {
  const source = ledger();
  // 피자·분식·술집은 앞서 있던 「샌 가스에 불이 붙는다」·「가스를 틀어 폭발」 문장을 그대로 쓴다.
  const kitchens = typed.filter(item => ["korean", "chinese", "sides", "chicken", "burger", "sushi", "bakery", "delivery", "pizza", "snacks", "pub"].includes(item.typeId!));
  expect(kitchens).toHaveLength(11);
  for (const selection of kitchens) {
    const rows = await source.preview(selection, (await source.menu(selection))!.filter(option => option.initial));
    expect.soft(rows.filter(row => /가스/u.test(row.hazard) && /폭발|가스에 불이 붙/u.test(row.hazard)).length, selection.typeId).toBeGreaterThanOrEqual(1);
  }
});

it("delta 21 §73 · 목록의 121줄은 새 수준으로 나온다", () => {
  const raised = listed("수준 바꿈");
  expect(raised).toHaveLength(121);
  for (const [typeId, , job, , hazard, before, , level] of raised) {
    expect.soft(["하", "중"], hazard).toContain(before);
    expect.soft(siteOf(typeId, hazard).all.filter(row => row.hazard === hazard).map(row => [row.job, row.level]), typeId + " · " + hazard).toEqual([[job, level]]);
  }
});

it("delta 21 §74 · 바꾼 대책 10줄은 새 대책만 나온다", () => {
  const changed = listed("대책 바꿈");
  expect(changed).toHaveLength(10);
  for (const [typeId, , job, , hazard, before, after] of changed) {
    const rows = siteOf(typeId, hazard).all.filter(row => row.hazard === hazard);
    expect.soft(rows.map(row => [row.job, row.measure]), typeId + " · " + hazard).toEqual([[job, after]]);
    expect.soft(rows.some(row => row.measure === before)).toBe(false);
  }
});

it("delta 21 §72·73 · 승인 기록의 새 줄과 수준이 목록과 같다", () => {
  const sort = (rows: unknown[][]) => rows.map(row => JSON.stringify(row)).sort();
  const hazards = new Set(listed("새로 넣음").map(row => plain(row[0]) + row[4]));
  expect(sort(use.addRows.filter(row => hazards.has(row.typeId + row.hazard)).map(row => [row.typeId, row.label, row.hazard, row.measure, row.level])))
    .toEqual(sort(listed("새로 넣음").map(row => [plain(row[0]), row[2], row[4], row[6], row[7]])));
  const levels = [...listed("수준 바꿈"), ...listed("수준 바꿈", third), ...listed("수준 바꿈", fourth), ...listed("수준 바꿈", fifth), ...listed("수준 바꿈", sixth), ...listed("수준 바꿈", seventh)].map(row => [plain(row[0]), row[4], row[7]]);
  // Newly recorded levels and the previously unchanged long-haul posture row.
  const additions: [string, string[]][] = [
    ["혼자 가정을 방문해 돌봄을 하던 중 대상자 가족의 폭언과 위협으로 정신적 충격을 받을 위험", ["elderly", "disability", "welfare"]],
    ["배달지에서 손님에게 욕설을 듣거나 위협을 받아 불안과 스트레스가 쌓일 위험", ["sushi", "snacks", "korean", "chicken", "delivery", "chinese", "cafe", "pizza", "bakery", "pub", "burger"]],
    ["상대방의 출입을 제지하거나 분쟁을 중재할 때 욕설과 위협을 받아 불안이 생길 위험", ["repair"]],
    ["손님의 거듭된 폭언 때문에 불안과 스트레스에 시달릴 위험", ["fuel"]],
    ["방문 상담 중 고객의 욕설이나 위협을 계속 듣고 불안과 긴장이 이어질 위험", ["agency", "insurer"]],
    ["배송 지연이나 화물 상태에 항의하는 사람이 위협하면 불안과 긴장이 이어질 위험", ["truck"]],
    ["간선 수송 차량을 오래 운전하고 짐칸을 직접 정리하면서 허리와 목에 부담이 쌓일 위험", ["truck"]],
    ["브레이크 등 오래된 마찰 부품을 분해하거나 바꿀 때 쌓인 가루를 털다가 미세한 가루를 들이마실 위험", ["repair"]],
  ];
  for (const [hazard, types] of additions) {
    const change = stage6.find(x => x.h === hazard && x.l !== x.nl)!;
    for (const type of types) levels.push([type, change.nh, change.nl]);
  }
  // 73항이 올린 줄을 78항이 다시 정하면 마지막 수준만 남는다.
  const kept = new Set(sort(use.levels.map(row => [row.typeId, row.hazard, row.level]))), wanted = new Set(sort(levels));
  expect([...wanted].filter(row => !kept.has(row)), "목록에 있고 승인 기록에 없음").toEqual([]);
  // 105항: 목록은 바뀐 줄만 적는다. 승인 기록에만 있는 것은 전부터 「하」이던 오래 하는 자세의 줄뿐이다.
  expect([...kept].filter(row => !wanted.has(row)).filter(row => !/오래.*,"하"\]$/u.test(row)), "승인 기록에만 있음").toEqual([]);
});

it.each([["78", third, 61], ["83", fourth, 4], ["84", fifth, 2], ["85", sixth, 5], ["105", seventh, 202]] as const)("delta 21 §%s · 목록의 줄은 새 수준으로 나온다", (_, list, count) => {
  const changed = listed("수준 바꿈", [...list]);
  expect(changed).toHaveLength(count);
  for (const [typeId, , job, , hazard, , , level] of changed) {
    expect.soft(siteOf(typeId, hazard).all.filter(row => row.hazard === hazard).map(row => [row.job, row.level]), typeId + " · " + hazard).toEqual([[job, level]]);
  }
});

it("delta 21 §78·80 · 검수한 87개 유형의 처음 제안에는 수준이 빈 줄이 없다", async () => {
  const source = ledger(), reviewed = JSON.parse(readFileSync("lib/risk-v0/first-time/type-review.json", "utf8")) as { industry: string; typeId: string }[];
  expect(reviewed).toHaveLength(87);
  expect(new Set(reviewed.map(row => row.industry + "/" + row.typeId)).size).toBe(87);
  const blank: string[] = [];
  for (const selection of typed.filter(item => reviewed.some(row => row.industry === item.business && row.typeId === item.typeId))) {
    const menu = (await source.menu(selection))!, site = source.fresh();
    const id = String((await site.post("first-time", { answers: { ...selection, jobs: menu.flatMap(codesOf), presence: {} }, defaults })).cycleId);
    for (const row of await site.rows(id)) if (!["상", "중", "하"].includes(String(row.scale?.riskLevel))) blank.push([selection.typeId, row.fields.process, row.fields.hazard].join(" · "));
  }
  expect(blank).toEqual([]);
}, 120_000);

it.each([["79", third, 3], ["84", fifth, 1]] as const)("delta 21 §%s · 새로 넣은 줄이 그 일에 대책·수준까지 한 번씩, 처음부터 나온다", (_, list, count) => {
  const added = listed("새로 넣음", [...list]);
  expect(added).toHaveLength(count);
  for (const [typeId, , job, , hazard, , measure, level] of added) {
    const site = siteOf(typeId, hazard);
    expect.soft(site.all.filter(row => row.hazard === hazard).map(({ job, measure, level }) => ({ job, measure, level })), typeId + " · " + hazard).toEqual([{ job, measure, level }]);
    expect.soft(site.first.filter(row => row.hazard === hazard), typeId + " · 처음부터").toHaveLength(1);
  }
  expect(sites.filter(site => site.typeId === "body").flatMap(site => site.all).filter(row => /폐오일/u.test(row.hazard)), "판금·도장소에는 넣지 않는 줄").toEqual([]);
});

it("delta 21 §79 · 자리를 옮긴 3줄은 새 일에만 나온다", () => {
  const moved = listed("자리 옮김", third);
  expect(moved).toHaveLength(3);
  for (const [typeId, , job, , hazard, , , level] of moved) {
    const site = siteOf(typeId, hazard);
    expect.soft(site.all.filter(row => row.hazard === hazard).map(row => [row.job, row.level]), typeId + " · " + hazard).toEqual([[job, level]]);
    expect.soft(site.menu.map(nameOf), typeId).toContain(job);
  }
});

it("delta 21 §79 · 고친 11줄은 새 문장과 대책만 나온다", () => {
  const changed = listed("문장 바꿈", third);
  expect(changed).toHaveLength(11);
  for (const [typeId, , job, hazardBefore, hazard, before, after] of changed) {
    const { all } = siteOf(typeId, hazard);
    expect.soft(all.filter(row => row.hazard === hazard).map(row => [row.job, row.measure]), typeId + " · " + hazard).toEqual([[job, after]]);
    expect.soft(all.filter(row => row.job === job && row.hazard === hazardBefore && row.measure === before), typeId + " · 앞 문장").toEqual([]);
  }
  for (const [typeId, word] of [["sides", /(?<!등)뼈/u], ["chicken", /전기 철판/u], ["produce", /농수산물/u], ["chinese", /원료/u]] as const) {
    expect.soft(sites.find(site => site.typeId === typeId)!.all.filter(row => word.test(row.hazard + "\n" + row.measure)), typeId + " " + word).toEqual([]);
  }
});

it.each([["105", seventh, 15, 2], ["111", eighth, 4, 0]] as const)("delta 21 §%s · 목록에서 대책이나 문장이 바뀐 줄은 새 문장과 대책만 나온다", (_, list, measures, sentences) => {
  const changed = [...listed("대책 바꿈", [...list]), ...listed("문장 바꿈", [...list])];
  expect([listed("대책 바꿈", [...list]).length, listed("문장 바꿈", [...list]).length]).toEqual([measures, sentences]);
  for (const [typeId, , job, hazardBefore, hazard, before, after] of changed) {
    const { all } = siteOf(typeId, hazard);
    expect.soft(all.filter(row => row.hazard === hazard).map(row => [row.job, row.measure]), typeId + " · " + hazard).toEqual([[job, after]]);
    expect.soft(all.filter(row => row.job === job && row.hazard === (hazardBefore || hazard) && (hazardBefore || row.measure === before)), typeId + " · 앞 문장").toEqual([]);
  }
});

it("delta 21 §81 · 유형 없이 저장한 옛 음식점 답에는 새로 더한 위험이 나오지 않는다", async () => {
  const source = ledger(), added = new Set([...listed("새로 넣음"), ...listed("새로 넣음", third), ...listed("새로 넣음", fifth)].map(row => row[4]));
  const jobs = (await source.menu({ business: "91002" }))!.flatMap(codesOf);
  for (const answers of [...["korean", "chinese", "other"].map(business => ({ business, jobs: ["cooking"] })), { business: "91002", jobs }]) {
    const reply = await source.previewResponse(answers);
    expect(reply.status, answers.business).toBe(200);
    const rows = reply.body.rows as { hazard: string }[];
    expect(rows.length, answers.business).toBeGreaterThan(0);
    expect.soft(rows.filter(row => added.has(row.hazard)), answers.business).toEqual([]);
  }
});

it("delta 21 §73 · 앞서 「하」로 저장한 평가표는 다시 열고 엑셀을 받아도 「하」 그대로다", async () => {
  const raised = listed("수준 바꿈").filter(([typeId]) => typeId === "korean").map(row => row[4]);
  expect(raised.length).toBeGreaterThan(0);
  const source = ledger(), selection = { business: "91002", typeId: "korean" }, f = source.fresh();
  const menu = (await source.menu(selection))!;
  const id = String((await f.post("first-time", { answers: { ...selection, jobs: menu.flatMap(codesOf), presence: {} }, defaults })).cycleId);
  const fresh = await f.rows(id);
  // 옛 판이 저장한 모양으로 되돌린다: 수준만 「하」, 허용 가능.
  for (const row of fresh.filter(row => raised.includes(row.fields.hazard))) {
    expect((await f.write("assessments/" + row.id, { scale: { riskLevel: "하" }, acceptable: "acceptable" }, "PATCH")).status).toBe(200);
  }
  const levels = async () => (await f.rows(id)).filter(row => raised.includes(row.fields.hazard)).map(row => [row.fields.hazard, row.scale?.riskLevel, row.acceptable]);
  const old = await levels();
  expect(old).toHaveLength(raised.length);
  expect(new Set(old.map(row => row[1]))).toEqual(new Set(["하"]));
  await f.get("quality", id);
  const table = columns(await workbook(await f.exportBytes(id)));
  const level = [...table.header.keys()].filter(name => /^(위험성|등급)/u.test(name));
  expect(level.length).toBeGreaterThan(0);
  for (const row of table.rows.filter(row => raised.includes(row["위험한 상황과 결과"]))) expect.soft(level.map(name => row[name]), row["위험한 상황과 결과"]).toContain("하");
  expect(await levels()).toEqual(old);
});

it("delta 21 §70 · 법 이름 칸에 조가 붙고 항·호 칸이 따로 있어도 항과 호가 빠지지 않는다", () => {
  const read = (legalBasis: object[]) => legalText({ legalBasis } as never);
  expect(read([{ law: "산업안전보건법 제38조", paragraph: "제1항" }])).toBe("(참고) 산업안전보건법 제38조 제1항");
  expect(read([{ law: "산업안전보건법 제38조", paragraph: "제1항", item: "제2호", title: "안전조치" }])).toBe("(참고) 산업안전보건법 제38조 제1항 제2호(안전조치)");
  expect(read([{ law: "산업안전보건법 제38조", item: "제2호" }])).toBe("(참고) 산업안전보건법 제38조 제2호");
  expect(read([{ law: "산업안전보건법 제38조 제1항", item: "제2호" }])).toBe("(참고) 산업안전보건법 제38조 제1항 제2호");
  const both = read([{ law: "산업안전보건법 제38조", paragraph: "제2항" }, { law: "산업안전보건법", article: "제38조", paragraph: "제1항" }]);
  expect(both).toBe("(참고) 산업안전보건법 제38조 제1항·제2항");
});
