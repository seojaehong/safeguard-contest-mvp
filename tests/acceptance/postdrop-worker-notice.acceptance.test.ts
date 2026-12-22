import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";

const item = "근로자 참여 기록(이름·작업·제보 내용·조치 및 확인 이력)";
const pending = "[보유기간 확정 필요]";

it.each(["처리방침 화면", "처리방침 원고"])("G2-1 실명 기록의 범위와 미확정 보유기간을 함께 밝힌다 · %s", source => {
  const text = source === "처리방침 화면"
    ? renderToStaticMarkup(createElement(PrivacyPage)).replace(/<[^>]+>/gu, " ")
    : readFileSync("docs/legal/privacy-draft-2026-12-24.md", "utf8");
  const compact = text.replace(/[\s|*]/gu, "");
  expect.soft(compact.includes(item.replaceAll(" ", "")), item).toBe(true);
  expect(/근로자참여기록.{0,100}\[보유기간확정필요\]/u.test(compact), pending).toBe(true);
});

it("G2-1 모바일 참여 명세에 261222 실명 결정과 관리자 한정 범위를 명시한다", () => {
  const doc = readFileSync("docs/risk-v0/UX설계명세_사용성정확성_261125.md", "utf8");
  const section = doc.split(/^### 5-3\./mu)[1]?.split(/^### /mu)[0] ?? "";
  expect.soft(section).not.toMatch(/이름은 받지 않는다|근로자 실명 칸 없음/u);
  expect(section).toMatch(/261222|2026[.-]12[.-]22/u);
  expect(section).toMatch(/실명|이름/u);
  expect(section).toMatch(/관리자.{0,60}(?:만|한정)/u);
});
