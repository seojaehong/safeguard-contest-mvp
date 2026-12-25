import { configDefaults, defineConfig } from "vitest/config";
import { existsSync } from "node:fs";
import path from "node:path";

// 실제 엑셀 엔진(labor-law-guide 작업본)과 비공개 대조 자료를 쓰는 수락 시험. 그 자료가 없는 CI 에서는 돌 수 없다.
const engine = process.env.QA_XLSX_ENGINE_REPO ?? "D:/Users/iceam/dev/_wt/llg-xlsx";
const localOnly = ["delta11-*", "delta12-*", "delta13-*", "delta14-*", "delta15-*", "reviewed-only", "walk-fixes", "walk-fixes-2", "first-time-other-restaurant", "owner-words"]
  .map(name => `tests/acceptance/${name}.acceptance.test.ts`);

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
