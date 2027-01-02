import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LaunchFooter, LaunchHeader } from "@/components/LaunchShell";

const links = (html: string) => [...html.matchAll(/<a\b[^>]*href="(\/[^"]*)"[^>]*>(.*?)<\/a>/gu)]
  .map(([, href, name]) => [name.replace(/<[^>]*>/gu, ""), href]);

it("위아래 메뉴 모두에서 제조업 6+1 소개 화면으로 갈 수 있다", () => {
  for (const html of [renderToStaticMarkup(createElement(LaunchHeader)), renderToStaticMarkup(createElement(LaunchFooter))]) {
    expect(links(html)).toContainEqual(["제조업 6+1 사전점검", "/factory"]);
    expect(links(html)).toContainEqual(["위험성평가표", "/tools/risk-ledger"]);
  }
});
