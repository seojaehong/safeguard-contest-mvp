import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createFirstTimeSuggest, supabaseHazardSuggestionReader } from "@/lib/risk-v0/hazard-suggest";
import { firstTimeDraft, firstTimeJobs, firstTimePreview } from "@/lib/risk-v0/first-time/assessment";
import { parseFirstTimeAnswers } from "@/lib/risk-v0/first-time/create";
import { industryOptions as options } from "@/lib/risk-v0/first-time/industry-options";
import { findBusinessType, findBusinessTypes, findIndustries, nearestBusinesses, popularBusinesses, suggestIndustries } from "@/lib/risk-v0/first-time/industry-search";
import { readCarry, saveCarry } from "@/lib/risk-v0/first-time/carry";
import { useReview } from "./helpers/use-review";
import { snapshotClient } from "./acceptance/helpers/batch-snapshot";

// Independent expectations for the 45 industries in top30/targets.json, including ambiguous names.
const names = [
  ["온라인 장사", "온라인 쇼핑몰"], ["스마트스토어", "온라인 쇼핑몰"], ["쇼핑몰", "온라인 쇼핑몰"],
  ["화물차 기사", "화물차 운송"], ["짐차", "개인 용달"], ["용달", "개인 용달"],
  ["밥집", "한식당"], ["한정식집", "한식당"], ["국밥집", "한식당"],
  ["굴삭기", "굴착기 기사"], ["포크레인", "굴착기 기사"], ["중장비", "굴착기 기사"],
  ["미용실", "미용실"], ["헤어샵", "미용실"], ["동네 미장원", "미용실"],
  ["관광버스", "전세·통학버스"], ["전세버스", "전세·통학버스"], ["통학버스", "전세·통학버스"],
  ["태양광", "지상 태양광"], ["태양광 발전소", "지상 태양광"], ["소규모 발전소", "지상 태양광"],
  ["카페", "카페"], ["커피숍", "카페"], ["동네 카페", "카페"],
  ["부동산", "부동산 중개"], ["복덕방", "부동산 중개"], ["공인중개사 사무소", "부동산 중개"],
  ["학원", "동네 학원"], ["공부방", "동네 학원"], ["보습학원", "동네 학원"],
  ["마트", "마트·슈퍼"], ["슈퍼", "마트·슈퍼"], ["동네 슈퍼", "마트·슈퍼"],
  ["술집", "술집·호프집"], ["호프집", "술집·호프집"], ["막걸리집", "술집·호프집"],
  ["옷가게", "옷가게"], ["옷집", "옷가게"], ["보세옷집", "옷가게"],
  ["정육점", "정육점"], ["청과상", "과일·채소가게"], ["반찬가게", "반찬가게"],
  ["도배사", "도배 시공"], ["페인트공", "건물 페인트"], ["인테리어", "실내 인테리어"],
  ["중국집", "중식당"], ["일식집", "일식집·이자카야"], ["이자카야", "일식집·이자카야"],
  ["건물주", "주택·상가 임대"], ["빌라 임대", "주택·상가 임대"], ["상가 임대", "주택·상가 임대"],
  ["교회", "교회·성당"], ["성당", "교회·성당"], ["사찰", "사찰"],
  ["동네병원", "의원"], ["내과", "의원"], ["의원", "의원"],
  ["치킨집", "치킨집"], ["피자집", "피자집"], ["햄버거 가게", "햄버거집"],
  ["협회", "협회·동호회"], ["동호회", "협회·동호회"], ["친목회", "협회·동호회"],
  ["모텔", "숙박업소"], ["펜션", "숙박업소"], ["게스트하우스", "숙박업소"],
  ["퀵서비스", "오토바이 퀵 기사"], ["당일배송", "택배기사"], ["소화물 배송", "택배기사"],
  ["식자재 도매", "식자재 도매"], ["청과 도매", "청과 도매"], ["정육 도매", "정육 도매"],
  ["약국", "약국"], ["화장품 가게", "화장품·향수가게"], ["향수 가게", "화장품·향수가게"],
  ["분식집", "분식집·김밥집"], ["김밥집", "분식집·김밥집"], ["떡볶이집", "분식집·김밥집"],
  ["카센터", "카센터"], ["자동차 정비소", "카센터"], ["세차장", "세차장"],
  ["설비공", "건물 배관공사"], ["에어컨 설치", "에어컨 설치·수리"], ["보일러 기사", "가스보일러 기사"],
  ["기계상", "기계·장비 도매"], ["장비 도매", "기계·장비 도매"], ["공구 도매", "공구 도매"],
  ["헬스장", "헬스장"], ["실내골프장", "실내골프장"], ["볼링장", "볼링장"],
  ["어린이집", "어린이집"], ["민간어린이집", "어린이집"], ["보육원", "보육원·아동시설"],
  ["주간보호센터", "노인 주간보호"], ["장애인복지센터", "장애인 주간활동"], ["사회복지관", "사회복지관"],
  ["상가 관리", "건물 관리사무소"], ["건물관리", "건물 관리사무소"], ["관리사무소", "건물 관리사무소"],
  ["토목업체", "토목·굴착공사"], ["도로공사", "도로 포장공사"], ["건설사", "건축공사"],
  ["전기공사", "건물 전기공사"], ["전기공", "건물 전기공사"], ["전기업체", "건물 전기공사"],
  ["열처리", "금속 열처리"], ["도금공장", "전기도금 공장"], ["금속가공", "정밀 가공소"],
  ["신협", "신협·새마을금고"], ["새마을금고", "신협·새마을금고"], ["상호금융", "신협·새마을금고"],
  ["개발사", "소프트웨어 개발사"], ["SI 회사", "소프트웨어 개발사"], ["소프트웨어 회사", "소프트웨어 개발사"],
  ["세무사", "세무·회계사무소"], ["세무회계", "세무·회계사무소"], ["회계사무소", "세무·회계사무소"],
  ["빵집", "빵집·베이커리"], ["베이커리", "빵집·베이커리"], ["제과점", "빵집·베이커리"],
  ["요양원", "요양원"], ["노인요양원", "요양원"], ["노인요양시설", "요양원"],
  ["철공소", "철구조물 제작·설치"], ["철구조물 공장", "철구조물 제작·설치"], ["금속공장", "철구조물 제작·설치"],
  ["보험설계사", "보험대리점"], ["보험대리점", "보험대리점"], ["보험회사", "보험사 지점"],
  ["은행", "은행 지점"], ["은행 지점", "은행 지점"], ["시중은행", "은행 지점"],
  ["설계사무소", "엔지니어링 회사"], ["엔지니어링", "엔지니어링 회사"], ["기술사무소", "엔지니어링 회사"],
] as const;

const labels = [
  "온라인 쇼핑몰",
  "한식당",
  "카페",
  "마트·슈퍼", "편의점",
  "술집·호프집",
  "옷가게",
  "정육점", "과일·채소가게", "반찬가게", "수산물가게",
  "중식당", "일식집·이자카야",
  "치킨집", "피자집", "햄버거집",
  "식자재 도매", "청과 도매", "정육 도매",
  "약국", "화장품·향수가게",
  "분식집·김밥집", "배달전문점",
  "기계·장비 도매", "공구 도매",
  "빵집·베이커리",
  "화물차 운송", "개인 용달",
  "굴착기 기사", "로더 기사",
  "전세·통학버스",
  "지상 태양광", "지붕 태양광",
  "건물 페인트", "실내 인테리어", "도배 시공",
  "택배기사", "오토바이 퀵 기사",
  "카센터", "판금·도장소", "세차장", "자동차 광택점", "오일 교환점",
  "건물 배관공사", "에어컨 설치·수리", "가스보일러 기사",
  "도로 포장공사", "토목·굴착공사",
  "건물 전기공사",
  "금속 열처리", "전기도금 공장", "용융도금 공장", "도금 폐수처리", "정밀 가공소", "금속 성형공장", "판금·용접 공장",
  "철구조물 제작·설치",
  "미용실",
  "부동산 중개",
  "동네 학원",
  "주택·상가 임대",
  "교회·성당", "사찰",
  "의원",
  "협회·동호회",
  "숙박업소",
  "헬스장", "실내골프장", "볼링장",
  "어린이집", "보육원·아동시설",
  "노인 주간보호", "장애인 주간활동", "사회복지관",
  "건물 관리사무소", "시설관리",
  "신협·새마을금고",
  "소프트웨어 개발사",
  "세무·회계사무소",
  "요양원",
  "보험대리점", "보험사 지점",
  "은행 지점",
  "엔지니어링 회사",
];

describe("사장님이 쓰는 이름으로 찾기", () => {
  it("covers the full sample and keeps the browser dictionary small", () => {
    expect(new Set(names.map(([name]) => name)).size).toBe(135);
    expect(new Set(labels).size).toBe(84);
    expect(gzipSync(JSON.stringify(options)).length).toBeLessThanOrEqual(60000);
  });
  it.each(names)("%s → %s", (query, label) => {
    expect(findBusinessType(options, query)?.type.label).toBe(label);
  });
  it("normalizes spelling, matches stems from two letters and offers distinct alternatives", () => {
    const labelsFor = (q: string) => findBusinessTypes(options, q).map(m => m.type.label);
    expect(labelsFor("카")).toEqual([]);
    expect(labelsFor("미용")[0]).toBe("미용실");
    expect(labelsFor(" cA·F e ")[0]).toBe("카페");
    for (const suffix of ["집", "가게", "점", "업", "소", "업체", "사무소"]) {
      expect(labelsFor("세탁" + suffix)[0]).toBe("세탁소");
    }
    expect(labelsFor("화물차")).toEqual(["화물차 운송", "개인 용달"]);
    expect(labelsFor("객실임대")).toEqual(["숙박업소", "주택·상가 임대"]);
    expect(labelsFor("이자카야")).toEqual(["일식집·이자카야", "술집·호프집"]);
    expect(labelsFor("공방")).toHaveLength(10);
    for (const query of ["건설사", "건설회사"]) {
      expect(labelsFor(query)).toEqual(["건축공사", "토목·굴착공사"]);
      expect(findIndustries(options, query).map(o => o.label)).toContain("건축공사");
    }
    expect(labelsFor("피부관리실")).not.toContain("미용실");
    expect(labelsFor("정육점")).toEqual(["정육점"]);
    expect(nearestBusinesses(options, "미용싫")[0]?.type.label).toBe("미용실");
    expect(nearestBusinesses(options, "미용싫").length).toBeLessThanOrEqual(3);
    expect(nearestBusinesses(options, "없는사업xyz")).toEqual([]);
    expect(popularBusinesses(options).map(m => m.type.label)).toEqual(
      ["한식당", "카페", "미용실", "온라인 쇼핑몰", "학원·공부방", "화물 운송"]);
  });
  it.each([
    ["56221", "커피 전문점", "카페"], ["56111", "한식 일반 음식점업", "한식당"],
    ["56122", "일식 음식점업", "일식집·이자카야"], ["56161", "피자 전문점", "피자집"],
    ["47912", "전자상거래 소매업", "온라인 쇼핑몰"], ["47213", "수산물 소매업", "수산물가게"],
    ["96112", "두발 미용업", "미용실"], ["85501", "일반 교습학원", "동네 학원"]
  ])("orders workplace choices for %s %s", (ksicCode, industry, first) => {
    expect(suggestIndustries(options, { ksicCode, industry, restaurant: false })[0].types?.[0]?.label).toBe(first);
  });
  it("ranks the named restaurant when only the accident code is present", () => {
    const found = { industry: "한식 일반 음식점업", industryCode: "91002", restaurant: true };
    expect(suggestIndustries(options, found)[0].types?.[0].label).toBe("한식당");
  });
  it("redirects retired addresses without changing legacy restaurant answers", () => {
    for (const [business, typeId, next, id] of [["91101", "room", "91002", "stay"], ["20001", "butcher", "91001", "butcher"]]) {
      const answers = { business, typeId, jobs: ["T01165"], rowAnswers: {} };
      const storage = { getItem: () => JSON.stringify({ v: 3, savedAt: 10, answers }), removeItem: () => undefined };
      const resumed = readCarry(storage, 11, () => true);
      expect(resumed).toMatchObject({ business: next, typeId: id });
      expect(parseFirstTimeAnswers({ ...resumed, presence: {} }, { allIndustries: true })).toMatchObject({ business: next, typeId: id });
    }
    const answers = { business: "korean", jobs: ["cooking"], rowAnswers: {} };
    const storage = { getItem: () => JSON.stringify({ v: 3, savedAt: 10, answers }), removeItem: () => undefined };
    expect(readCarry(storage, 11, () => true)).toEqual(answers);
  });
  it("retains an excluded guest row when the room rental type becomes lodging", async () => {
    let packet: string | null = null;
    const storage = {
      getItem: () => packet,
      setItem: (_key: string, text: string) => { packet = text; },
      removeItem: () => { packet = null; }
    };
    const job = "S-f874ed62356f956a";
    const key = job + ":C-OTHER-PERSON-CUSTOMER_SERVICE";
    saveCarry(storage, { business: "91101", typeId: "room", jobs: ["T01165", job], presence: { [key]: "no" } }, 10);
    const resumed = readCarry(storage, 11, () => true);
    expect(resumed).toMatchObject({ business: "91002", typeId: "stay", jobs: [job], rowAnswers: { [key]: { value: "no" } } });
    const answers = parseFirstTimeAnswers({ ...resumed, presence: { [key]: "no" } }, { allIndustries: true });
    expect(await firstTimeDraft({ answers, suggest: async () => [] })).toMatchObject({ excluded: 1, rows: [] });
  });
});

describe("첫 제안에서 실제로 담기는 일과 위험", () => {
  const reader = supabaseHazardSuggestionReader(snapshotClient().client);
  const suggest = createFirstTimeSuggest(reader, { excludeNoncommercial: true });
  it.each(labels)("%s", async label => {
    const match = findBusinessType(options, label);
    expect(match?.type.label).toBe(label);
    const { industry: { id: business }, type: { id: typeId } } = match!;
    const choices = await firstTimeJobs(business, reader.firstTimeIndustry, typeId);
    const jobs = choices.filter(j => j.initial).flatMap(j => j.codes ?? [j.id]);
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.length).toBeLessThanOrEqual(40);
    expect(new Set(jobs).size).toBe(jobs.length);
    const answers = parseFirstTimeAnswers({ business, typeId, jobs, presence: {} }, { allIndustries: true });
    const input = { answers, suggest, guest: true as const, readIndustry: reader.firstTimeIndustry };
    const { rows } = await firstTimePreview(input);
    expect(rows.length).toBeGreaterThanOrEqual(8);
    const complete = rows.filter(row => row.hazard.trim() && !row.hazard.includes("현장에서 확인해 적어 주세요") && row.controlMeasure.trim());
    expect(complete, label + " " + complete.length + "/" + rows.length).toHaveLength(rows.length);
    expect(new Set(rows.map(r => r.key)).size).toBe(rows.length);
    expect(new Set(rows.map(r => r.hazard)).size).toBe(rows.length);
    const draft = await firstTimeDraft(input);
    expect(draft.rows).toHaveLength(rows.length);
    expect(draft.rows.filter(r => !r.placeholder).map(r => r.fields.hazard)).toEqual(rows.map(r => r.hazard));
    expect(draft.rows.every(r => r.origin.typeId === typeId)).toBe(true);
    if (jobs.every(id => id.startsWith("S-"))) {
      const offline = async () => { throw new Error("offline"); };
      expect((await firstTimePreview({ answers, guest: true, suggest: offline, readIndustry: offline })).rows).toEqual(rows);
    }
  });
  it("keeps the same six jobs and 37 complete restaurant sentences", async () => {
    const legacy = await firstTimePreview({ answers: { business: "korean", jobs: ["storage", "prep", "cooking", "serving", "washing", "waste"] }, suggest });
    const current = await firstTimePreview({ answers: { business: "91002", typeId: "korean", jobs: [] }, suggest });
    expect(legacy.rows).toHaveLength(37);
    const pairs = (view: typeof legacy) => view.rows.map(r => [r.hazard, r.controlMeasure]).sort();
    // Answers saved before business types keep their own rows. New risks appear only for the current type.
    const added = useReview.addRows.filter(r => r.typeId === "korean");
    expect(added).toHaveLength(1);
    expect(pairs(current)).toEqual([...pairs(legacy), ...added.map(r => [r.hazard, r.measure])].sort());
  });
  it.each(["korean", "chinese"])("uses a concrete prep sentence for %s", async typeId => {
    const { rows } = await firstTimePreview({ answers: { business: "91002", typeId, jobs: [] }, suggest });
    expect(rows.some(r => r.hazard.includes("전처리 중 근골격계 부담 위험"))).toBe(false);
    expect(rows.some(r => r.hazard.includes("재료를 다듬고 썰다 손목·어깨·허리에 무리"))).toBe(true);
  });
  it.each(["건설사", "건설회사", "건축공사"])("offers representative construction jobs for %s", async query => {
    const option = findIndustries(options, query).find(o => o.label === "건축공사")!;
    expect(option.id).not.toBe("C00012");
    const jobs = await firstTimeJobs(option.id, reader.firstTimeIndustry);
    for (const word of ["비계", "거푸집", "철근", "콘크리트", "벽돌", "방수", "창호", "석고보드", "인양"]) {
      expect(jobs.some(j => j.label.includes(word))).toBe(true);
    }
    const answers = parseFirstTimeAnswers({ business: option.id, jobs: jobs.filter(j => j.initial).flatMap(j => j.codes ?? [j.id]) }, { allIndustries: true });
    const { rows } = await firstTimeDraft({ answers, suggest, guest: true });
    expect(rows.length).toBeGreaterThanOrEqual(8);
    expect(rows).toHaveLength(32);
    expect(rows.every(r => r.fields.controlMeasure && !r.placeholder)).toBe(true);
    expect(new Set(rows.map(r => r.fields.hazard)).size).toBe(rows.length);
  });
  it("does not restore a repeated hazard through another process after exclusion", async () => {
    const answers = { business: "00001", typeId: "bank", jobs: [] };
    const { rows } = await firstTimePreview({ answers, suggest });
    const excluded = rows.find(row => row.hazard.includes("상담 창구와 사무 공간"))!;
    const saved = await firstTimeDraft({ answers: { ...answers, presence: { [excluded.key]: "no" } }, suggest });
    expect(saved.excluded).toBe(1);
    expect(saved.rows.map(r => r.fields.hazard)).not.toContain(excluded.hazard);
  });
});
