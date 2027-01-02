import { configDefaults, defineConfig } from "vitest/config";
import { existsSync } from "node:fs";
import path from "node:path";

// 실제 엑셀 엔진(labor-law-guide 작업본)과 비공개 대조 자료를 쓰는 수락 시험. 그 자료가 없는 CI 에서는 돌 수 없다.
const engine = process.env.QA_XLSX_ENGINE_REPO ?? "D:/Users/iceam/dev/_wt/llg-xlsx";
const localOnly = [
  ...["delta11-*", "delta12-*", "delta13-*", "delta14-*", "delta15-*", "reviewed-only", "walk-fixes", "walk-fixes-2", "first-time-other-restaurant", "owner-words",
    "delta17-bindings",
    "delta17-finish",
    "delta17-proposal",
    "delta17-workspaces",
    "delta18-finish",
    "delta18-jobs",
    "delta18-marks",
    "delta18-sweep-1",
    "delta18-sweep-2",
    "delta19-finish",
    "delta19-flow",
    "delta20-names",
    "delta20-upload",
    "delta21-big-risks",
    "delta21-blank-bulk",
    "delta21-columns",
    "delta21-condition",
    "delta21-every-row",
    "delta21-finish-notice",
    "delta21-finish",
    "delta21-grouped-1",
    "delta21-grouped-2",
    "delta21-grouped-3",
    "delta21-grouped-4",
    "delta21-header-row",
    "delta21-inputs",
    "delta21-keep",
    "delta21-legal-text",
    "delta21-library",
    "delta21-main-header",
    "delta21-method",
    "delta21-names",
    "delta21-offline",
    "delta21-old-photo",
    "delta21-one-line-guides",
    "delta21-one-per-table",
    "delta21-open-card",
    "delta21-order",
    "delta21-other-sheet",
    "delta21-own-block",
    "delta21-own-format",
    "delta21-own-guides",
    "delta21-paths",
    "delta21-photo-left",
    "delta21-reason-typed",
    "delta21-refresh-lock",
    "delta21-reopen",
    "delta21-residual",
    "delta21-same-business",
    "delta21-scale-lock",
    "delta21-second-review",
    "delta21-ship-text",
    "delta21-stacked",
    "delta21-stale-notice",
    "delta21-summary",
    "delta21-switch-list",
    "delta21-two-tabs",
    "delta21-typed-company",
    "delta21-unread",
    "terms-one-set",
  ].map(name => `tests/acceptance/${name}.acceptance.test.ts`),
  "tests/factory-check-photo-upload.test.ts",
  "tests/first-time-finish-notice.test.ts",
  "tests/first-time-upload-save-error.test.ts",
  "tests/report-link-short.test.ts",
  "tests/two-tables-ask.test.ts",
  "tests/risk-v0-law-terms.test.ts",
];

export default defineConfig({
  // tsconfig 가 jsx: preserve 라 .tsx 모듈(편집기의 순수 함수)을 시험에서 import 하려면 vitest 쪽에서 JSX 를 변환해야 한다.
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "server-only": path.resolve(__dirname, "tests/stubs/server-only.ts"),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, ...(existsSync(engine) ? [] : localOnly)],
    environment: "node",
    // 업종 자료 전체를 도는 시험은 느린 CI 에서 5초를 넘긴다
    testTimeout: 30_000,
    server: {
      deps: {
        external: [
          /live_harness_quality_probe\.mjs$/,
          /knowledge_candidate_content_matrix_runner\.mjs$/
        ],
      },
    },
  },
});
