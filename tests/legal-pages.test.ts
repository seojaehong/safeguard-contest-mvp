import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import TermsPage from "@/app/terms/page";

it("renders the complete legal drafts in order, including numbering, table cells and article anchors", () => {
  for (const [name, Page, day] of [["terms", TermsPage, "2027-01-04"], ["privacy", PrivacyPage, "2026-12-24"]] as const) {
    const draft = readFileSync(`docs/legal/${name}-draft-${day}.md`, "utf8");
    const lines = draft.split(/\r?\n/).filter(Boolean);
    const expected = lines.flatMap(line => {
      if (/^\|[-|]+$/.test(line)) return [];
      if (line.startsWith("|")) return line.slice(1, -1).split("|").map(cell => cell.trim());
      return [line.replace(/^(?:#{1,3}|-) /, "")];
    });

    const html = renderToStaticMarkup(createElement(Page));
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? "";
    expect(main.split(/<[^>]+>/).filter(Boolean), name).toEqual(expected);
    for (const [, number, title] of draft.matchAll(/^## 제(\d+)조(.*)$/gm)) {
      expect(main).toContain(`id="article-${number}"><h2>제${number}조${title}</h2>`);
    }
    if (name === "terms") expect(main).toContain('id="annex"><h2>[별지] 개인정보 처리위탁 조항</h2>');
  }
});
