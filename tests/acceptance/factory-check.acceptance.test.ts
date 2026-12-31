import { readFileSync } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import sitemap from "@/app/sitemap";
import {
  FACTORY_CHECK_AREAS as areas,
  FACTORY_CHECK_DATES,
  FACTORY_CHECK_SOURCE_URL,
  type FactoryCheckArea,
  type FactoryCheckItem,
} from "@/lib/factory-check/content";
import {
  EMPTY_STATE,
  parseState,
  periodNotice,
  summarize,
  visibleItems,
  type Answer,
  type FactoryCheckState,
} from "@/lib/factory-check/result";
import { standaloneToolRoutes } from "@/lib/frontend-design-contract";

const layout = [
  ["crane", "C", 5],
  ["forklift", "F", 5],
  ["truck", "T", 4],
  ["stack", "H", 4],
  ["height", "P", 4],
  ["fire", "I", 5],
  ["lockout", "L", 5],
] as const satisfies readonly [FactoryCheckArea["id"], string, number][];

const forbidden = /감독\s*통과|면제|적법|이행됨|확률|적중률/u;

function checkText(value: string, field: string) {
  expect(value, field).toMatch(/\S/u);
  expect(value, field).not.toMatch(forbidden);
}

describe("제조업 6+1 점검 자료", () => {
  it("일곱 영역의 순서, 영역별 문항 수와 32개 문항의 식별자가 맞는다", () => {
    expect(areas.map(area => [area.id, area.items.length])).toEqual(
      layout.map(([id, , count]) => [id, count]),
    );
    for (const [index, [id, prefix, count]] of layout.entries()) {
      const ids = areas[index].items.map(item => item.id);
      expect(ids.sort(), id).toEqual(Array.from({ length: count }, (_, i) => prefix + (i + 1)));
    }
  });

  it("영역과 문항의 필수 문구가 있고 금지어가 없다. 근거가 없을 때도 배열을 준다", () => {
    for (const area of areas) {
      checkText(area.label, area.id);
      checkText(area.pick, area.id);
      for (const item of area.items) {
        for (const key of ["question", "how", "today", "fix", "proof"] as const) {
          checkText(item[key], item.id + "." + key);
        }
        expect(Array.isArray(item.laws), item.id).toBe(true);
        for (const law of item.laws) {
          checkText(law.article, item.id);
          checkText(law.title, item.id);
        }
      }
    }
  });

  it("사전점검·감독 기간과 노동부 보도자료 번호가 맞는다", () => {
    expect(FACTORY_CHECK_DATES).toEqual({
      precheck: ["2027-01-04", "2027-01-08"],
      inspection: ["2027-01-11", "2027-01-22"],
    });
    const source = new URL(FACTORY_CHECK_SOURCE_URL);
    expect(source.hostname).toMatch(/(?:^|\.)moel\.go\.kr$/iu);
    expect(source.searchParams.get("news_seq")).toBe("20477");
  });
});

describe("고른 영역과 답의 집계", () => {
  const allIds = layout.map(([id]) => id);
  const allItems: FactoryCheckItem[] = areas.flatMap(area => area.items);

  it("아무것도 고르지 않으면 저장한 답이 있어도 빈 집계이고 완료되지 않는다", () => {
    expect(EMPTY_STATE).toEqual({ areas: [], answers: {} });
    for (const state of [EMPTY_STATE, { areas: [], answers: { L5: "yes" } }] satisfies FactoryCheckState[]) {
      expect(visibleItems(state)).toEqual([]);
      expect(summarize(state)).toMatchObject({
        total: 0, answered: 0, yes: 0, todo: [], unsure: [], unanswered: [], complete: false,
      });
    }
  });

  it("모든 영역 조합에서 고른 순서와 관계없이 자료 순서대로 문항을 보인다", () => {
    for (let mask = 0; mask < 2 ** allIds.length; mask++) {
      const selected = allIds.filter((_, i) => mask & (1 << i)).reverse();
      const expected = areas.filter(area => selected.includes(area.id)).flatMap(area => area.items);
      const state = { areas: selected, answers: {} };
      expect(visibleItems(state), selected.join(",")).toEqual(expected);
      const result = summarize(state);
      expect(result).toMatchObject({
        total: expected.length, answered: 0, yes: 0, todo: [], unsure: [], complete: false,
      });
      expect(result.unanswered).toHaveLength(expected.length);
      expect(result.unanswered).toEqual(expect.arrayContaining(expected));
    }
  });

  it("영역을 빼면 그 답은 집계에서만 빠지고 저장·복원 후 다시 고르면 살아난다", () => {
    const state: FactoryCheckState = {
      areas: ["lockout", "truck"],
      answers: { L5: "no", L2: "unsure", L1: "yes", T1: "no", T2: "yes", T3: "unsure", T4: "yes" },
    };
    const truck = areas[2].items;
    const lockout = areas[6].items;
    const original = summarize(state);
    expect(original).toMatchObject({ total: 9, answered: 7, yes: 3, complete: false });
    expect(original.todo.map(item => item.id).sort()).toEqual(["L5", "T1"]);
    expect(original.unsure.map(item => item.id).sort()).toEqual(["L2", "T3"]);
    expect(original.unanswered.map(item => item.id).sort()).toEqual(["L3", "L4"]);

    const reduced = { ...state, areas: ["truck"] };
    expect(visibleItems(reduced)).toEqual(truck);
    expect(summarize(reduced)).toMatchObject({
      total: 4, answered: 4, yes: 2, complete: true, unanswered: [],
      todo: truck.filter(item => item.id === "T1"),
      unsure: truck.filter(item => item.id === "T3"),
    });
    const restored = parseState(JSON.stringify(reduced));
    expect(restored).toEqual(reduced);
    const reselected = { ...restored, areas: ["lockout", ...restored.areas] };
    expect(visibleItems(reselected)).toEqual([...truck, ...lockout]);
    expect(summarize(reselected)).toEqual(original);
  });

  it.each(["yes", "no", "unsure"] as const)("마지막 한 문항까지 모두 %s로 답한 경우를 구분한다", answer => {
    const answers: Record<string, Answer> = {};
    for (const item of allItems.slice(0, -1)) answers[item.id] = answer;
    const state = { areas: allIds, answers };
    const last = allItems[allItems.length - 1];
    expect(summarize(state)).toMatchObject({ total: 32, answered: 31, unanswered: [last], complete: false });

    answers[last.id] = answer;
    const result = summarize(state);
    expect(result).toMatchObject({
      total: 32, answered: 32, yes: answer === "yes" ? 32 : 0, unanswered: [], complete: true,
    });
    for (const [group, kind] of [[result.todo, "no"], [result.unsure, "unsure"]] as const) {
      expect(group).toHaveLength(answer === kind ? 32 : 0);
      if (answer === kind) expect(group).toEqual(expect.arrayContaining(allItems));
    }
  });
});

describe("저장한 답 읽기", () => {
  it("일곱 영역과 32개 문항의 유효한 답을 모두 복원한다", () => {
    const options: Answer[] = ["yes", "no", "unsure"];
    const answers: Record<string, Answer> = {};
    areas.flatMap(area => area.items).forEach((item, i) => {
      answers[item.id] = options[i % options.length];
    });
    const selected = areas.map(area => area.id);
    const restored = parseState(JSON.stringify({ areas: selected, answers }));
    expect([...restored.areas].sort()).toEqual([...selected].sort());
    expect(restored.answers).toEqual(answers);
  });

  it.each([
    null, "", "{", "null", "false", "42", '"crane"', "[]", "{}",
    '{"areas":"crane","answers":null}', '{"areas":{},"answers":["yes"]}',
    '{"areas":[null,0,{},[]],"answers":{"C1":false,"C2":{},"C3":["no"]}}',
  ])("깨진 값이나 쓸 수 없는 구조를 던지지 않고 비운다 (%s)", raw => {
    expect(parseState(raw)).toEqual(EMPTY_STATE);
  });

  it("모르는 영역·문항·답만 버리고 유효한 답 세 종류는 보존한다", () => {
    const state = parseState(JSON.stringify({
      areas: ["unknown", "crane", "C1", null, "constructor"],
      answers: {
        C1: "yes", C2: "no", C3: "unsure", C4: "maybe", C5: null,
        C0: "yes", C6: "no", crane: "no", unknown: "unsure", constructor: "yes",
      },
    }));
    expect(state).toEqual({ areas: ["crane"], answers: { C1: "yes", C2: "no", C3: "unsure" } });
    expect(summarize(state)).toMatchObject({ total: 5, answered: 3, yes: 1, complete: false });
  });
});

describe("한국 날짜에 따른 안내", () => {
  // Use sample dates beyond the two open ends, including a year change.
  const periods = [
    ["2026-12-28", "2027-01-03"],
    ["2027-01-04", "2027-01-08"],
    ["2027-01-09", "2027-01-10"],
    ["2027-01-11", "2027-01-22"],
    ["2027-01-23", "2028-01-01"],
  ] as const;

  it.each(periods)("%s부터 %s까지 양 끝이 같은 구간의 안내이고 금지어가 없다", (first, last) => {
    const start = periodNotice(first);
    const end = periodNotice(last);
    checkText(start, first);
    checkText(end, last);
    expect(end.trim()).toBe(start.trim());
  });

  it("다섯 구간의 안내가 모두 다르다", () => {
    const notices = periods.map(([first]) => periodNotice(first).replace(/\s/gu, ""));
    expect(new Set(notices).size).toBe(5);
  });
});

describe("사전점검 경로 등록", () => {
  const route = "/tools/factory-check";

  it("사이트맵과 독립 도구 목록에 등록한다", async () => {
    expect((await sitemap()).map(entry => new URL(entry.url).pathname)).toContain(route);
    expect(standaloneToolRoutes).toContain(route);
  });

  it("llms.txt에서 사전점검 경로를 찾을 수 있다", () => {
    const links = readFileSync("public/llms.txt", "utf8");
    expect(links).toMatch(/(?:^|[\s(<])(?:https?:\/\/[^/\s]+)?\/tools\/factory-check(?=$|[\s)>?#])/mu);
  });
});

const compact = (text: string) => text.replace(/\s/gu, "");

async function firstScreen() {
  const fetchSpy = vi.fn(() => { throw new Error("Unexpected fetch in FactoryCheck"); });
  vi.stubGlobal("fetch", fetchSpy);
  try {
    // The contract names the file but does not prescribe the export style.
    const exports: Record<string, unknown> = { ...await import("@/components/FactoryCheck") };
    const Screen = (exports.default ?? exports.FactoryCheck ??
      Object.values(exports).find(value => typeof value === "function")) as ComponentType;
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

describe("저장된 답이 없는 첫 화면", () => {
  it("일곱 영역이 모두 꺼져 있고 기계가 있는 경우를 안내하며 점검 시작은 비활성이다", async () => {
    const { text, elements } = await firstScreen();
    const choices = elements.filter(el =>
      (el.tagName === "input" && el.getAttribute("type") === "checkbox") ||
      el.getAttribute("role") === "checkbox" || el.hasAttribute("aria-pressed"),
    );
    expect(choices).toHaveLength(7);
    for (const choice of choices) {
      expect(choice.hasAttribute("checked")).toBe(false);
      expect(choice.getAttribute("aria-checked") ?? "false").toBe("false");
      expect(choice.getAttribute("aria-pressed") ?? "false").toBe("false");
    }
    for (const area of areas) {
      expect([area.label, area.pick].some(value => text.includes(compact(value))), area.id).toBe(true);
    }
    expect(text).toContain(compact("멈추고 잠그기"));
    expect(text).toContain("기계");
    const start = elements.find(el =>
      (el.tagName === "button" || el.getAttribute("role") === "button" ||
        (el.tagName === "input" && ["button", "submit"].includes(el.getAttribute("type") ?? ""))) &&
      compact(el.textContent || el.getAttribute("aria-label") || el.getAttribute("value") || "")
        .includes(compact("점검 시작")),
    );
    expect(start).toBeDefined();
    expect(start?.hasAttribute("disabled") || start?.getAttribute("aria-disabled") === "true").toBe(true);
  });

  it("금지어 없이 출처와 자체 점검 안내를 표시한다", async () => {
    const { text, elements } = await firstScreen();
    expect(text).not.toMatch(forbidden);
    const notice = compact("노동부 자료를 바탕으로 SafeClaw 가 다시 쓴 자체 점검이며 점검을 마쳐도 감독 대상에서 빠지는 것은 아니에요");
    expect(text).toContain(notice);
    const sourceLink = elements.some(el => el.getAttribute("href") === FACTORY_CHECK_SOURCE_URL);
    const attribution = text.replace(notice, "");
    expect(sourceLink || attribution.includes(FACTORY_CHECK_SOURCE_URL) || attribution.includes("노동부")).toBe(true);
  });
});

// SSR does not run effects or event handlers. Inspect executable syntax as well, ignoring comments.
describe("점검 컴포넌트 전체", () => {
  const path = "components/FactoryCheck.tsx";
  const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const copy: string[] = [];
  const network: string[] = [];

  function visit(node: ts.Node) {
    if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      copy.push(node.text);
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const target = node.expression;
      const api = ts.isPropertyAccessExpression(target) ? target.name.text
        : ts.isElementAccessExpression(target) && ts.isStringLiteralLike(target.argumentExpression)
          ? target.argumentExpression.text : target.getText(file);
      if (["fetch", "sendBeacon", "XMLHttpRequest", "WebSocket", "EventSource"].includes(api)) {
        network.push(target.getText(file));
      }
    }
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && ["action", "formAction"].includes(node.name.text)) {
      const value = node.initializer;
      const url = value && ts.isJsxExpression(value) ? value.expression : value;
      if (url && ts.isStringLiteralLike(url) && url.text && !url.text.startsWith("#")) {
        network.push(node.getText(file));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);

  it("답하기·결과 화면을 포함한 문구에 금지어가 없다", () => {
    expect(copy.filter(value => forbidden.test(value))).toEqual([]);
  });

  it("이벤트 처리에도 fetch 등 직접 통신 API 호출이나 폼 전송 주소가 없다", () => {
    expect(network).toEqual([]);
  });
});
