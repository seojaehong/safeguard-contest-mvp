import { existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import FactoryPage, { metadata } from "@/app/factory/page";

vi.mock("next/navigation", () => ({ usePathname: () => "/factory", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
afterEach(() => { vi.useRealTimers(); });
const page = (now: string) => {
  vi.useFakeTimers({ now: new Date(now) });
  return renderToStaticMarkup(FactoryPage());
};

it("집중감독이 시작되면 「감독 전에」를, 끝나면 날짜를 내린다", () => {
  const before = page("2027-01-10T23:59:00+09:00");
  expect(before).toContain("1월 집중감독 전에");
  expect(before).toContain("1월\u00a011일~1월\u00a022일");
  const during = page("2027-01-11T00:01:00+09:00");
  expect(during).not.toContain("집중감독 전에");
  expect(during).toContain("1월\u00a011일~1월\u00a022일");
  expect(page("2027-01-23T00:01:00+09:00")).not.toContain("집중감독");
});

it("단추는 모두 점검으로 가고, 그림은 모두 있으며, 감독에서 빠진다고 말하지 않는다", () => {
  const html = page("2027-01-05T09:00:00+09:00");
  expect(html.match(/<h1/gu)).toHaveLength(1);
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  const links = [...main.matchAll(/href="(\/[^"]*)"/gu)].map(([, href]) => href);
  expect(links).toEqual(["/tools/factory-check", "/tools/factory-check", "/tools/factory-check"]);
  const images = [...main.matchAll(/src="(\/(?:check|factory|brand)\/[^"]+)"/gu)].map(([, src]) => src);
  expect(images).toHaveLength(13);
  for (const src of [...images, "/factory/og.png"]) expect(existsSync(`public${src}`), src).toBe(true);
  expect(main).toContain("AI로 만든 이미지");
  expect(main).toContain("노동부에 내는 서류가 아니에요");
  expect(main + metadata.title + metadata.description).not.toMatch(/감독\s*통과|면제|적법|이행됨|확률|적중률/u);
});
