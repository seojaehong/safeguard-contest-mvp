import type { MetadataRoute } from "next";

const BASE_URL = "https://www.safeclaw.kr";

// 공개 페이지만 포함한다. robots.txt에서 차단한 /ops, /dryrun 및
// 내부 운영·데모 페이지는 제외.
// 261201 — 런칭 화면만 남긴다(예전 화면은 주소만 살아 있고 메뉴·사이트맵에서 뺀다).
// 261213 — 검색·AI 검색이 실제 도구 화면을 찾도록 위험성평가표·연차 도구·소개 화면을 더한다.
const PUBLIC_PATHS = [
  "/",
  "/tools/risk-ledger",
  "/tools/leave",
  "/tools/leave/settlement",
  "/tools/leave/advanced",
  "/about",
  "/privacy",
  "/login",
] as const;

const PRIORITY: Partial<Record<(typeof PUBLIC_PATHS)[number], number>> = {
  "/": 1,
  "/tools/risk-ledger": 1,
  "/tools/leave": 0.8,
};

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.map((path) => ({
    url: path === "/" ? BASE_URL : `${BASE_URL}${path}`,
    changeFrequency: "weekly",
    priority: PRIORITY[path] ?? 0.6,
  }));
}
