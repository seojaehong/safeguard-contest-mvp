import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FactoryLine, FactoryPromo } from "@/components/FactoryPromo";
import { factoryPromoOpen } from "@/lib/factory-check/result";

const html = (today: string) => renderToStaticMarkup(createElement(FactoryPromo, { today }));

it("감독 전·중에는 날짜에 맞는 안내와 점검 링크를 크게 보인다", () => {
  expect(html("2026-12-31")).toContain("1월 집중감독 전에 먼저 점검해 보세요");
  expect(html("2027-01-08")).toContain("지금은 사전점검 기간이에요");
  expect(html("2027-01-11")).toContain("감독 기간, 우리 공장부터 살펴보세요");
  for (const day of ["2026-12-31", "2027-01-11", "2027-01-22"]) expect(html(day)).toContain('href="/tools/factory-check"');
});

it("감독 기간이 끝나면 저절로 내려간다", () => {
  expect(factoryPromoOpen("2027-01-23")).toBe(false);
  expect(html("2027-01-23")).toBe("");
  const line = (today: string) => renderToStaticMarkup(createElement(FactoryLine, { today }));
  expect(line("2027-01-22")).toBe("");
  expect(line("2027-01-23")).toContain('href="/tools/factory-check"');
});
