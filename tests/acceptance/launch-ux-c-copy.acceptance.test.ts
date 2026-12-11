import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import * as ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { buildFirstTimeDraft } from "@/lib/risk-v0/first-time/draft";
import * as fit from "@/lib/risk-v0/first-time/fit";
import {
  MAX_CONCEPT_QUESTIONS,
  planQuestions,
  type QuestionRow,
} from "@/lib/risk-v0/first-time/questions";
import type { HazardSuggestion } from "@/lib/risk-v0/hazard-suggest";

describe("C2-1 위험성평가 화면 문구", () => {
  it("Risk*.tsx의 문자열과 JSX 글자에 ‘십시오’가 없다", () => {
    const dir = resolve("components");
    const files = readdirSync(dir).filter(name => /^Risk.*\.tsx$/u.test(name));
    expect(files.length).toBeGreaterThan(0);

    const occurrences: string[] = [];
    for (const name of files) {
      const file = ts.createSourceFile(
        name,
        readFileSync(resolve(dir, name), "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );

      // Comments are trivia. Visit literal content without stripping // inside strings.
      function visit(node: ts.Node): void {
        if (
          ts.isStringLiteralLike(node) ||
          ts.isJsxText(node) ||
          node.kind === ts.SyntaxKind.TemplateHead ||
          node.kind === ts.SyntaxKind.TemplateMiddle ||
          node.kind === ts.SyntaxKind.TemplateTail
        ) {
          const literal = node as ts.LiteralLikeNode;
          if (literal.text.includes("십시오")) {
            const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
            occurrences.push(`${name}:${line + 1} ${literal.text.trim()}`);
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(file);
    }
    expect(occurrences).toEqual([]);
  });
});

describe("C3-1·C3-2 체크 항목 문구", () => {
  it.each([
    ["의자를 밟고 올라갔다 떨어질 위험", "의자를 밟고 올라갔다 떨어질 수 있어요"],
    ["  바닥에서  넘어질 위험.  ", "바닥에서  넘어질 수 있어요"],
    ["위험한 물질을 옮기다 쏟을 수 있음", "위험한 물질을 옮기다 쏟을 수 있어요"],
    ["손이 끼일 수 있다", "손이 끼일 수 있어요"],
    ["손이 끼일 수 있다. ", "손이 끼일 수 있어요"],
    ["불꽃에 데일 수 있습니다.", "불꽃에 데일 수 있어요"],
    ["짐에 발이 걸릴 우려", "짐에 발이 걸릴 수 있어요"],
    [" 이미 확인했어요 ", "이미 확인했어요"],
    ["확인했나요?  ", "확인했나요?"],
    ["화재 위험", "화재 위험"],
    ["위험 구간을 표시함.", "위험 구간을 표시함."],
    ["떨어질 위험 때문에 난간을 설치함", "떨어질 위험 때문에 난간을 설치함"],
    ["", ""],
    [" \t ", ""],
  ])("%j → %j", async (input, expected) => {
    const { itemLabel } = await import("@/lib/risk-v0/first-time/questions");
    expect(itemLabel(input)).toBe(expected);
  });
});

describe("C3-3 묶음 질문", () => {
  it.each([2, MAX_CONCEPT_QUESTIONS + 1])(
    "개념 %i개의 표본에서 모든 Question.text가 물음표로 끝난다",
    count => {
      const rows: QuestionRow[] = Array.from({ length: count }, (_, i) => ({
        key: `prep:C-${i}`,
        group: `C-${i}`,
        jobId: "prep",
        job: "재료 손질",
        harmCode: i % 2 === 0 ? "CUT" : "OTHER",
        harmLabel: i % 2 === 0 ? "베임·찔림" : "기타",
        question: `작업 ${i + 1}에서 다칠 수 있나요?`,
        hazard: "재료를 손질하다 손을 베일 위험",
      }));
      const questions = planQuestions(rows);
      expect(questions.length).toBeGreaterThan(0);
      for (const question of questions) {
        expect(question.text, question.group).toMatch(/\?$/u);
      }
    },
  );
});

const fumes = {
  id: "C-OTHER-NONE-COOKING",
  hazard: "급식 조리실에서 튀김·볶음 조리 중 발생하는 조리흄을 들이마실 수 있다.",
  harm: "조리흄 노출",
};
const lighting = {
  id: "C-VISUAL-NONE-COOKING",
  hazard: "급식 조리실 조명이 어두워 바닥의 물기를 놓칠 수 있다.",
  harm: "시각(조명·눈부심)",
};
const control = {
  id: "C-QA-DELIVERY",
  hazard: "급식 용기를 옮기다가 발을 헛디딜 수 있다.",
  harm: "넘어짐",
};
const concepts = [fumes, lighting, control];

function suggestion(concept: typeof fumes): HazardSuggestion {
  return {
    id: concept.id,
    source: "library",
    hazard: concept.hazard,
    measures: ["작업 전에 확인한다."],
    harm: { code: "TEST", label: concept.harm },
    agent: null,
    task: null,
    hazardGroup: null,
    severity: 3,
    legalBasis: [],
    sources: [],
    status: "published",
    statusLabel: null,
    restricted: null,
    weight: 1,
    libraryVersion: 7,
  };
}

const schoolJob = "T00001";
const school = {
  id: "90001",
  jobs: [{ id: schoolJob, label: "학교 급식 조리", procCodes: [schoolJob] }],
};
const fixture = new Map(
  ["T07285", "T07278", "T07286", "T07279", schoolJob].map(
    proc => [proc, concepts.map(suggestion)] as const,
  ),
);

function draftFor(business: string) {
  // Use the reviewed-original decision documented by the reference test.
  // An unreviewed pair would exercise the field-check placeholder instead.
  const agreed = fit.lookupFitPair(
    { id: "00001", jobs: school.jobs },
    schoolJob,
    "C-CAUGHT_IN-PERSON-CUSTOMER_SERVICE",
  );
  if (!agreed || !agreed.fit) throw new Error("Missing reviewed-original fixture");

  const lookup = vi.spyOn(fit, "lookupFitPair").mockReturnValue(agreed);
  try {
    return buildFirstTimeDraft(
      { business, jobs: [], presence: {} },
      fixture,
      business === school.id ? school : undefined,
    );
  } finally {
    lookup.mockRestore();
  }
}

function hazardsFor(draft: ReturnType<typeof buildFirstTimeDraft>, conceptId: string) {
  const rows = draft.rows.filter(row => row.conceptId === conceptId);
  expect(rows.length, `Missing fixture concept ${conceptId}`).toBeGreaterThan(0);
  return rows.map(row => row.fields.hazard);
}

describe("C4 업종에 맞는 위험 문장", () => {
  it.each(["korean", "chinese", "other"])(
    "C4-1 %s 음식점의 두 조리 개념만 주방 문구를 쓴다",
    business => {
      const draft = draftFor(business);
      for (const concept of [fumes, lighting]) {
        for (const hazard of hazardsFor(draft, concept.id)) {
          expect(hazard).not.toContain("급식");
          expect(hazard).toContain("주방");
        }
      }
      for (const hazard of hazardsFor(draft, control.id)) {
        expect(hazard).toBe(control.hazard);
      }
    },
  );

  it("C4-2 학교 급식 업종에서는 두 개념 모두 제공된 원문을 유지한다", () => {
    const draft = draftFor(school.id);
    for (const concept of [fumes, lighting]) {
      const hazards = hazardsFor(draft, concept.id);
      expect(hazards.length).toBeGreaterThan(0);
      // 이 업종의 행 문장은 현장 확인 문구일 수 있다(지금 동작) — 명세는 「급식」을 「주방」으로 바꾸지 않는 것만 요구한다.
      for (const hazard of hazards) {
        expect(hazard).toContain("급식");
        expect(hazard).not.toContain("주방");
      }
    }
  });
});

describe("C5 화면 공정명", () => {
  it.each([
    ["WATER이송/취급", "물 이송/취급"],
    ["FRAME가공", "프레임 가공"],
    ["BLANK작업", "블랭킹 작업"],
  ])("C5-1 %s → %s", async (input, expected) => {
    const { displayProcessName } = await import("@/lib/risk-v0/first-time/process-names");
    expect(displayProcessName(input)).toBe(expected);
  });

  it.each([
    "PSC교량작업", "MCT가공", "UV코팅", "PVB삽입",
    "MSS공법", "ILM공법", "FCM공법", "PSC거더",
    "water이송/취급", "Frame가공", "blank작업", "재료 손질",
  ])("C5-2·엣지 %s의 이름을 유지한다", async name => {
    const { displayProcessName } = await import("@/lib/risk-v0/first-time/process-names");
    expect(displayProcessName(name)).toBe(name);
  });

  it("앞뒤 공백이 있는 우리말 공정명의 내부 글자와 띄어쓰기를 보존한다", async () => {
    const { displayProcessName } = await import("@/lib/risk-v0/first-time/process-names");
    expect(displayProcessName("  재료 손질  ").trim()).toBe("재료 손질");
  });
});
