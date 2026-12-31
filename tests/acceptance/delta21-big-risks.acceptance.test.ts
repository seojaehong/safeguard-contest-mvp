// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { defaults } from "./helpers/delta11";
import { codesOf, ledger, nameOf, title, typed, type Option, type Selection } from "./helpers/delta18-marks";
import { finalChanges } from "./helpers/use-changes";

type Kind = "새로 넣음" | "문장 바꿈" | "뺌(같은 위험이 더 있음)" | "일을 뺌";
// Apply all later revisions, including §125, to the original c25 list.
const changes = finalChanges(0);
type Saved = { job: string; hazard: string; measure: string; level: string };
type Site = Selection & { menu: Option[]; first: Saved[]; all: Saved[] };
let sites: Site[];

beforeAll(async () => {
  const source = ledger();
  sites = [];
  for (const selection of typed) {
    const menu = (await source.menu(selection))!;
    const read = async (options: Option[]) => {
      if (!options.length) return [];
      const site = source.fresh();
      const id = String((await site.post("first-time", { answers: { ...selection, jobs: options.flatMap(codesOf), presence: {} }, defaults })).cycleId);
      return (await site.rows(id)).map(({ fields, scale }) => ({ job: fields.process, hazard: fields.hazard, measure: fields.controlMeasure ?? "", level: String(scale?.riskLevel ?? "") }));
    };
    const listed = changes.some(([type]) => type === selection.typeId);
    sites.push({ ...selection, menu, first: listed ? await read(menu.filter(option => option.initial)) : [], all: await read(menu) });
  }
}, 240_000);
/** 목록은 유형 이름만 적었다. 이름이 두 업종에 있는 요양원·어린이집은 복지 업종(90714)이다. */
const siteOf = (typeId: string) => {
  const found = sites.filter(site => site.typeId === typeId && (!["care", "kids"].includes(typeId) || site.business === "90714"));
  expect(found, typeId).toHaveLength(1);
  return found[0];
};
const listed = (kind: Kind) => changes.filter(change => change[1] === kind);
/** 67항에서 「더하기」로 표시한 일. */
const optional = ["insurer/고객 방문 상담", "academy/통학차량 운행·승하차 지도"];

it("delta 21 §67 · 목록에 새로 넣은 큰 사고 위험이 그 일에 대책·위험성까지 한 번씩 나온다", () => {
  const added = listed("새로 넣음");
  expect(added).toHaveLength(27);
  expect(added.filter(([type, , , , hazard, , measure]) =>
    type === "association" && hazard.includes("현수막") && measure.includes("추락방호망"))).toHaveLength(1);
  for (const [typeId, , job, , hazard, , measure, level] of added) {
    const site = siteOf(typeId), later = optional.includes(typeId + "/" + job), name = typeId + " · " + hazard;
    expect.soft(site.all.filter(row => row.hazard === hazard), name).toEqual([{ job, hazard, measure, level }]);
    expect.soft(site.first.filter(row => row.hazard === hazard).length, name + " · 처음부터").toBe(later ? 0 : 1);
    expect.soft(site.menu.filter(option => nameOf(option) === job).map(option => option.initial), typeId + " · " + job).toContain(!later);
  }
});

const everyBig: [string, RegExp, number][] = [
  ["care", /불이 났을 때|화재/u, 1], ["elderly", /불이 났을 때|불이 나|화재/u, 1], ["disability", /불이 났을 때|불이 나|화재/u, 1], ["kids", /불이 났을 때|불이 나|화재/u, 1], ["stay", /불이 났을 때|불이 나|화재/u, 1],
  ["agency", /운전/u, 1], ["engineering", /운전/u, 1], ["credit", /운전/u, 1], ["bank", /운전/u, 1], ["association", /운전/u, 1],
  ["engineering", /감전/u, 1], ["pipes", /감전/u, 1], ["office", /감전/u, 1], ["office", /질식/u, 1], ["office", /승강기/u, 1],
  ["association", /사다리/u, 1], ["church", /불이|화재/u, 1], ["stay", /일산화탄소/u, 1], ["academy", /불이 나|화재/u, 1],
  ["quick", /더위|열사병|온열/u, 1], ["parcel", /더위|열사병|온열/u, 1], ["cafe", /칼날/u, 1], ["butcher", /바닥/u, 1], ["clothing", /스팀/u, 1],
];
it("delta 21 §67 · 명세에 적은 업종마다 그 큰 사고가 처음 제안에 들어 있다", () => {
  for (const [typeId, word, count] of everyBig) expect.soft(siteOf(typeId).first.filter(row => word.test(row.hazard)).length, typeId + " " + word).toBeGreaterThanOrEqual(count);
  expect.soft(siteOf("insurer").all.some(row => row.job === "고객 방문 상담" && /운전/u.test(row.hazard)), "보험사 지점").toBe(true);
  expect.soft(siteOf("academy").all.filter(row => row.job === "통학차량 운행·승하차 지도"), "학원 통학차량").toHaveLength(2);
});

it("delta 21 §68·71 · 목록에서 고친 문장은 새 문장만 나오고 앞 문장은 남지 않는다", () => {
  const changed = listed("문장 바꿈");
  expect(changed).toHaveLength(27);
  for (const [typeId, , job, hazardBefore, hazard, measureBefore, measure] of changed) {
    const site = siteOf(typeId);
    expect.soft(site.all.filter(row => row.hazard === hazard && row.measure === measure).map(row => row.job), typeId + " · " + hazard).toEqual([job]);
    expect.soft(site.all.filter(row => row.hazard === hazardBefore && row.measure === measureBefore), typeId + " · 앞 문장").toEqual([]);
  }
});

it("delta 21 §68·71 · 복지 업종과 학원, 방문 운전에 다른 사업의 말이 남지 않는다", () => {
  const strange = (types: string[], words: RegExp) => types.flatMap(typeId => siteOf(typeId).all.filter(row => words.test([row.job, row.hazard, row.measure].join("\n"))).map(row => [typeId, row.job, row.hazard, row.measure]));
  expect.soft(strange(["care"], /이용자|환자|배달/u), "요양원").toEqual([]);
  expect.soft(strange(["elderly", "disability", "welfare"], /입소자|환자|배달/u), "복지 이용 시설").toEqual([]);
  expect.soft(strange(["children"], /이용자|입소자|환자/u), "지역아동센터").toEqual([]);
  expect.soft(strange(["academy"], /유아|체조/u), "동네 학원").toEqual([]);
  expect.soft(strange(["church", "temple", "broker", "accounting"], /출장을 가거나|물품을 나르/u), "심방·답사·증빙 수거").toEqual([]);
  expect.soft(siteOf("academy").menu.map(nameOf).filter(name => /유아/u.test(name)), "학원 일").toEqual([]);
  const welding = siteOf("structure").all.filter(row => /용접/u.test(row.hazard) && /질식/u.test(row.hazard));
  expect(welding).toHaveLength(1);
  expect(welding[0].measure).not.toMatch(/맡긴다/u);
  for (const word of [/환기/u, /농도를 재|농도 측정/u, /송기마스크/u, /감시인/u]) expect.soft(welding[0].measure).toMatch(word);
});

it("delta 21 §69 · 한식당·중식당의 젖은 손 플러그 감전은 한 번만 나온다", () => {
  for (const [typeId, , , hazard] of listed("뺌(같은 위험이 더 있음)")) expect.soft(siteOf(typeId).all.filter(row => row.hazard === hazard), typeId).toEqual([]);
  for (const typeId of ["korean", "chinese"]) {
    expect.soft(siteOf(typeId).all.filter(row => /젖은 손으로.*플러그를 꽂/u.test(row.hazard)), typeId).toHaveLength(1);
    const { all } = siteOf(typeId);
    expect.soft(new Set(all.map(row => row.hazard)).size, typeId).toBe(all.length);
  }
});

it("delta 21 §69 · 작은 음식점과 가게의 대책은 갖출 수 없는 설비를 요구하지 않는다", () => {
  // 호텔·리조트, 단체급식, 급식 납품은 큰 사업장이라 뺀다.
  const small = sites.filter(site => ["91001", "91002"].includes(site.business) && !["resort", "send", "meal"].includes(site.typeId!));
  expect(small.length).toBeGreaterThan(10);
  expect(small.flatMap(site => site.all.filter(row => /기울임|기울이는 (?:장치|솥)|배출 밸브|승강기|자동 ?조명|자동으로 켜지는/u.test(row.measure)).map(row => [title(site), row.job, row.measure]))).toEqual([]);
});

it("delta 21 §71 · 어느 유형의 줄에도 조회처 이름 「국가법령정보센터」가 없다", async () => {
  const source = ledger(), found: string[] = [];
  for (const selection of typed) {
    const jobs = (await source.menu(selection))!.flatMap(codesOf);
    const { body } = await source.previewResponse({ ...selection, jobs });
    const site = source.fresh(), id = String((await site.post("first-time", { answers: { ...selection, jobs, presence: {} }, defaults })).cycleId);
    if (JSON.stringify([body, (await site.rows(id)).map(row => row.fields)]).includes("국가법령정보센터")) found.push(title(selection));
  }
  expect(found).toEqual([]);
}, 240_000);

it("delta 21 §67~69 · 승인 기록에 적은 줄과 일이 목록과 같다", () => {
  const use = JSON.parse(readFileSync("evaluation/use261225/changes.json", "utf8")) as Record<"addRows" | "removeRows" | "addJobs" | "removeJobs", { typeId: string; label: string; hazard: string; measure: string; level: string; initial: boolean }[]>;
  const sort = (rows: unknown[][]) => rows.map(row => JSON.stringify(row)).sort();
  const hazards = new Set(listed("새로 넣음").map(row => row[0] + row[4])), first = use.addRows.filter(row => hazards.has(row.typeId + row.hazard));
  expect(sort(first.map(row => [row.typeId, row.label, row.hazard, row.measure, row.level]))).toEqual(sort(listed("새로 넣음").map(row => [row[0], row[2], row[4], row[6], row[7]])));
  expect(first.filter(row => !row.initial).map(row => row.typeId + "/" + row.label).sort()).toEqual([optional[1], optional[1], optional[0]].sort());
  expect(sort(use.removeRows.map(row => [row.typeId, row.hazard]))).toEqual(sort(listed("뺌(같은 위험이 더 있음)").map(row => [row[0], row[3]])));
  expect(use.addJobs.map(row => row.typeId + "/" + row.label)).toEqual([optional[1]]);
  expect(use.removeJobs.map(row => row.typeId + "/" + row.label)).toEqual(listed("일을 뺌").map(row => row[0] + "/" + row[2]));
});

it("delta 21 §69 · 유형 없이 저장한 옛 음식점 답은 「없어요」라고 한 플러그 감전을 다시 내지 않고, 뜻이 같은 줄도 둘이 되지 않는다", async () => {
  const selection = { business: "91002" }, key = "T07280:C-OTHER-ELECTRICAL-OPERATION", plug = /조리실에서 젖은 손으로 전기기구 플러그를 꽂/u;
  const source = ledger(), jobs = (await source.menu(selection))!.flatMap(codesOf);
  const rows = (await source.previewResponse({ ...selection, jobs })).body.rows as { key: string; hazard: string }[];
  expect(rows.filter(row => plug.test(row.hazard)).map(row => row.key)).toEqual([key]);
  const site = source.fresh();
  const id = String((await site.post("first-time", { answers: { ...selection, jobs, presence: { [key]: "no" } }, defaults })).cycleId);
  expect((await site.rows(id)).filter(row => plug.test(row.fields.hazard))).toEqual([]);
});
