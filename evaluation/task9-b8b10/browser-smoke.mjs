import assert from "node:assert/strict";
import { resolve } from "node:path";
import { build } from "vite";
import { chromium } from "playwright";

// Bundle the two real components in memory with synthetic callbacks. No app session is used.
const entryId = resolve("task9-smoke.jsx").replaceAll("\\", "/");
const entry = `
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { RiskTbmJournal } from "@/components/RiskTbmJournal";
import { RowRiskEditor } from "@/components/RiskScaleInputs";

function Scene() {
  const [fields, setFields] = useState({ process: "운반", task: "상자 이동", hazard: "통로에서 부딪힘" });
  const [records, setRecords] = useState([]);
  const row = { id: "synthetic-row", anchorRow: 7, scaleId: null, fields, scale: {} };
  return <>
    <RowRiskEditor row={row} scale={null} disabled={false} onSave={async ({fields: changes}) => setFields({...fields, ...changes})} />
    <RiskTbmJournal rows={[row]} records={records} cards={[]} today="2026-11-30" busy={false} onSave={async (entry) => {
      setRecords([{id: "log", method: "periodic_meeting", method_detail: "작업 전 안전회의 일지",
        shared_at: entry.workDate + "T00:00:00+09:00", audience: "도급인", audience_count: entry.principalCount, note: entry.hazard}]);
      return true;
    }} />
  </>;
}
createRoot(document.getElementById("root")).render(<Scene />);
`;
const bundle = await build({
  configFile: false, envDir: false, publicDir: false, logLevel: "error",
  resolve: { alias: { "@": process.cwd() } },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  oxc: { jsx: { runtime: "automatic" } },
  plugins: [{ name: "task9-synthetic-entry", enforce: "pre",
    resolveId(id) { if (id.replaceAll("\\", "/") === entryId) return entryId; },
    load(id) { if (id === entryId) return entry; }
  }],
  build: { write: false, minify: false, lib: { entry: entryId, name: "Task9", formats: ["iife"] } }
});
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => route.abort());
  await page.setContent('<html lang="ko"><body><div id="root"></div></body></html>');
  for (const file of (Array.isArray(bundle) ? bundle : [bundle]).flatMap((item) => item.output)) {
    if (file.type === "chunk") await page.addScriptTag({ content: file.code });
    else if (file.fileName.endsWith(".css")) await page.addStyleTag({ content: file.source });
  }
  await page.locator("summary").first().click();
  await page.getByLabel("세부작업", { exact: true }).fill("운반대 회수");
  await page.getByRole("combobox", { name: /^작업 구분/u }).selectOption("비정형 작업");
  await page.getByRole("button", { name: "7행 저장" }).click();
  await page.getByText("작업 전 안전회의 일지와 달력", { exact: true }).click();
  await page.getByLabel("작업일", { exact: true }).fill("2026-12-01");
  const choices = page.getByLabel("공유한 작업과 위험");
  await choices.selectOption("synthetic-row");
  assert.match(await choices.locator("option:checked").innerText(), /운반대 회수/u);
  await page.getByLabel("진행 역할", { exact: true }).fill("현장 반장");
  await page.getByLabel("도급인 참석 인원").fill("2");
  await page.getByLabel("수급인 참석 인원").fill("0");
  const save = page.getByRole("button", { name: "일지 저장" });
  assert(await save.isDisabled());
  await page.getByRole("checkbox").check();
  assert(await save.isEnabled());
  await save.click();
  await page.getByRole("table", { name: "2026-12 작업 전 안전회의 달력" }).waitFor();
  assert.match(await page.locator('td:has(time[datetime="2026-12-01"])').innerText(), /1건/u);
  assert(await save.isDisabled());
  await page.getByLabel("달력에서 볼 달").fill("2026-11");
  await page.getByText("이달에 기록한 일지가 없습니다.").waitFor();
  assert.deepEqual(errors, []);
  console.log("PASS Edge 390px: classification edit, actual-share confirmation, saved entry, month navigation. Synthetic callbacks.");
} finally {
  await browser.close();
}
