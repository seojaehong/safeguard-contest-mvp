// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import live from "@/lib/risk-v0/first-time/library-review.json";
import { nameOf } from "./helpers/delta18-marks";
import { ask, codesOf, firstOf, isOld, jobsOf, library, linesOf, reviewed, title, type Selection } from "./helpers/delta21-library";

// delta_21 105항. 업종을 가리지 않고 한 줄씩 본다. 옛 음식점 답에는 새 수준을 적용하지 않는다(81항).
describe("§105 처음 수준", () => {
  const rows: { where: string; hazard: string; level: string }[] = [];
  beforeAll(async () => {
    for (const selection of [...reviewed, ...library]) if (!isOld(selection)) {
      for (const row of await linesOf(selection, (await jobsOf(selection)).flatMap(codesOf))) rows.push({ where: title(selection) + " · " + row.job, hazard: row.hazard, level: row.level });
    }
  }, 240_000);
  const breathed = /들이마|마시|마셔|마신|흡입|호흡기로 들어/u;
  // 109항: 유리 가루로 보지 않고 「중」으로 두는 유리섬유 문장.
  const fiber = /가는 유리섬유와 가루를 들이마실 수 있다/u;
  const mineral = /(?:(?<!숫)돌|석재|콘크리트|흙|유리|석탄)[가-힣·]* ?(?:가루|먼지|분진)/u, wood = /(?:나무|목재|톱밥)[가-힣·]* ?(?:가루|먼지|분진)/u;
  const wrong = (level: string, pick: (hazard: string) => boolean) => {
    const found = rows.filter(row => pick(row.hazard));
    expect(found.length).toBeGreaterThan(0);
    return [...new Set(found.filter(row => row.level !== level).map(row => row.level + " | " + row.where + " | " + row.hazard))];
  };
  it("돌·콘크리트·흙·유리·석탄 가루를 들이마시는 줄은 「상」이다", () => {
    expect(wrong("상", text => breathed.test(text) && mineral.test(text) && !fiber.test(text))).toEqual([]);
  });
  it("§109 유리섬유 가루 4문장은 「중」이다", () => {
    expect(new Set(rows.filter(row => fiber.test(row.hazard)).map(row => row.hazard)).size).toBe(4);
    expect(wrong("중", text => fiber.test(text))).toEqual([]);
  });
  // 문장에 재료 이름이 없어도 업종이 다루는 원료가 광물이다. 「자극」만 적힌 줄은 「중」이라 따로 본다.
  it.each([["석회", "21802"], ["탄소·흑연", "21803"], ["갈탄", "10002"], ["연탄", "21005"], ["흑연광", "10304"], ["사광", "10308"], ["시멘트", "21859"],
    ["판유리", "21848"], ["유리제품", "21851"], ["도자기", "21857"], ["연마재", "21855"]])("§109 %s 업종(%s)의 가루와 흙먼지를 들이마시는 줄은 「상」이다", (_, business) => {
    const found = rows.filter(row => row.where.startsWith(business + "/") && breathed.test(row.hazard) && /가루|먼지|분진|미세한 입자/u.test(row.hazard) && !/자극/u.test(row.hazard));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter(row => row.level !== "상").map(row => row.level + " | " + row.where + " | " + row.hazard)).toEqual([]);
  });
  it("§109 가루가 눈과 호흡기를 자극한다고만 적힌 줄은 「중」이다", () => {
    expect(wrong("중", text => /가루|분진|먼지/u.test(text) && /눈/u.test(text) && /호흡기/u.test(text) && /자극/u.test(text) && !/손상|질환|해칠|상할/u.test(text))).toEqual([]);
  });
  it("§109 같은 위험 문장은 검수한 유형까지 어디서나 수준이 하나다", () => {
    const levels = new Map<string, Set<string>>();
    for (const row of rows) levels.set(row.hazard, (levels.get(row.hazard) ?? new Set()).add(row.level));
    expect([...levels].filter(([, set]) => set.size > 1).map(([hazard, set]) => [...set].join() + " | " + hazard)).toEqual([]);
  });
  it("나무 가루를 들이마시는 줄은 「중」이다", () => {
    expect(wrong("중", text => breathed.test(text) && wood.test(text) && !mineral.test(text) && !/돌/u.test(text))).toEqual([]);
  });
  it("허리를 다치는 줄은 「중」이다", () => {
    expect(wrong("중", text => /허리(?:를|[와·][가-힣·]+를|와 [가-힣·]+를)? ?(?:다치|다칠|다친|삐)/u.test(text))).toEqual([]);
  });
  // 허리를 함께 적었거나 무거운 것을 드는 줄은 「중」이어도 맞다(85항). 자세 때문에 아픈 것만 남긴다.
  it("같은 자세로 목·어깨 등이 아픈 줄은 「하」다", () => {
    expect(wrong("하", text => /자세/u.test(text) && /아플|아프|뻐근|결릴|저릴/u.test(text) && !/허리|들어|옮기|옮겨|나르/u.test(text))).toEqual([]);
  });
  it("눈이 피로한 줄은 「하」다", () => {
    expect(wrong("하", text => /눈[이의]? ?(?:피로|침침|피곤)/u.test(text) && !/다칠|다치/u.test(text))).toEqual([]);
  });
  it("§105 스트레스만 겪으면 「하」, 중식당의 폭언과 밀침은 「중」이다", () => {
    // The §123 levels apply only to the stage6 sites checked in delta21-ship-text.
    const pushed = /손님의 폭언과 밀침/u;
    const abuse = /욕설|폭언|위협/u, symptoms = /불안|불면|수면 장애|(?:정신적|심리적) 충격|정신건강.*악화/u;
    expect(wrong("하", text => abuse.test(text) && /정신적 고통|소진|스트레스|심리적 부담/u.test(text) && !symptoms.test(text))).toEqual([]);
    expect(wrong("중", text => pushed.test(text))).toEqual([]);
  });
  it("몸을 부딪히는 줄도 「하」가 아니고, 판금 공장의 운반대 끼임은 「중」이다", () => {
    expect(rows.filter(row => /부딪/u.test(row.hazard) && row.level === "하").map(row => row.where + " | " + row.hazard)).toEqual([]);
    expect(wrong("중", text => /기계 몸체와 운반대 사이에 몸이 끼일/u.test(text))).toEqual([]);
  });
});

// delta_21 106항의 정확한 목록(fill/final_all/hide.json, 「업종:유형|일 번호」 856개)과 명세에 따로 적은 솜 염색공장의 두 일.
describe("§106 하지 않는 일", () => {
  const cotton = "20206/cotton", listed = new Map<string, Set<string>>();
  for (const line of JSON.parse(readFileSync("tests/acceptance/fixtures/delta21-hidden-jobs.json", "utf8")) as string[]) {
    const [, business, typeId, code] = /^([^:]+):([^|]*)\|(.+)$/u.exec(line)!;
    const key = business + "/" + (typeId || "all");
    listed.set(key, (listed.get(key) ?? new Set()).add(code));
  }
  const hidden = live.hidden as Record<string, string[]>, original = { ...hidden };
  const selectionOf = (key: string): Selection => { const [business, typeId] = key.split("/"); return typeId === "all" ? { business } : { business, typeId }; };
  type Menus = { key: string; before: Awaited<ReturnType<typeof jobsOf>>; after: Awaited<ReturnType<typeof jobsOf>> };
  const menus: Menus[] = [];
  const dropped = ["실켓", "가공"];
  beforeAll(async () => {
    for (const [key, codes] of listed) {
      const after = await jobsOf(selectionOf(key));
      // 이번에 뺀 일만 되살린 목록에서 이름과 묶음을 읽는다. 솜 염색공장은 두 일의 번호를 명세가 적지 않아 모두 되살린다.
      hidden[key] = key === cotton ? [] : original[key].filter(code => !codes.has(code));
      const before = await jobsOf(selectionOf(key));
      hidden[key] = original[key];
      menus.push({ key, before, after });
    }
  }, 120_000);
  afterAll(() => { Object.assign(hidden, original); });
  const codesIn = (menu: Menus["after"]) => new Set(menu.flatMap(option => [...codesOf(option), ...option.twins ?? []]));

  it("목록의 856개가 고르기 목록에 없다", () => {
    expect([...listed.values()].reduce((sum, codes) => sum + codes.size, 0)).toBe(856);
    expect(menus.flatMap(({ key, after }) => [...listed.get(key)!].filter(code => codesIn(after).has(code)).map(code => key + " " + code))).toEqual([]);
  });
  it("되살린 목록에는 그 일이 실제로 있다(이 시험이 헛돌지 않는다)", () => {
    expect(menus.flatMap(({ key, before }) => [...listed.get(key)!].filter(code => !codesIn(before).has(code)).map(code => key + " " + code))).toEqual([]);
  });
  it("이름이 같은 일은 묶인 번호까지 모두 빠져 일부만 다시 나타나지 않는다", () => {
    // 110항의 예외: 이 업종이 하는 일이고, 줄을 빼서 비게 된 번호만 숨겼다. 남은 번호는 아래에서 따로 본다.
    const kept = "22901/shop · 원자재 입고 T03397";
    const back: string[] = [];
    let seen = 0;
    for (const { key, before, after } of menus) {
      const left = codesIn(after), names = new Set(after.map(nameOf));
      for (const option of before.filter(option => codesOf(option).some(code => listed.get(key)!.has(code)))) {
        seen += 1;
        const codes = codesOf(option).filter(code => left.has(code));
        if (codes.length || names.has(nameOf(option))) back.push(`${key} · ${nameOf(option)} ${codes.join()}`);
      }
    }
    expect(seen).toBeGreaterThan(0);
    expect(back).toEqual([kept]);
  });
  it("§110 귀금속 가게의 「원자재 입고」는 남은 번호에 위험 2줄이 있고, 숨긴 번호는 옛 답에 있어도 줄이 늘지 않는다", async () => {
    const shop = selectionOf("22901/shop"), rows = await linesOf(shop, ["T03397"]);
    expect(rows.filter(row => row.job === "원자재 입고" && !row.blank && !ask.test(row.hazard))).toHaveLength(2);
    expect(rows).toHaveLength(2);
    expect(await linesOf(shop, ["T03397", "T00777"])).toEqual(rows);
  });
  it.each([["20204/socks", "봉제 공장 · 봉제"], ["20401/pellet", ""]])("%s 에서 뺀 일은 옛 답에 남아 있어도 표에 나오지 않는다", async (key, name) => {
    const { before, after } = menus.find(item => item.key === key)!;
    if (name) {
      expect(before.map(nameOf)).toContain(name);
      expect(after.map(nameOf)).not.toContain(name);
    }
    const gone = before.filter(option => codesOf(option).some(code => listed.get(key)!.has(code)));
    expect(gone.length).toBeGreaterThan(0);
    const now = await linesOf(selectionOf(key), after.flatMap(codesOf));
    expect(await linesOf(selectionOf(key), [...after, ...gone].flatMap(codesOf))).toEqual(now);
    // 원래 이름이나 앞말만 다른 같은 일로도 남지 않는다.
    expect(now.map(row => row.job).filter(job => gone.some(option => nameOf(option) === job))).toEqual([]);
  });
  it("솜 염색공장의 고르기 목록에는 「실켓」과 「가공」이 이름으로도 없다", () => {
    const { before, after } = menus.find(item => item.key === cotton)!;
    expect(before.map(nameOf)).toEqual(expect.arrayContaining(dropped));
    expect(after.filter(option => dropped.includes(nameOf(option))).map(option => nameOf(option) + " " + codesOf(option).join())).toEqual([]);
  });
  it("처음부터 골라 두던 일은 솜 염색공장의 「실켓」과 「가공」만 빠진다", () => {
    const gone = menus.flatMap(({ key, before, after }) => {
      const names = new Set(firstOf(after).map(nameOf));
      return before.filter(option => option.initial && !names.has(nameOf(option))).map(option => key + " · " + nameOf(option));
    });
    expect(gone.sort()).toEqual(dropped.map(name => cotton + " · " + name).sort());
  });
});
