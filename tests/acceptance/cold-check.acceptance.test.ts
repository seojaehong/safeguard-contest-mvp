import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import sitemap from "@/app/sitemap";
import {
  COLD_CHECK_AREAS as areas,
  COLD_CHECK_DATES,
  COLD_CHECK_SOURCE_URL,
  coldNotice,
  type ColdCheckArea,
} from "@/lib/cold-check/content";
import {
  FACTORY_CHECK_AREAS as factoryAreas,
  type FactoryCheckItem,
} from "@/lib/factory-check/content";
import {
  EMPTY_STATE,
  parseState,
  summarize,
  visibleItems,
  type Answer,
  type FactoryCheckState,
} from "@/lib/factory-check/result";
import { standaloneToolRoutes } from "@/lib/frontend-design-contract";

const layout = [
  ["clothes", "따뜻한 옷", 2],
  ["shelter", "따뜻한 쉼터와 휴식", 3],
  ["water", "따뜻한 물", 1],
  ["hours", "작업시간대 조정", 3],
  ["emergency", "119 신고", 2],
] as const satisfies readonly [ColdCheckArea["id"], string, number][];

const periods = [
  ["2026-12-30", "2027-01-17"],
  ["2027-01-18", "2027-01-29"],
  ["2027-01-30", "2027-01-31"],
  ["2027-02-01", "2027-02-12"],
  ["2027-02-13", "2027-03-15"],
  ["2027-03-16", "2028-01-01"],
] as const;

const route = "/tools/cold-check";
const storageKey = "safeclaw:cold-check";
const factoryStorageKey = "safeclaw:factory-check:2";
const compact = (text: string) => text.replace(/\s/gu, "");
const forbidden = /감독통과|면제|적법|이행됨|확률|적중률/u;
const diagnosisRequest =
  /(?:병명|질병명|질환명|진단명)(?:을|를|은|는|이|가)?(?:입력해|적어|써주|기재해|알려주|무엇|뭔가)|(?:무슨|어떤)(?:병|질환|질병)(?:을앓|이있|인가요)/u;

const allIds = layout.map(([id]) => id);
const allItems: FactoryCheckItem[] = areas.flatMap(area => area.items);
const factoryItems = factoryAreas.flatMap(area => area.items);

function checkText(value: string, field: string) {
  expect(value, field).toMatch(/\S/u);
  expect(compact(value), field).not.toMatch(forbidden);
}

function contentText(): string[] {
  return areas.flatMap(area => [
    area.label,
    area.pick,
    area.note ?? "",
    ...area.items.flatMap(item => [
      item.question,
      item.how,
      item.today,
      item.fix,
      item.proof,
      item.skip ?? "",
      ...item.laws.map(law => [law.law, law.article, law.title].join(" ")),
    ]),
  ]);
}

// The cold-work amendment took effect on 2026-12-31 (MOEL Ordinance No. 498).
// Nothing may still describe it as a draft or as pending.
const draftStatus =
  /입법예고|개정안|개정(?:중|절차|예정|진행|을앞두|되기전)|아직(?:개정|공포|시행)되지|공포(?:전|예정|되기전|되면)|미공포|시행예정|현행조문이아니/u;
const article563 = /(?:^|[^\d])제?563조(?!의\d)/u;
const rule563Title = "한랭장해한파장해예방조치";
const ruleName = /산업안전보건기준에관한규칙|안전보건규칙/u;
// Avoid hours such as "3시간" and "13시"; catch "오전 3시", "3~9시", "09:00".
const clockTime = /(?:^|[^\d])0?[39](?::00)?시(?!간)|(?:^|[^\d])0?[39]:00/u;
const legalDuty = /의무|법|규칙/u;
// "방법" and "규칙적" are ordinary words, not legal claims.
const notLegal = /방법|해법|문법|어법|규칙적/gu;

const normalizeTitle = (text: string) => compact(text).replace(/[·ㆍ・‧∙]/gu, "");
const sentences = (text: string) =>
  compact(text).split(/[.!?。！？]/u).filter(sentence => sentence.length > 0);

function claimsDraft(value: string): boolean {
  return draftStatus.test(compact(value));
}

// Recommended hours are MOEL guidance, not a rule. Do not put them in a
// sentence that also speaks of duty, law, or rule.
function callsClockTimeDuty(value: string): boolean {
  return sentences(value).some(sentence =>
    clockTime.test(sentence) && legalDuty.test(sentence.replace(notLegal, "")),
  );
}

type ColdLaw = FactoryCheckItem["laws"][number];

function cites563(law: ColdLaw): boolean {
  return article563.test(compact(law.article));
}

function lawLine(law: ColdLaw): string {
  return [law.law, law.article, law.title].join(" ");
}

describe("한파 5대 수칙 점검 자료", () => {
  it("다섯 수칙의 이름과 순서, 수칙별 문항 수가 맞는다", () => {
    expect(areas.map(area => [area.id, area.label, area.items.length])).toEqual(layout);
    expect(allItems).toHaveLength(11);
  });

  it("문항 식별자는 자료 순서 그대로 K1부터 K11까지 한 번씩 나온다", () => {
    expect(allItems.map(item => item.id)).toEqual(
      Array.from({ length: 11 }, (_, index) => `K${index + 1}`),
    );
  });

  it("영역과 문항의 필수 문구가 있고 근거가 없을 때도 배열을 준다", () => {
    for (const area of areas) {
      checkText(area.label, area.id);
      expect(typeof area.pick, area.id).toBe("string");
      if (area.note !== undefined) expect(typeof area.note, area.id).toBe("string");

      for (const item of area.items) {
        for (const key of ["question", "how", "today", "fix", "proof"] as const) {
          checkText(item[key], `${item.id}.${key}`);
        }
        expect(Array.isArray(item.laws), item.id).toBe(true);
        for (const law of item.laws) {
          checkText(law.article, `${item.id}.article`);
          checkText(law.title, `${item.id}.title`);
        }
        if (item.skip !== undefined) checkText(item.skip, `${item.id}.skip`);
      }
    }
  });

  it("금지어가 없고 병 이름을 묻거나 적으라고 하지 않는다", () => {
    for (const value of contentText()) {
      expect(compact(value)).not.toMatch(forbidden);
      expect(compact(value)).not.toMatch(diagnosisRequest);
    }
  });

  it("옷·여분·휴식·작업시간대·119 신고·증상 알리기에는 제563조와 그 제목을 근거로 단다", () => {
    const byId = new Map(allItems.map(item => [item.id, item]));
    for (const id of ["K1", "K2", "K5", "K8", "K10", "K11"]) {
      const item = byId.get(id);
      expect(item, id).toBeDefined();
      const matches = (item?.laws ?? []).filter(cites563);
      expect(matches.map(lawLine), `${id} 제563조`).not.toEqual([]);
      for (const law of matches) {
        expect(compact(law.law ?? ""), `${id} ${lawLine(law)}`).toMatch(ruleName);
        expect(normalizeTitle(law.title), `${id} ${lawLine(law)}`).toContain(rule563Title);
      }
    }
  });

  it("쉼터 난방·물·특보 담당자에는 제563조를 근거로 달지 않는다", () => {
    const byId = new Map(allItems.map(item => [item.id, item]));
    for (const id of ["K4", "K6", "K7"]) {
      const item = byId.get(id);
      expect(item, id).toBeDefined();
      const lines = (item?.laws ?? []).map(lawLine);
      expect(lines.filter(line => article563.test(compact(line))), id).toEqual([]);
    }
  });

  it("규칙이 아직 개정 중·입법예고·공포 전이라는 말이 자료 어디에도 없다", () => {
    expect(contentText().filter(claimsDraft)).toEqual([]);
  });

  it("오전 3시·9시 같은 시각을 법·규칙상 의무라고 한 문장이 없다", () => {
    expect(contentText().filter(callsClockTimeDuty)).toEqual([]);
  });

  it("사전점검·집중감독·대책 종료 날짜와 노동부 보도자료 번호가 맞는다", () => {
    expect(COLD_CHECK_DATES).toEqual({
      precheck: ["2027-01-18", "2027-01-29"],
      inspection: ["2027-02-01", "2027-02-12"],
      seasonEnd: "2027-03-15",
    });
    const source = new URL(COLD_CHECK_SOURCE_URL);
    expect(source.hostname).toMatch(/(?:^|\.)moel\.go\.kr$/iu);
    expect(source.searchParams.get("news_seq")).toBe("20249");
  });
});

describe("한국 날짜에 따른 한파 안내", () => {
  it.each(periods)("%s부터 %s까지 양 끝이 같은 구간의 안내이다", (first, last) => {
    const start = coldNotice(first);
    const end = coldNotice(last);
    checkText(start, first);
    checkText(end, last);
    expect(compact(end)).toBe(compact(start));
    expect([start, end].filter(claimsDraft)).toEqual([]);
    expect([start, end].filter(callsClockTimeDuty)).toEqual([]);
  });

  it("여섯 구간의 안내가 모두 다르고 경계 다음 날에는 새 안내로 바뀐다", () => {
    const notices = periods.map(([first]) => compact(coldNotice(first)));
    expect(new Set(notices).size).toBe(6);

    for (let index = 1; index < periods.length; index++) {
      const previous = periods[index - 1][1];
      const next = periods[index][0];
      expect(compact(coldNotice(previous)), `${previous} → ${next}`)
        .not.toBe(compact(coldNotice(next)));
    }
  });
});

describe("한파 자료를 둘째 인자로 준 집계", () => {
  it("고른 영역만 자료 순서대로 보이고 6+1 영역과 모르는 영역은 무시한다", () => {
    for (let mask = 0; mask < 2 ** allIds.length; mask++) {
      const selected = allIds.filter((_, index) => mask & (1 << index)).reverse();
      const expected = areas
        .filter(area => selected.includes(area.id))
        .flatMap(area => area.items);
      const state: FactoryCheckState = {
        areas: ["crane", ...selected, "unknown"],
        answers: { C1: "no", F1: "unsure" },
      };

      expect(visibleItems(state, areas), selected.join(",")).toEqual(expected);
      expect(summarize(state, areas)).toMatchObject({
        total: expected.length,
        skipped: 0,
        answered: 0,
        yes: 0,
        todo: [],
        unsure: [],
        unanswered: expected,
        complete: false,
      });
    }
  });

  it("고칠 것·모르겠다고 한 것·답하지 않은 것을 구분하고 고르지 않은 문항의 답은 세지 않는다", () => {
    const state: FactoryCheckState = {
      areas: ["emergency", "crane", "water", "clothes"],
      answers: {
        K1: "no", K2: "yes", K3: "no", K6: "unsure", K10: "yes",
        C1: "no", C2: "unsure", C3: "yes", F1: "no",
      },
    };

    expect(visibleItems(state, areas).map(item => item.id)).toEqual([
      "K1", "K2", "K6", "K10", "K11",
    ]);

    const result = summarize(state, areas);
    expect(result).toMatchObject({
      total: 5, skipped: 0, answered: 4, yes: 2, complete: false,
    });
    expect(result.todo.map(item => item.id)).toEqual(["K1"]);
    expect(result.unsure.map(item => item.id)).toEqual(["K6"]);
    expect(result.unanswered.map(item => item.id)).toEqual(["K11"]);
  });

  it("마지막 문항까지 답해야 완료되고 세 종류의 답을 각각 집계한다", () => {
    for (const answer of ["yes", "no", "unsure"] as const) {
      const answers: Record<string, Answer> = {};
      for (const item of allItems.slice(0, -1)) answers[item.id] = answer;
      const state = { areas: allIds, answers };

      expect(summarize(state, areas)).toMatchObject({
        total: 11,
        answered: 10,
        unanswered: [allItems[10]],
        complete: false,
      });

      answers.K11 = answer;
      const result = summarize(state, areas);
      expect(result).toMatchObject({
        total: 11,
        skipped: 0,
        answered: 11,
        yes: answer === "yes" ? 11 : 0,
        todo: answer === "no" ? allItems : [],
        unsure: answer === "unsure" ? allItems : [],
        unanswered: [],
        complete: true,
      });
    }
  });

  it("일부 문항에서만 해당 없음을 복원하고 해당 문항은 집계에서 뺀다", () => {
    const skippable = allItems.filter(item => item.skip);
    const required = allItems.filter(item => !item.skip);
    expect(skippable.length).toBeGreaterThan(0);
    expect(required.length).toBeGreaterThan(0);

    const raw = JSON.stringify({
      areas: allIds,
      answers: Object.fromEntries(allItems.map(item => [item.id, "skip"])),
    });
    const restored = parseState(raw, areas);
    expect(restored.answers).toEqual(
      Object.fromEntries(skippable.map(item => [item.id, "skip"])),
    );
    expect(visibleItems(restored, areas)).toEqual(allItems);
    expect(summarize(restored, areas)).toMatchObject({
      total: required.length,
      skipped: skippable.length,
      answered: 0,
      yes: 0,
      todo: [],
      unsure: [],
      unanswered: required,
      complete: false,
    });

    for (const item of required) restored.answers[item.id] = "yes";
    expect(summarize(restored, areas)).toMatchObject({
      total: required.length,
      skipped: skippable.length,
      answered: required.length,
      yes: required.length,
      unanswered: [],
      complete: true,
    });
  });

  it("둘째 인자로 일부 자료만 주면 그 안의 영역과 문항만 읽고 집계한다", () => {
    const subset = areas.filter(area => area.id === "water");
    const state: FactoryCheckState = {
      areas: ["clothes", "water", "crane"],
      answers: { K1: "no", K6: "yes", C1: "unsure" },
    };

    expect(visibleItems(state, subset)).toEqual(subset[0].items);
    expect(parseState(JSON.stringify(state), subset)).toEqual({
      areas: ["water"],
      answers: { K6: "yes" },
    });
    expect(summarize(state, subset)).toMatchObject({
      total: 1, answered: 1, yes: 1, skipped: 0,
      todo: [], unsure: [], unanswered: [], complete: true,
    });
  });
});

describe("한파와 제조업 6+1의 답 분리", () => {
  const factoryIds = factoryAreas.map(area => area.id);
  const options: Answer[] = ["yes", "no", "unsure"];
  const coldAnswers: Record<string, Answer> = {};
  const factoryAnswers: Record<string, Answer> = {};

  allItems.forEach((item, index) => {
    coldAnswers[item.id] = options[index % options.length];
  });
  factoryItems.forEach((item, index) => {
    factoryAnswers[item.id] = options[index % options.length];
  });

  const mixed: FactoryCheckState = {
    areas: [...factoryIds, ...allIds, "unknown"],
    answers: { ...factoryAnswers, ...coldAnswers },
    answeredOn: "2027-01-18",
  };

  it("같은 저장값을 한파 자료로 읽으면 한파 다섯 영역과 11개 답만 남는다", () => {
    const restored = parseState(JSON.stringify(mixed), areas);
    expect(restored).toEqual({
      areas: allIds,
      answers: coldAnswers,
      answeredOn: mixed.answeredOn,
    });
    expect(visibleItems(restored, areas)).toEqual(allItems);
    expect(summarize(restored, areas)).toMatchObject({
      total: 11, answered: 11, yes: 4, skipped: 0,
      unanswered: [], complete: true,
    });
  });

  it("둘째 인자를 생략하면 기존 일곱 영역과 32개 답만 읽고 집계한다", () => {
    expect(factoryAreas.map(area => area.id)).toEqual([
      "crane", "forklift", "truck", "stack", "height", "fire", "lockout",
    ]);
    expect(factoryItems).toHaveLength(32);

    const restored = parseState(JSON.stringify(mixed));
    expect(restored).toEqual({
      areas: factoryIds,
      answers: factoryAnswers,
      answeredOn: mixed.answeredOn,
    });
    expect(visibleItems(mixed)).toEqual(factoryItems);
    expect(summarize(mixed)).toMatchObject({
      total: 32,
      skipped: 0,
      answered: 32,
      yes: 11,
      todo: factoryItems.filter(item => factoryAnswers[item.id] === "no"),
      unsure: factoryItems.filter(item => factoryAnswers[item.id] === "unsure"),
      unanswered: [],
      complete: true,
    });
    expect(summarize(restored)).toEqual(summarize(mixed));
  });

  it("상대 점검의 저장값만 있으면 양쪽 모두 빈 상태이고 완료되지 않는다", () => {
    const cold = { areas: allIds, answers: coldAnswers };
    const factory = { areas: factoryIds, answers: factoryAnswers };

    expect(parseState(JSON.stringify(factory), areas)).toEqual(EMPTY_STATE);
    expect(parseState(JSON.stringify(cold))).toEqual(EMPTY_STATE);
    expect(visibleItems(factory, areas)).toEqual([]);
    expect(visibleItems(cold)).toEqual([]);

    for (const result of [summarize(factory, areas), summarize(cold)]) {
      expect(result).toMatchObject({
        total: 0, skipped: 0, answered: 0, yes: 0,
        todo: [], unsure: [], unanswered: [], complete: false,
      });
    }
  });

  it("깨진 저장값은 비우고 모르는 영역·문항·답만 버린다", () => {
    for (const raw of [null, "", "{", "null", "false", "42", "[]", "{}"]) {
      expect(parseState(raw, areas), String(raw)).toEqual(EMPTY_STATE);
      expect(parseState(raw), String(raw)).toEqual(EMPTY_STATE);
    }

    const raw = JSON.stringify({
      areas: ["unknown", "clothes", "crane", null, "K1"],
      answers: {
        K1: "yes", K2: "no", K3: "maybe", K4: null, K5: false,
        K0: "yes", K12: "no", C1: "unsure", unknown: "yes",
      },
    });
    expect(parseState(raw, areas)).toEqual({
      areas: ["clothes"], answers: { K1: "yes", K2: "no" },
    });
    expect(parseState(raw)).toEqual({
      areas: ["crane"], answers: { C1: "unsure" },
    });
  });
});

async function firstScreen(kind: "cold" | "factory" = "cold") {
  const fetchSpy = vi.fn(() => {
    throw new Error(`Unexpected fetch in ${kind} check`);
  });
  vi.stubGlobal("fetch", fetchSpy);
  try {
    const Screen = kind === "cold"
      ? (await import("@/components/ColdCheck")).ColdCheck
      : (await import("@/components/FactoryCheck")).FactoryCheck;
    const html = renderToStaticMarkup(createElement(Screen));
    expect(fetchSpy).not.toHaveBeenCalled();

    const doc = new DOMParser().parseFromString(`<main>${html}</main>`, "text/html");
    return {
      text: compact(doc.documentElement?.textContent ?? ""),
      elements: Array.from(doc.getElementsByTagName("*")),
    };
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("저장된 답이 없는 한파 점검 첫 화면", () => {
  it("고르는 체크가 없고 점검 시작 단추를 처음부터 누를 수 있다", async () => {
    const { elements } = await firstScreen();
    const choices = elements.filter(el =>
      (el.tagName === "input" && ["checkbox", "radio"].includes(el.getAttribute("type") ?? "")) ||
      ["checkbox", "radio"].includes(el.getAttribute("role") ?? "") ||
      el.hasAttribute("aria-pressed"),
    );
    expect(choices).toHaveLength(0);

    const start = elements.find(el =>
      (el.tagName === "button" || el.getAttribute("role") === "button" ||
        (el.tagName === "input" && ["button", "submit"].includes(el.getAttribute("type") ?? ""))) &&
      compact(el.textContent || el.getAttribute("aria-label") || el.getAttribute("value") || "")
        .includes(compact("점검 시작")),
    );
    expect(start).toBeDefined();
    expect(start?.hasAttribute("disabled")).toBe(false);
    expect(start?.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("다섯 수칙 이름과 기간 안내, 브라우저에만 답이 남는다는 말이 있고 개정 중이라는 말은 없다", async () => {
    const { text } = await firstScreen();
    for (const [id, label] of layout) {
      expect(text, id).toContain(compact(label));
    }
    expect(
      periods.some(([first]) => text.includes(compact(coldNotice(first)))) ||
      /사전점검기간|집중감독기간|한파대책기간/u.test(text),
    ).toBe(true);
    expect(text).toMatch(/브라우저(?:안)?(?:에|에서)?만/u);
    expect(text).not.toMatch(forbidden);
    expect(text).not.toMatch(diagnosisRequest);
    expect(claimsDraft(text)).toBe(false);
  });

  it("제563조, 시행일 2026년 12월 31일, 한파특보가 내린 때의 의무라는 조건을 보인다", async () => {
    const { text } = await firstScreen();
    expect(text).toMatch(article563);

    const effective = /2026(?:년|[.\-/])0?12(?:월|[.\-/])31일?/u;
    expect(
      sentences(text).some(sentence => effective.test(sentence) && sentence.includes("시행")),
    ).toBe(true);

    const warning = /한파특보[^.!?]{0,12}(?:발효|내린|내려진|내려지|발령|뜬|뜨면|때|시)/u;
    expect(
      sentences(text).some(sentence =>
        warning.test(sentence) && /의무|해야|지켜야|563조/u.test(sentence),
      ),
    ).toBe(true);
  });

  it("오전 3시·9시 같은 시각을 법·규칙상 의무라고 한 문단이 없다", async () => {
    const { elements } = await firstScreen();
    const blockTags = new Set([
      "p", "li", "div", "ul", "ol", "dl", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6",
      "section", "article", "header", "footer", "aside", "nav", "main", "table", "tr",
      "td", "th", "details", "summary", "form", "fieldset", "blockquote", "figcaption",
    ]);
    // Innermost blocks: sibling headings are not merged into one sentence.
    const blocks = elements.filter(el =>
      blockTags.has(el.tagName.toLowerCase()) &&
      !Array.from(el.getElementsByTagName("*")).some(child =>
        blockTags.has(child.tagName.toLowerCase()),
      ),
    );
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.map(el => el.textContent ?? "").filter(callsClockTimeDuty)).toEqual([]);
  });

  it("노동부 출처와 자체 점검의 한계를 명세 문장 그대로 표시한다", async () => {
    const { text, elements } = await firstScreen();
    const notice = compact(
      "노동부 자료를 바탕으로 SafeClaw가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아니에요",
    );
    expect(text).toContain(notice);

    const sourceLink = elements.some(el =>
      el.tagName === "a" && el.getAttribute("href") === COLD_CHECK_SOURCE_URL,
    );
    const attribution = text.replace(notice, "");
    expect(
      sourceLink ||
      attribution.includes(COLD_CHECK_SOURCE_URL) ||
      attribution.includes("노동부"),
    ).toBe(true);
  });
});

// SSR does not execute effects or event handlers. Follow component imports and
// inspect executable syntax, excluding comments and type-only declarations.
function inspectComponents(entry: string) {
  const root = resolve("components");
  const seen = new Set<string>();
  const copy: string[] = [];
  const network: string[] = [];
  const nodes: ts.Node[] = [];
  const identifiers = new Set<string>();
  const apis = new Set([
    "fetch", "sendBeacon", "XMLHttpRequest", "WebSocket", "EventSource", "WebTransport",
  ]);
  const options: ts.CompilerOptions = {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    baseUrl: process.cwd(),
    paths: { "@/*": ["*"] },
    jsx: ts.JsxEmit.Preserve,
    allowJs: true,
  };

  function scan(fileName: string) {
    const path = resolve(fileName);
    if (seen.has(path)) return;
    seen.add(path);

    const file = ts.createSourceFile(
      path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true,
    );

    function follow(specifier: ts.Expression | undefined) {
      if (!specifier || !ts.isStringLiteralLike(specifier)) return;
      const name = specifier.text;
      if (!name.startsWith(".") && !name.startsWith("@/components")) return;

      const target = ts.resolveModuleName(name, path, options, ts.sys).resolvedModule;
      if (!target) return;
      const next = resolve(target.resolvedFileName);
      if (
        next.startsWith(root + sep) &&
        /\.[cm]?[jt]sx?$/iu.test(next) &&
        !next.endsWith(".d.ts")
      ) {
        scan(next);
      }
    }

    function report(node: ts.Node) {
      const location = file.getLineAndCharacterOfPosition(node.getStart(file));
      network.push(`${path}:${location.line + 1} ${node.getText(file)}`);
    }

    function visit(node: ts.Node): void {
      if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
        return;
      }

      if (ts.isImportDeclaration(node)) {
        if (!node.importClause?.isTypeOnly) follow(node.moduleSpecifier);
        return;
      }
      if (ts.isExportDeclaration(node)) {
        if (!node.isTypeOnly) follow(node.moduleSpecifier);
        return;
      }

      nodes.push(node);

      if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
        copy.push(node.text);
      }

      if (ts.isIdentifier(node)) {
        identifiers.add(node.text);
        if (apis.has(node.text) && !ts.isJsxAttribute(node.parent)) report(node);
      }

      if (
        ts.isElementAccessExpression(node) &&
        ts.isStringLiteralLike(node.argumentExpression) &&
        apis.has(node.argumentExpression.text)
      ) {
        report(node);
      }

      if (ts.isCallExpression(node)) {
        const target = node.expression;
        if (
          target.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(target) && target.text === "require")
        ) {
          follow(node.arguments[0]);
        }
      }

      if (
        ts.isJsxAttribute(node) &&
        ts.isIdentifier(node.name) &&
        ["action", "formAction"].includes(node.name.text)
      ) {
        const value = node.initializer;
        const url = value && ts.isJsxExpression(value) ? value.expression : value;
        if (url && ts.isStringLiteralLike(url) && url.text && !url.text.startsWith("#")) {
          report(node);
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(file);
  }

  scan(entry);
  return { copy, network, nodes, identifiers };
}

const coldComponent = inspectComponents("components/ColdCheck.tsx");
const factoryComponent = inspectComponents("components/FactoryCheck.tsx");

describe("한파 점검 컴포넌트와 불러오는 하위 컴포넌트", () => {
  it("답하기·결과 화면을 포함한 문구에 금지어와 병명 요구, 개정 중·입법예고라는 말, 시각을 의무라고 한 문장이 없다", () => {
    expect(coldComponent.copy.filter(value => forbidden.test(compact(value)))).toEqual([]);
    expect(coldComponent.copy.filter(value => diagnosisRequest.test(compact(value)))).toEqual([]);
    expect(coldComponent.copy.filter(claimsDraft)).toEqual([]);
    expect(coldComponent.copy.filter(callsClockTimeDuty)).toEqual([]);
  });

  it("이벤트 처리에도 직접 통신 API나 폼 전송 주소가 없다", () => {
    expect(coldComponent.network).toEqual([]);
  });

  it("한파와 6+1은 서로 다른 브라우저 저장 키를 쓴다", () => {
    expect(coldComponent.identifiers.has("localStorage")).toBe(true);
    expect(coldComponent.copy).toContain(storageKey);
    expect(coldComponent.copy).not.toContain(factoryStorageKey);
    expect(factoryComponent.copy).toContain(factoryStorageKey);
    expect(factoryComponent.copy).not.toContain(storageKey);
  });
});

// Follow referenced components and constants so a shared link is valid
// in more than one view without requiring duplicate URL literals.
function hasRouteFrom(nodes: ts.Node[], isView: (node: ts.Node) => boolean): boolean {
  const definitions = new Map<string, ts.Node[]>();

  function register(name: string, body: ts.Node) {
    const existing = definitions.get(name) ?? [];
    existing.push(body);
    definitions.set(name, existing);
  }

  for (const node of nodes) {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      register(node.name.text, node.body);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      register(node.name.text, node.initializer);
    }
  }

  const visited = new Set<ts.Node>();

  function reachesRoute(node: ts.Node): boolean {
    if (visited.has(node)) return false;
    visited.add(node);
    if (ts.isStringLiteralLike(node)) return node.text === route;
    if (ts.isIdentifier(node) && definitions.get(node.text)?.some(reachesRoute)) {
      return true;
    }
    return ts.forEachChild(node, reachesRoute) === true;
  }

  return nodes.filter(isView).some(reachesRoute);
}

describe("한파 점검 경로 등록과 6+1 연결", () => {
  it("사이트맵과 독립 도구 목록에 등록한다", async () => {
    expect((await sitemap()).map(entry => new URL(entry.url).pathname)).toContain(route);
    expect(standaloneToolRoutes).toContain(route);
  });

  it("llms.txt에서 한파 점검 경로를 찾을 수 있다", () => {
    const links = readFileSync("public/llms.txt", "utf8");
    expect(links).toMatch(/(?:^|[\s(<])(?:https?:\/\/[^/\s]+)?\/tools\/cold-check(?=$|[\s)>?#])/mu);
  });

  it("LaunchShell 바닥글에서 한파 점검으로 연결한다", () => {
    const shells = ts.sys.readDirectory(
      resolve("components"),
      [".tsx"],
      undefined,
      ["**/LaunchShell.tsx", "**/LaunchShell/index.tsx"],
    );
    expect(shells.length).toBeGreaterThan(0);

    const linked = shells.some(path => {
      const shell = inspectComponents(path);
      return hasRouteFrom(shell.nodes, node => {
        if (ts.isJsxElement(node)) {
          return /footer/iu.test(node.openingElement.tagName.getText()) ||
            node.openingElement.attributes.properties.some(attribute =>
              ts.isJsxAttribute(attribute) &&
              attribute.name.getText() === "role" &&
              !!attribute.initializer &&
              ts.isStringLiteralLike(attribute.initializer) &&
              attribute.initializer.text === "contentinfo",
            );
        }
        return ts.isJsxSelfClosingElement(node) && /footer/iu.test(node.tagName.getText());
      });
    });

    expect(linked).toBe(true);
  });

  it("6+1 시작 화면과 결과 화면 양쪽에서 한파 점검으로 연결한다", async () => {
    const { elements } = await firstScreen("factory");
    expect(elements.some(el =>
      el.tagName === "a" && el.getAttribute("href") === route,
    )).toBe(true);

    const resultLinked = hasRouteFrom(factoryComponent.nodes, node =>
      ts.isReturnStatement(node) &&
      !!node.expression &&
      /답\s*고치기|지우고\s*처음부터|인쇄하기/u.test(node.expression.getText()),
    );
    expect(resultLinked).toBe(true);
  });
});
