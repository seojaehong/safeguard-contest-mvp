// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import changes from "./fixtures/delta21-stage6.json";
import { browserTests, button, columns, pick, start, workbook } from "./helpers/delta11";
import { ledger } from "./helpers/delta18-marks";
import { codesOf, jobsOf, library, linesOf, reviewed, type Line, type Selection } from "./helpers/delta21-library";

// Sites emitting each exact (h, y, l) before the change (ac0e070b8), in stage6 order.
// Three pairs converge to identical text. Five unrelated rows share a hazard but not its measure.
const sites = [
  // §123
  "21847/repair 21847/body 21847/wash 21847/shine", "21847/scrap", "50005/load 50107/hub 50107/cart",
  "90101/guard 90101/park 90104/visit 90104/guard 90104/event", "90101/office", "90713/lang 90713/weather",
  "90713/lang 90713/value 90713/sample 90713/weather 91001/shop 91001/supply 91001/reuse 90712",
  "90714/public", "90714/public 90714/hospital 90714/home 90714/rehab",
  "90714/public 90714/hospital 90714/rehab", "90714/public 90714/hospital 90714/rehab",
  "90714/public 90714/hospital 90714/home 90714/rehab", "90714/elderly",
  "90714/elderly 90714/disability 90714/welfare", "91001/shop", "91001/online", "91002/resort 91002/house",
  "91002/resort 91002/send 91002/meal", "91002/resort 91002/send 91002/meal",
  "91002/korean 91002/chinese 91002/cafe 91002/pub 91002/sushi 91002/chicken 91002/pizza 91002/burger 91002/snacks 91002/delivery 91002/bakery korean chinese other",
  "90714/disability", "90716/gym", "90717/golf", "91001/tools", "91101/rent",
  "91301/admin 91301/fire 91301/park", "90508/association", "90702/accounting", "50107/ride 50002",
  "50107/ride", "90101/repair", "90101/repair", "90714/welfare", "90716/golf", "91001/pharmacy",
  "91001/fuel", "00003/agency 00002/insurer", "50107/truck", "90714/children", "90715/study",
  "90716/bowling", "91001/clothing", "91002/stay", "91101/broker", "50008 50011", "90515 90707", "80002",
  "80007",
  // §124
  "50107/hub", "50107/truck",
  // §125
  "90101/guard 90101/clean 90101/park", "91001/equipment", "91101/manage", "90101/clean",
  "90508/association", "20204/knit", "21807/weld", "21849", "80001", "30002", "90712", "90716/golf",
  "C00021/boiler", "91001/fuel",
  // §126
  "22415/pin", "22901/press", "22901/ring", "22410", "21847/repair", "21847/scrap", "21847/scrap", "21845",
  // §127
  "20010/powder", "20405/board", "20401/board", "22908/cut", "20411",
  // §128
  "C00000/building", "C00007 C00011 C00031 C00032 C00050", "C00010", "C00010 C00044", "21816/sheet",
  "21816/sign 21816/sinter", "00001/credit 00001/bank",
];
const selections = [...reviewed, ...library];
const siteOf = ({ business, typeId }: Selection) => typeId ? business + "/" + typeId : business;
type Output = Line & { site: string };
const rows: Output[] = [];
const expected = changes.flatMap((change, index) => sites[index].split(" ").map(site => ({ site, ...change })));
const name = (row: Output) => row.site + " · " + row.job + " · " + row.hazard;
const matches = (tag: string) => {
  const wanted = expected.filter(x => x.tag === tag);
  expect(wanted.length, tag).toBeGreaterThan(0);
  return wanted.map(x => {
    const found = rows.filter(r => r.site === x.site && r.hazard === x.nh);
    expect(found, x.site + " · " + x.nh).toHaveLength(1);
    return found[0];
  });
};

beforeAll(async () => {
  for (const selection of selections) {
    const jobs = (await jobsOf(selection)).flatMap(codesOf);
    const lines = await linesOf(selection, jobs);
    expect(lines.length, siteOf(selection)).toBeGreaterThan(0);
    for (const line of lines) rows.push({ ...line, site: siteOf(selection) });
  }
});

it("§123~128 이전 위험·대책·수준 84건이 나온 모든 유형에서 새 값과 줄바꿈이 정확히 일치한다", () => {
  expect(new Set(rows.map(r => r.site)).size).toBe(selections.length);
  expect(selections.length).toBeGreaterThanOrEqual(523);
  expect(changes).toHaveLength(84);
  expect(sites).toHaveLength(changes.length);
  expect(expected).toHaveLength(146);
  expect(new Set(changes.map(x => JSON.stringify([x.h, x.y, x.l]))).size).toBe(84);
  for (const x of expected) {
    const found = rows.filter(r => r.site === x.site && r.hazard === x.nh);
    expect.soft(found.map(r => [r.measure, r.level]), x.site + " · " + x.nh).toEqual([[x.ny, x.nl]]);
    for (const row of found) expect.soft(row.measure.split("\n").filter(line => !line.endsWith("다")), name(row)).toEqual([]);
  }
  expect(rows.filter(r => changes.some(x => x.h === r.hazard && x.y === r.measure)).map(name)).toEqual([]);
  const shipped = rows.filter(r => changes.some(x => x.nh === r.hazard && x.ny === r.measure));
  expect(shipped.map(r => [r.site, r.hazard]).sort()).toEqual(expected.map(x => [x.site, x.nh]).sort());
  console.info("업종·유형", selections.length, "전체", rows.length, "변경 대상", expected.length);
});

it("§123·129① stage6 폭언·위협은 「중」, 리조트에서 차량을 들이미는 위협은 「상」이다", () => {
  const affected = matches("2폭언");
  expect(changes.filter(x => x.tag === "2폭언")).toHaveLength(48);
  expect(affected.filter(r => r.level !== "중").map(name)).toEqual([]);
  const vehicle = rows.filter(r => r.site === "91002/resort" && r.job === "차량 통제 및 경호 안내"
    && r.hazard === "출입 차량을 통제하는 중 진입을 막힌 운전자가 폭언을 하거나 차량을 들이밀며 위협해 정신적 충격과 부상을 입을 위험");
  expect(vehicle.map(r => r.level)).toEqual(["상"]);
  console.info("stage6 폭언·위협", affected.length);
});

it("§123·129① stage6 피해 직원에게 휴식·업무 전환·상담·치료를 제공하고 임대인과 총무는 응대를 넘긴다", () => {
  const support = {
    휴식: /쉴 시간|휴식|쉬게/u,
    업무전환: /업무를 바꾸|업무 (?:전환|조정)/u,
    상담: /상담(?!을 멈추)/u,
    치료: /치료/u,
  };
  const affected = matches("2폭언");
  const delegated = affected.filter(r => (r.site === "91101/rent" && r.hazard.startsWith("임대인이 "))
    || (r.site === "90508/association" && r.hazard.startsWith("총무가 ")));
  expect(delegated.map(r => r.site).sort()).toEqual(["90508/association", "91101/rent"]);
  for (const r of delegated) {
    expect(r.measure, name(r)).toContain(r.site === "91101/rent" ? "다른 사람에게 연락을 맡기고" : "다른 임원이 응대를 맡고");
    expect(r.measure, name(r)).toContain("상담이나 치료를 받");
  }
  const missing = affected.filter(r => !delegated.includes(r)).flatMap(r => {
    const absent = Object.entries(support).filter(([, re]) => !re.test(r.measure)).map(([key]) => key);
    return absent.length ? [[name(r), absent]] : [];
  });
  console.info("지원 대책 누락", missing.length);
  expect(missing).toEqual([]);
});

it("§124 간선 수송은 「중」이며 연속 운전 2시간 뒤 15분 이상 쉰다. 리프트 자세는 「하」로 둔다", () => {
  const drivers = rows.filter(r => /간선 수송 차량을 오래 운전/u.test(r.hazard));
  expect(drivers.map(r => r.site).sort()).toEqual(["50107/hub", "50107/truck"]);
  for (const r of drivers) {
    expect(r.level).toBe("중");
    expect(r.measure).toContain("2시간을 이어서 운전하면 15분 이상 쉬");
  }
  expect(rows.filter(r => /리프트 운전석.*자세/u.test(r.hazard)).map(r => [r.site, r.level])).toEqual([["90716/ski", "하"]]);
});

const ladders = () => matches("3사다리").filter(r => !/적재 선반|공구 상자|용해로|가스 저장탱크|보일러 연통/u.test(r.hazard));
it("§125 선반 두 곳과 용해로·집진기, 가스 저장탱크, 보일러 연통에는 사다리 작업을 허용하지 않는다", () => {
  const allowed = ladders();
  expect(allowed).toHaveLength(11);
  const excluded = matches("3사다리").filter(r => !allowed.includes(r));
  expect(excluded).toHaveLength(5);
  expect(excluded.filter(r => /버팀대|사다리를 쓴다/u.test(r.measure)).map(name)).toEqual([]);
});

it("§125·129②④ 이동식 사다리 대책에 제42조 제4항의 사용 조건을 모두 풀어 쓴다", () => {
  for (const r of ladders()) {
    for (const condition of [
      "난간 있는 작업발판을 먼저 쓰고, 발판도 추락방호망도 어려울 때만",
      "버팀대 세 개 이상인 벌려 세운 사다리",
      "먼저 살펴 휘거나 망가졌으면 쓰지 않",
      "평평하고 단단하며 미끄럽지 않은",
      "벌려 고정해 한 사람이 잡는다",
      "사람과 짐을 합쳐 사다리에 적힌 최대 하중을 넘지 않는다",
      "안전모를 쓰고",
      "작업 높이 2미터 이상이면",
      "안전대를 사다리 말고 걸이 설비에 걸며",
      "걸 곳 없으면 사다리를 안 쓴다",
      "맨 위 칸과 그 바로 아래 칸에는 올라서지 않",
    ]) expect.soft(r.measure, name(r)).toContain(condition);
    expect.soft(r.measure, name(r)).toMatch(/(?:바닥|땅)에서 3\.5미터가 넘.*(?:고소작업대|전문업체에 맡긴다|사다리를 쓰지 않는다)/u);
  }
});

it("§126·129⑤ 시안 도금의 보호구와 작업 중지 조건, 마찰 부품 4건의 석면 취급과 「상」 수준을 지킨다", () => {
  const plating = matches("6시안");
  expect(plating).toHaveLength(4);
  for (const r of plating) {
    expect(r.measure, name(r)).toContain("시안화수소와 약품 안개의 농도에 맞는 방진·방독 겸용 마스크나 송기마스크를 쓰고");
    expect(r.measure, name(r)).toContain("환기가 안 되거나 농도나 보호구를 모르면 작업하지 않는다");
  }
  const dust = rows.filter(r => /오래된.*마찰 부품/u.test(r.hazard));
  expect(dust).toHaveLength(4);
  for (const r of dust) {
    expect(r.level).toBe("상");
    expect(r.measure).toContain("석면이 든 것으로 보고 다룬다");
  }
});

it("§127 폭발성 가루를 쓸지 않고 전원을 차단하고 잠근 뒤 방폭형 청소기를 쓴다", () => {
  const dust = matches("8가루");
  expect(dust).toHaveLength(5);
  for (const r of dust) expect(r.measure).toMatch(/전원을 끈 뒤.*잠그[\s\S]*방폭형.*청소기/u);
  expect(rows.filter(r => /가루|분진|목분/u.test(r.hazard) && /폭발|화재|불이/u.test(r.hazard) && /쓸어|쓸도록|쓸고|쓸기/u.test(r.measure)).map(name)).toEqual([]);
});

it("§127 재단과 갑판 설치의 톱밥 청소 두 줄은 그대로다", () => {
  const kept = rows.filter(r => /^(재단|갑판 설치)$/u.test(r.job) && /톱밥/u.test(r.hazard) && /쓸어/u.test(r.measure));
  expect(kept.map(r => [r.site, r.job, r.level, r.hazard, r.measure]).sort()).toEqual([
    ["20401/box","재단","상","재단기 주변에 쌓인 톱밥과 목재에 전기 불꽃이나 모터 과열로 불이 붙어 공장 전체로 번질 위험","작업을 마칠 때마다 재단기 아래 톱밥과 목재 조각을 쓸어내 따로 모은다\n재단기 근처 손 닿는 곳에 소화기를 두고 불씨 작업을 금지한다"],
    ["22602/new","갑판 설치","상","목재와 톱밥이 쌓인 작업장에서 전동공구 불꽃이나 난방기 열이 옮겨붙어 큰불이 날 위험","작업이 끝날 때마다 바닥의 톱밥과 대팻밥을 바로 쓸어 담아 치운다\n작업장 안에서 담배를 피우거나 불꽃이 튀는 작업을 금지한다\n손이 닿는 자리에 소화기를 두고 매일 위치를 확인한다"],
  ]);
});

it("§128 타워크레인 순간풍속, 펌프 재가동 시 호스 담당자 대피, 통로 높이 기준을 지킨다", () => {
  for (const r of matches("14풍속")) expect(r.measure).toContain("순간풍속이 초당 15미터를 넘으면 타워크레인 운전을 멈추");
  for (const r of matches("14펌프")) expect(r.measure).toMatch(/다시 가동할 때는 호스 담당자를 포함해 모두.*물러난다/u);
  for (const r of matches("15통로")) expect(r.measure).toMatch(/통로 바닥에서 높이 2미터 이내.*(?:두지 않|치우)/u);
});

// Keep the same wrapping calculation as delta15-fuel-pool-261226, including empty lines.
const measureWidth = 27;
const wrappedLines = (text: string) => text.split("\n").reduce((sum, line) =>
  sum + Math.max(1, Math.ceil([...line].reduce((used, ch) => used + (ch.charCodeAt(0) > 255 ? 2 : 1), 0) / measureWidth)), 0);

it("§129③ 모든 업종·유형의 감소대책은 너비 27에서 16pt씩 25줄 안에 든다", () => {
  const lengths = rows.map(r => wrappedLines(r.measure));
  expect(lengths.length).toBeGreaterThan(0);
  const overflow = rows.flatMap((r, i) => lengths[i] > 25 ? [[name(r), lengths[i], lengths[i] * 16]] : []);
  console.info("감소대책", lengths.length, "최대 줄 수", Math.max(...lengths), "초과", overflow.length);
  expect(overflow).toEqual([]);
});

const longRows = () => rows.filter(r => r.measure.split("\n").length >= 8);
function answers(row: Output) {
  const selection = selections.find(item => siteOf(item) === row.site)!;
  return { ...selection, jobs: [row.key.split(":")[0]], presence: {} };
}

describe("§125·129 줄바꿈이 있는 긴 대책의 표시", () => {
  const browser = browserTests();
  it("모든 긴 대책이 휴대폰과 PC 초안 표에 잘리지 않고 보인다", async () => {
    const f = await browser();
    const long = longRows();
    expect(ladders().filter(r => long.includes(r))).toHaveLength(8);
    // Render the actual guest responses together in the production draft table.
    type DraftRow = { job: string; hazard: string; controlMeasure: string; needsCheck: boolean };
    const draft: DraftRow[] = [];
    for (const row of long) {
      const { status, body } = await f.guest("draft", { answers: answers(row) });
      expect(status, name(row)).toBe(200);
      const found = (body.rows as DraftRow[]).filter(r => r.hazard === row.hazard);
      expect(found, name(row)).toHaveLength(1);
      expect(found[0].controlMeasure).toBe(row.measure);
      draft.push(found[0]);
    }
    f.options.fault = async call => call.action === "draft" ? { status: 200, body: { ok: true, rows: draft, rowCount: draft.length, needsCheck: draft.filter(r => r.needsCheck).length } } : undefined;
    const p = f.p;
    await start(p, true);
    await pick(p, "주유소");
    await button(p, "평가표 초안 보기").click();
    const table = p.getByRole("table", { name: "평가표 초안" });
    await table.waitFor();
    for (const width of [360, 1280]) {
      await p.setViewportSize({ width, height: 900 });
      await p.evaluate(() => document.fonts.ready.then(() => undefined));
      const cells = await table.locator("tbody tr td:nth-child(3)").evaluateAll(items => items.map(cell => ({
        text: cell.textContent, clipped: cell.scrollHeight > cell.clientHeight + 1 || cell.scrollWidth > cell.clientWidth + 1,
      })));
      expect(cells.map(c => c.text)).toEqual(long.map(r => r.measure));
      console.info(width + "px", "초안 대책", cells.length, "넘침", cells.filter(c => c.clipped).length);
      expect.soft(cells.flatMap((c, i) => c.clipped ? [name(long[i])] : []), width + "px").toEqual([]);
    }
  });
});

describe("§129③ 실제 XLSX 감소대책 칸", () => {
  it("8줄 이상 대책과 모든 이동식 사다리·시안 도금 대책의 전문, 자동 줄바꿈, 행 높이를 확인한다", async () => {
    const allowed = ladders(), plating = matches("6시안");
    expect(allowed).toHaveLength(11);
    expect(plating).toHaveLength(4);
    const long = new Set([...longRows(), ...allowed, ...plating]);
    const source = ledger();
    for (const row of long) {
      const f = source.fresh();
      const book = await workbook(await f.exportBytes(await f.make(answers(row))));
      const sheet = book.getWorksheet("3 위험성평가표")!;
      const { header } = columns(book);
      const column = header.get("감소대책")!, width = sheet.getColumn(column).width!;
      // §112 keeps width 29 on compact sheets. Always budget height at 27, even there.
      expect.soft([measureWidth, 29], name(row)).toContain(width);
      if (wrappedLines(row.measure) === 25) expect.soft(width, name(row)).toBe(measureWidth);
      let seen = 0;
      sheet.eachRow(line => {
        if (line.getCell(header.get("위험한 상황과 결과")!).text !== row.hazard) return;
        seen++;
        const cell = line.getCell(column);
        expect.soft(cell.text, name(row)).toBe(row.measure);
        expect.soft(cell.alignment?.wrapText, name(row)).toBe(true);
        const needed = 16 * wrappedLines(cell.text);
        console.info(row.site, cell.address, "너비", width, "행 높이", line.height, "필요 높이", needed);
        expect.soft(needed, name(row)).toBeLessThanOrEqual(16 * 25);
        expect.soft(line.height, name(row)).toBeGreaterThanOrEqual(needed);
        expect.soft(line.height, name(row)).toBeLessThanOrEqual(409);
      });
      expect(seen, name(row)).toBe(1);
    }
  });
});
