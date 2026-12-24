import { execSync } from "node:child_process";
import { withSentryConfig } from "@sentry/nextjs/config";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(fileURLToPath(import.meta.url));
const frontendAuditEnabled = process.env.SAFECLAW_FRONTEND_AUDIT === "1";
const exactKoshaAssets = [
  "./data/safety-knowledge/exact-kosha/d-c-13-2026.json",
  "./data/safety-knowledge/exact-kosha/d-c-7-2026.json",
  "./data/safety-knowledge/exact-kosha/b-e-10-2026.json"
];
const koshaGuideCorpusAssets = [
  "./data/safety-knowledge/kosha-guide-corpus/current.json",
  "./data/safety-knowledge/kosha-guide-corpus/snapshots/e99b7faf268c513c9eed329c016670339d686ba580141e54fe3ffdfafb478a12/manifest.json",
  "./data/safety-knowledge/kosha-guide-corpus/snapshots/e99b7faf268c513c9eed329c016670339d686ba580141e54fe3ffdfafb478a12/items.jsonl.gz",
  "./data/safety-knowledge/kosha-guide-corpus/snapshots/e99b7faf268c513c9eed329c016670339d686ba580141e54fe3ffdfafb478a12/chunks.jsonl.gz",
  "./data/safety-knowledge/kosha-guide-corpus/snapshots/e99b7faf268c513c9eed329c016670339d686ba580141e54fe3ffdfafb478a12/failures.jsonl"
];
const koshaRuntimeAssets = [...exactKoshaAssets, ...koshaGuideCorpusAssets];
const exactKoshaConsumers = [
  "/api/agent/chat",
  "/api/ask",
  "/api/ask/stream",
  "/api/briefing/run",
  "/api/input-photos/hazard-analysis",
  "/api/mcp/[transport]",
  "/api/safety-reference/search",
  "/api/safety-reference/status",
  "/api/search",
  "/api/workpack/remediate",
  "/api/workpacks/[id]/improvements",
  "/api/workpacks/[id]/operation-graph",
  "/ask",
  "/interpretation/[id]",
  "/law/[id]",
  "/precedent/[id]",
  "/search"
];

// 빌드 시점에 마지막 git 커밋 날짜를 inject. Vercel build에서 매 배포마다 자동 갱신
// → 푸터 UPDATED 라인 수동 갱신 불필요. git unavailable / 런타임 fallback은 today.
const buildDate = (() => {
  try {
    return execSync("git log -1 --format=%cd --date=short", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
})();

// 보고 전용 CSP. 위반 보고는 Sentry 보안 엔드포인트(공개 DSN 키)로 보낸다.
const SENTRY_CSP_REPORT_URI =
  "https://o4512599870865408.ingest.de.sentry.io/api/4512599879319632/security/?sentry_key=34e7dd5231fde663a86d726151cb0ec1";
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.ingest.de.sentry.io https://vitals.vercel-insights.com",
  "frame-ancestors 'self'",
  "form-action 'self' https://*.supabase.co https://kauth.kakao.com https://accounts.google.com",
  "base-uri 'self'",
  "object-src 'none'",
  `report-uri ${SENTRY_CSP_REPORT_URI}`
].join("; ");

/** @type {import('next').NextConfig} */
const nextConfig = {
  typedRoutes: true,
  outputFileTracingRoot: projectRoot,
  outputFileTracingIncludes: Object.fromEntries(
    exactKoshaConsumers.map((route) => [route, koshaRuntimeAssets])
  ),
  env: {
    NEXT_PUBLIC_BUILD_DATE: buildDate
  },
  webpack(config) {
    config.resolve.alias["safeclaw-audit-error-escalation$"] = join(
      projectRoot,
      frontendAuditEnabled
        ? "lib/frontend-audit/GlobalBoundaryProbe.audit.tsx"
        : "lib/frontend-audit/GlobalBoundaryProbe.noop.tsx"
    );
    config.resolve.alias["safeclaw-audit-app-error-escalation$"] = join(
      projectRoot,
      frontendAuditEnabled
        ? "lib/frontend-audit/AppBoundaryProbe.audit.ts"
        : "lib/frontend-audit/AppBoundaryProbe.noop.ts"
    );
    return config;
  },
  async rewrites() {
    return [{ source: "/ops", destination: "/ops/api" }];
  },
  async redirects() {
    const retired = [
      "/home",
      "/search",
      "/archive",
      "/knowledge",
      "/knowledge/:section/:slug",
      "/ontology",
      "/workers",
      "/worker",
      "/settings",
      "/settings/ai-connect",
      "/demo",
      "/why",
      "/roadmap",
      "/reports",
      "/ask",
      "/preview",
      "/prototype",
      "/evidence-file",
      "/tools/video-check",
      "/advanced",
      "/law/:id",
      "/interpretation/:id",
      "/precedent/:id",
      "/system/settings",
      "/docs",
      "/docs/:id",
    ];
    return [
      { source: "/system/api", destination: "/ops/api", permanent: false },
      // 소셜 로그인 상태가 맞지 않으면(bad_oauth_state 등) 수파베이스가 첫 화면(site_url)으로 error 를 붙여 돌려보낸다.
      { source: "/", has: [{ type: "query", key: "error_code" }], destination: "/login?auth_error=1", permanent: false },
      ...retired.map(source => ({ source, destination: "/tools/risk-ledger", permanent: false }))
    ];
  },
  async headers() {
    return [
      {
        // Baseline security headers — all routes
        source: "/(.*)",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // 261216 — 막지 않고 위반만 Sentry 로 보고한다. 1~2주 보고를 본 뒤 차단으로 바꾼다.
          { key: "Content-Security-Policy-Report-Only", value: CSP_REPORT_ONLY }
        ]
      },
      {
        source: "/share/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }]
      },
      {
        // Static assets — long-lived cache
        source: "/brand/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" }
        ]
      },
      {
        // WASM + PDF references
        source: "/:path*.wasm",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" }
        ]
      },
      {
        // KOSHA PDFs
        source: "/kosha-references/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400" }
        ]
      }
    ];
  }
};

// Preview is for build verification, not for sending data to Sentry.
const isPreview = process.env.VERCEL_ENV === "preview";
const authToken = isPreview ? undefined : process.env.SENTRY_AUTH_TOKEN;
if (isPreview) {
  nextConfig.env = { ...nextConfig.env, NEXT_PUBLIC_SENTRY_DSN: "" };
}

// Disable the unused auto-generated JavaScript tunnel; keep Next.js typed routes.
export default withSentryConfig(nextConfig, {
  org: "safeclaw",
  project: "safeclaw-web",
  authToken,
  silent: !process.env.CI,
  tunnelRoute: false,
  telemetry: false,
  ...(isPreview ? { release: { create: false, finalize: false, inject: false } } : {}),
  widenClientFileUpload: true,
  sourcemaps: { disable: !authToken }
});
