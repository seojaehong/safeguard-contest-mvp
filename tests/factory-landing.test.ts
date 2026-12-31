import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import FactoryCheckPage from "@/app/tools/factory-check/page";

vi.mock("next/navigation", () => ({ usePathname: () => "/tools/factory-check", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
afterEach(() => { vi.useRealTimers(); });
const page = (now: string) => {
  vi.useFakeTimers({ now: new Date(now) });
  return renderToStaticMarkup(FactoryCheckPage());
};

it("감독이 끝나는 날까지만 날짜를 크게 보이고, 점검은 늘 할 수 있다", () => {
  const before = page("2027-01-22T23:59:00+09:00");
  expect(before).toContain("1월 11일~1월 22일");
  const after = page("2027-01-23T00:01:00+09:00");
  expect(after).not.toContain("1월 11일~1월 22일");
  for (const html of [before, after]) {
    expect(html.match(/<h1/gu)).toHaveLength(1);
    expect(html).toContain("우리 공장 점검하기");
    expect(html).toContain("감독 대상에서 빠지나요?");
  }
});
