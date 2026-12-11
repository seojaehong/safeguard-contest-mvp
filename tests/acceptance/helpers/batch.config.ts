import base from "../../../vitest.config";
import { defineConfig, mergeConfig } from "vitest/config";

export default mergeConfig(base, defineConfig({ envDir: false, test: {
  include: process.env.QA_CAPTURE_BATCH_MASTER === "5571ba13" ? ["tests/acceptance/helpers/batch-capture.ts"] :
    ["tests/acceptance/first-time-batch-lookup.acceptance.test.ts"],
} }));
