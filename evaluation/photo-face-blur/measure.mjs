import { build } from "vite";
import { execFileSync } from "node:child_process";
import { relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const changed = new Set(["components/RiskPhotoHazardPanel.tsx", "components/DailyTbmWorkspace.tsx", "components/SafeGuardCommandCenter.tsx", "lib/photo-client-resize.ts"]);
for (const baseline of [true, false]) {
  const result = await build({
    configFile: false, publicDir: false, envDir: false, logLevel: "error",
    resolve: { alias: { "@": resolve(".") } },
    oxc: { jsx: { runtime: "automatic", development: false } },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [{
      name: "photo-baseline",
      enforce: "pre",
      load(id) {
        const path = relative(".", id).replaceAll("\\", "/");
        if (baseline && changed.has(path)) return execFileSync("git", ["show", "HEAD:" + path], { encoding: "utf8" });
      }
    }],
    build: {
      write: false, minify: "oxc",
      rollupOptions: {
        input: resolve("tests/helpers/first-time-industry-page.ts"),
        output: { format: "es" }
      }
    }
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  for (const file of bundle.output) {
    if (file.type === "chunk") console.log(baseline ? "HEAD" : "worktree", file.fileName, Buffer.byteLength(file.code), gzipSync(file.code).length);
  }
}
